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
import { GitChangesService } from '../services/git-changes.service.js';
import { GitUndosService, type UndoReport } from '../services/git-undos.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The body's size as the request says it, for the 4 MiB cap. */
function bodyBytes(req: Request): number | null {
  const length = Number(req.header('content-length'));
  return Number.isFinite(length) && length >= 0 ? length : null;
}

/**
 * The runner's reports of what turns changed and of the drops it applied (contracts/git-changes.md,
 * "Internal routes"): `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`, like the rest of /internal/runs.
 */
@ApiExcludeController()
@Public()
@Controller('internal/runs/:runId')
export class GitChangesInternalController {
  constructor(
    private readonly changes: GitChangesService,
    private readonly undos: GitUndosService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** One turn's changes in one of the run's checkouts. Sent again, it replaces the last. */
  @Post('turns/:turn/changes')
  @HttpCode(204)
  async turnChanges(@Req() req: Request, @Param('runId') runId: string, @Param('turn') turn: string, @Body() body: unknown): Promise<void> {
    this.checkServiceToken(req);
    await this.changes.saveReport(runId, turn, body, bodyBytes(req));
  }

  /** A drop the runner applied at a run's start: done, conflict, moot or failed. */
  @Post('github/undos/:undoId')
  @HttpCode(204)
  async undoReport(@Req() req: Request, @Param('runId') runId: string, @Param('undoId') undoId: string, @Body() body: UndoReport): Promise<void> {
    this.checkServiceToken(req);
    await this.undos.reported(runId, undoId, body);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}

/** The same reports from a server's runner, with the run's lease (`Bearer ofrl_…`): its own run only. */
@ApiExcludeController()
@Public()
@UseGuards(RunLeaseGuard)
@Controller('v1/runner/runs/:runId')
export class GitChangesRunnerController {
  constructor(
    private readonly changes: GitChangesService,
    private readonly undos: GitUndosService,
  ) {}

  @Post('turns/:turn/changes')
  @HttpCode(204)
  async turnChanges(@CurrentLease() lease: LeaseContext, @Req() req: Request, @Param('turn') turn: string, @Body() body: unknown): Promise<void> {
    if (lease.mac) throw conflict("Runs on a person's Mac send no turn changes.");
    await this.changes.saveReport(lease.runId, turn, body, bodyBytes(req));
  }

  @Post('github/undos/:undoId')
  @HttpCode(204)
  async undoReport(@CurrentLease() lease: LeaseContext, @Param('undoId') undoId: string, @Body() body: UndoReport): Promise<void> {
    await this.undos.reported(lease.runId, undoId, body);
  }
}
