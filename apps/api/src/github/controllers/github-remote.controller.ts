import { Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CurrentLease } from '../../runners/decorators/current-runner.decorator.js';
import { RunLeaseGuard } from '../../runners/guards/run-lease.guard.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import { RunGithubBranchDto, RunGithubBranchRequestDto, RunGithubPushDto } from '../dto/github.dto.js';
import { GithubRunsService } from '../services/github-runs.service.js';

/**
 * A run on a person's Mac (contracts/github.md, "On a Mac"): the app made the conversation's
 * branch, or pushed it with the person's own git, and says so, as the runner does on the internal
 * routes. The run's lease (`Bearer ofrl_…`) opens its own run only.
 */
@ApiExcludeController()
@Public()
@UseGuards(RunLeaseGuard)
@Controller('v1/runner/runs/:runId/github')
export class GithubRemoteController {
  constructor(private readonly runs: GithubRunsService) {}

  /** The run made its conversation's branch in one of its repos, as the internal branches route. */
  @Post('branches')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  branches(@CurrentLease() lease: LeaseContext, @Body() body: RunGithubBranchRequestDto): Promise<RunGithubBranchDto> {
    return this.runs.branchMadeByLease(lease, body);
  }

  /** The branch's `pushedSha` and `pushedAt`, as the internal pushes route. */
  @Post('pushes')
  @HttpCode(204)
  async pushes(@CurrentLease() lease: LeaseContext, @Body() body: RunGithubPushDto): Promise<void> {
    await this.runs.pushedFromMac(lease, body);
  }
}
