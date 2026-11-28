import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { RunGitUpstreamDto, RunGitUpstreamRequestDto, RunGithubPushDto } from '../dto/github.dto.js';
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

  /** The proxy pushed the run's branch. */
  @Post('pushes')
  @HttpCode(204)
  async pushes(@Req() req: Request, @Param('runId') runId: string, @Body() body: RunGithubPushDto): Promise<void> {
    this.checkServiceToken(req);
    await this.runs.pushed(runId, body);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
