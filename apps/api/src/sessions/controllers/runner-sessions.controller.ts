import { Body, Controller, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CurrentRunner } from '../../runners/decorators/current-runner.decorator.js';
import type { Runner } from '../../runners/entities/runner.entity.js';
import { RunnerAuthGuard } from '../../runners/guards/runner-auth.guard.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { SessionStateReportDto } from '../dto/sessions.dto.js';
import { SessionsService } from '../services/sessions.service.js';

/**
 * A server's sessions, for its remote runner (contracts/run-locations.md, "Sessions on a server"):
 * the internal session calls (sessions-internal.controller.ts) at public paths, with the runner
 * token (`Bearer ofrn_…`). A runner reaches its own sessions only: those on it, of runs leased to
 * it. Any other answers `404`.
 */
@ApiExcludeController()
@Public()
@UseGuards(RunnerAuthGuard)
@Controller('v1/runner/sessions')
export class RunnerSessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly runners: RunnersService,
  ) {}

  /** What became of a session's sandbox: `resuming`, `ready`, `paused` or `gone` (with `reason`). */
  @Post(':sessionId/state')
  @HttpCode(204)
  async state(@CurrentRunner() runner: Runner, @Param('sessionId') sessionId: string, @Body() body: SessionStateReportDto): Promise<void> {
    await this.runners.limit(runner.id, 'session');
    await this.sessions.reportFromRunner(runner.id, sessionId, body);
  }

  /** A storage token for an evicted session's unsaved edits, for the share root of its folder only. */
  @Post(':sessionId/storage-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async storageToken(@CurrentRunner() runner: Runner, @Param('sessionId') sessionId: string): Promise<{ token: string; expiresAt: Date }> {
    await this.runners.limit(runner.id, 'session');
    return this.sessions.storageTokenForRunner(runner.id, sessionId);
  }
}
