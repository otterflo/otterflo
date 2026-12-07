import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { RunsService } from './runs.service.js';

/**
 * Settles a run's spend once its last event is stored (contracts/spend.md, "Slices"): the event's
 * `usage` is what the run spent. A last event without it (the runner stopped in the middle of the
 * run) is charged what the run last reported spent, never what it held. Settling twice does
 * nothing, so the listener is safe to repeat.
 */
@Injectable()
export class RunSpendService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly ledger: LedgerService,
  ) {}

  onModuleInit(): void {
    this.runs.onRunEnded((event) => this.settle(event.runId).then(() => undefined));
  }

  async settle(runId: string): Promise<boolean> {
    const rows: Array<{ data: { usage?: { costCents?: unknown; inputTokens?: unknown; outputTokens?: unknown } } | null }> = await this.dataSource.query(
      `SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" IN ('run.finished', 'run.failed') ORDER BY "seq" DESC LIMIT 1`,
      [runId],
    );
    const usage = rows[0]?.data?.usage;
    const cost = usage?.costCents;
    const tokens = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
    return this.ledger.settle(runId, {
      usageKnown: !!usage && typeof usage === 'object',
      costCents: typeof cost === 'number' && Number.isFinite(cost) ? cost : null,
      inputTokens: tokens(usage?.inputTokens),
      outputTokens: tokens(usage?.outputTokens),
    });
  }
}
