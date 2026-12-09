import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, unauthorized } from '../../common/lib/errors.js';
import { BorrowSpendDto, ReleaseSpendDto } from '../../spend/dto/spend.dto.js';
import { type BorrowResult, LedgerService, type ReleaseResult } from '../../spend/services/ledger.service.js';
import { type ExpiredApproval, type RunContext, RunsService } from '../services/runs.service.js';
import { RunStorageService, type SharedWrites } from '../services/run-storage.service.js';

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * For the runner only: `Authorization: Bearer <AGENTS_SERVICE_TOKEN>`. In production,
 * `/internal` is not reachable through the public proxy.
 */
@ApiExcludeController()
@Public()
@Controller('internal/runs')
export class RunsInternalController {
  constructor(
    private readonly runs: RunsService,
    @InjectEnv() private readonly env: Env,
    private readonly ledger: LedgerService,
    private readonly runStorage: RunStorageService,
  ) {}

  @Get(':runId/context')
  // It holds a model key: no caching anywhere.
  @Header('Cache-Control', 'no-store')
  async context(@Req() req: Request, @Param('runId') runId: string): Promise<RunContext> {
    this.checkServiceToken(req);
    const context = await this.runs.context(runId);
    // A chat run's storage narrowing is worked out at its start, with its map's (contracts/access-token.md, "Run tokens").
    await this.runStorage.atStart(runId);
    return context;
  }

  /**
   * A storage token for the run's agent: `list` and `read` on what its person can open (narrowed
   * in a chat already shared at the start), `write` on a task run's folder's root only.
   */
  @Post(':runId/storage-token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  storageToken(@Req() req: Request, @Param('runId') runId: string): Promise<{ token: string; expiresAt: Date; sharedWrites?: SharedWrites }> {
    this.checkServiceToken(req);
    return this.runStorage.storageToken(runId);
  }

  /** A coding agent's approval nobody answered in time: it expires, unless the person just decided. */
  @Post(':runId/approvals/:approvalId/expire')
  @HttpCode(200)
  expireApproval(@Req() req: Request, @Param('runId') runId: string, @Param('approvalId') approvalId: string): Promise<ExpiredApproval> {
    this.checkServiceToken(req);
    return this.runs.expireApproval(runId, approvalId);
  }

  /**
   * The model proxy borrows a slice of the run's money from the budgets that charge it
   * (contracts/spend.md, "Slices"). 403 `budget_spent`, with the run's `summary`, when none fits.
   */
  @Post(':runId/spend/borrow')
  @HttpCode(200)
  borrow(@Req() req: Request, @Param('runId') runId: string, @Body() body: BorrowSpendDto): Promise<BorrowResult> {
    this.checkServiceToken(req);
    return this.ledger.borrow(runId, body);
  }

  /** The model proxy gives back what an idle run holds (contracts/spend.md, "Giving back"). */
  @Post(':runId/spend/release')
  @HttpCode(200)
  release(@Req() req: Request, @Param('runId') runId: string, @Body() body: ReleaseSpendDto): Promise<ReleaseResult> {
    this.checkServiceToken(req);
    return this.ledger.release(runId, body);
  }

  private checkServiceToken(req: Request): void {
    const expected = this.env.AGENTS_SERVICE_TOKEN;
    if (!expected) throw new AppError('forbidden', 'Agent runs are off: set AGENTS_SERVICE_TOKEN in the API and the runner.', 403);
    const header = req.header('authorization') ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, expected)) throw unauthorized('Send the agents service token: Authorization: Bearer <AGENTS_SERVICE_TOKEN>.');
  }
}
