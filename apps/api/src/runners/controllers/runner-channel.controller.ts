import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { CurrentRunner } from '../decorators/current-runner.decorator.js';
import type { ClaimAnswer, HeartbeatAnswer, WorkAnswer } from '../dto/runners.dto.js';
import { HeartbeatDto } from '../dto/runners.dto.js';
import type { Runner } from '../entities/runner.entity.js';
import { RunnerAuthGuard } from '../guards/runner-auth.guard.js';
import { RunnerChannelService } from '../services/runner-channel.service.js';
import { RunnersService } from '../services/runners.service.js';

/**
 * A remote runner's channel (contracts/remote-runners.md, "The channel"), with its runner token.
 * Outbound only: the runner calls these; the API never calls a runner.
 */
@ApiExcludeController()
@Public()
@UseGuards(RunnerAuthGuard)
@Controller('v1/runner')
export class RunnerChannelController {
  constructor(
    private readonly runners: RunnersService,
    private readonly channel: RunnerChannelService,
  ) {}

  @Post('heartbeat')
  @HttpCode(200)
  async heartbeat(@CurrentRunner() runner: Runner, @Body() body: HeartbeatDto): Promise<HeartbeatAnswer> {
    await this.runners.limit(runner.id, 'heartbeat');
    return this.runners.heartbeat(runner, body);
  }

  /** Waits for work up to `wait` seconds (0 to 30). `runs=0` leaves queued runs out. */
  @Get('work')
  @Header('Cache-Control', 'no-store')
  async work(
    @CurrentRunner() runner: Runner,
    @Res({ passthrough: true }) res: Response,
    @Query('wait') wait?: string,
    @Query('after') after?: string,
    @Query('runs') runs?: string,
  ): Promise<WorkAnswer> {
    await this.runners.limit(runner.id, 'poll');
    // A runner that hangs up stops the wait, and frees its Redis connection.
    const hangUp = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) hangUp.abort();
    });
    const seconds = wait !== undefined && /^\d{1,3}$/.test(wait) ? Number(wait) : undefined;
    return this.channel.work(runner, { wait: seconds, after, runs: runs !== '0' && runs !== 'false' }, hangUp.signal);
  }

  /** Claims a queued run sent to this runner, once: the answer holds the run's lease, shown this once. */
  @Post('runs/:runId/claim')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async claim(@CurrentRunner() runner: Runner, @Param('runId') runId: string): Promise<ClaimAnswer> {
    await this.runners.limit(runner.id, 'claim');
    return this.runners.claim(runner, runId);
  }

  /** The reply to a source request this runner was sent: `{ ok: true, result }` or `{ ok: false, error }`. */
  @Post('source-requests/:requestId/reply')
  @HttpCode(204)
  async reply(@CurrentRunner() runner: Runner, @Param('requestId') requestId: string, @Body() body: Record<string, unknown>): Promise<void> {
    await this.runners.limit(runner.id, 'reply');
    await this.channel.reply(runner, requestId, body);
  }
}
