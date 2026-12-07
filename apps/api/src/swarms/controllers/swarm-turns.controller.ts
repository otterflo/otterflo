import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AppError, conflict, unauthorized } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CurrentLease } from '../../runners/decorators/current-runner.decorator.js';
import { RunLeaseGuard } from '../../runners/guards/run-lease.guard.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import type { TurnAnswer } from '../../runs/lib/run-types.js';
import { TurnEndedDto } from '../dto/swarms.dto.js';
import { SwarmTurnsService } from '../services/swarm-turns.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * `turn-ended` for server runners (contracts/agent-swarms.md, "Runner protocol"):
 * `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`. `/internal` is never public.
 */
@ApiExcludeController()
@Public()
@Controller('internal/runs')
export class SwarmTurnsInternalController {
  constructor(
    private readonly turns: SwarmTurnsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  @Post(':runId/turn-ended')
  @HttpCode(200)
  turnEnded(@Req() req: Request, @Param('runId') runId: string, @Body() body: TurnEndedDto): Promise<TurnAnswer> {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
    return this.turns.turnEnded(runId, body);
  }
}

/** `turn-ended` for a remote runner or a person's Mac, with the run's lease (contracts/remote-runners.md). */
@ApiExcludeController()
@Public()
@UseGuards(RunLeaseGuard)
@Controller('v1/runner/runs')
export class SwarmTurnsRemoteController {
  constructor(private readonly turns: SwarmTurnsService) {}

  @Post(':runId/turn-ended')
  @HttpCode(200)
  turnEnded(@CurrentLease() lease: LeaseContext, @Body() body: TurnEndedDto): Promise<TurnAnswer> {
    if (lease.ended) throw conflict('This run has ended, so it takes no more turns.');
    return this.turns.turnEnded(lease.runId, body);
  }
}
