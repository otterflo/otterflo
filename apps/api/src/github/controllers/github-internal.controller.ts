import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { PushApprovalDto, PushApprovalRequestDto, RemoteGitRunDto, RunGitUpstreamDto, RunGitUpstreamRequestDto, RunGithubBranchDto, RunGithubBranchRequestDto, RunGithubPushDto } from '../dto/github.dto.js';
import { GithubRunsService } from '../services/github-runs.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The runner's git proxy (contracts/github.md, "Internal routes"): `Authorization: Bearer
 * <AGENTS_SERVICE_TOKEN>`, never through the public proxy, like the rest of /internal/runs.
 */
@ApiExcludeController()
@Public()
@Controller('internal/runs/:runId/github')
export class GithubInternalController {
  constructor(
    private readonly runs: GithubRunsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** Where the proxy fetches from and pushes to for one of the run's repos, and the header it adds. */
  @Post('upstream')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  upstream(@Req() req: Request, @Param('runId') runId: string, @Body() body: RunGitUpstreamRequestDto): Promise<RunGitUpstreamDto> {
    this.checkServiceToken(req);
    return this.runs.upstream(runId, body.mountId);
  }

  /** The run made its conversation's branch in one of its repos, the first time the agent changed it. Said again, the same answer. */
  @Post('branches')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  branches(@Req() req: Request, @Param('runId') runId: string, @Body() body: RunGithubBranchRequestDto): Promise<RunGithubBranchDto> {
    this.checkServiceToken(req);
    return this.runs.branchMade(runId, body);
  }

  /** The proxy pushed the run's branch. */
  @Post('pushes')
  @HttpCode(204)
  async pushes(@Req() req: Request, @Param('runId') runId: string, @Body() body: RunGithubPushDto): Promise<void> {
    this.checkServiceToken(req);
    await this.runs.pushed(runId, body);
  }

  /**
   * A server's run, for the deployment's git proxy to take its tokens (contracts/run-locations.md,
   * "Repos on a server"): while it goes and its runner's lease holds it. The proxy keeps it a minute.
   * `?scopes=1`: the proxy holds a helper's pushes to its scope, so a helper's repos are listed
   * (contracts/github.md, "Agents a run starts").
   */
  @Get('remote')
  @Header('Cache-Control', 'no-store')
  remote(@Req() req: Request, @Param('runId') runId: string, @Query('scopes') scopes?: string): Promise<RemoteGitRunDto> {
    this.checkServiceToken(req);
    return this.runs.remoteRun(runId, { scopes: scopes === '1' });
  }

  /**
   * A push of a server's run that asks: the same `git_push` card, held until its person answers
   * (at most MCP_APPROVAL_TIMEOUT_SECONDS) or the proxy hangs up.
   */
  @Post('push-approval')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async pushApproval(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('runId') runId: string, @Body() body: PushApprovalRequestDto): Promise<PushApprovalDto> {
    this.checkServiceToken(req);
    const hangUp = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) hangUp.abort();
    });
    return this.runs.pushApproval(runId, body, hangUp.signal);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
