import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { resetsOn } from '../../cloud/lib/plan-limits.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { cents, dollars } from '../../spend/lib/budget-math.js';
import { DEFAULT_MONTHLY_CAP_CENTS } from '../entities/lookup-setting.entity.js';

/** The team id the unique index reads for "no team". */
const NO_TEAM = '00000000-0000-0000-0000-000000000000';

/** `2026-12`: the month a moment falls in, in UTC, as `lookup_usage` keys it. */
export function usageMonth(at: Date = new Date()): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The first moment of the next month, UTC: when a month's cap starts again. */
export function monthResetsAt(at: Date = new Date()): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
}

/** One row of a month's usage. */
export interface UsageRow {
  lookup: string;
  teamId: string | null;
  calls: number;
  spentCents: number;
  heldCents: number;
}

const UPSERT = `INSERT INTO "lookup_usage" ("workspace_id", "month", "lookup", "team_id", "calls", "spent_cents", "held_cents") VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT ("workspace_id", "month", "lookup", (COALESCE("team_id", '${NO_TEAM}'::uuid))) DO UPDATE SET
    "calls" = "lookup_usage"."calls" + EXCLUDED."calls",
    "spent_cents" = "lookup_usage"."spent_cents" + EXCLUDED."spent_cents",
    "held_cents" = GREATEST("lookup_usage"."held_cents" + EXCLUDED."held_cents", 0)`;

/**
 * The lookups' monthly cap and their usage (contracts/lookups.md, "Spend and the cap"): a call's
 * hold is checked against the workspace's cap (lookup_settings), under a lock on its settings row,
 * and kept in `lookup_usage` until it settles. The budgets are the ledger's (LedgerService).
 */
@Injectable()
export class LookupSpendService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * Holds `holdCents` for a call of `lookup` by `teamId` in the workspace's month: refused with
   * `budget` when this would pass the cap (the default one until an owner changes it; none when
   * they chose none). Answers the month it held in.
   */
  async hold(input: { workspaceId: string; lookup: string; teamId: string | null; holdCents: number }): Promise<string> {
    const month = usageMonth();
    const hold = cents(input.holdCents);
    await this.db.transaction(async (tx) => {
      const locked = (): Promise<Array<{ monthly_cap_cents: string | null }>> =>
        tx.query(`SELECT "monthly_cap_cents" FROM "lookup_settings" WHERE "workspace_id" = $1 FOR UPDATE`, [input.workspaceId]);
      let [settings] = await locked();
      if (!settings) {
        // The workspace's first call: its row, with the defaults, for the lock two calls at once share.
        await tx.query(`INSERT INTO "lookup_settings" ("workspace_id") VALUES ($1) ON CONFLICT ("workspace_id") DO NOTHING`, [input.workspaceId]);
        [settings] = await locked();
      }
      const cap = settings ? settings.monthly_cap_cents : DEFAULT_MONTHLY_CAP_CENTS;
      if (cap !== null) {
        const capCents = Number(cap);
        const used: Array<{ total: string | null }> = await tx.query(
          `SELECT COALESCE(SUM("spent_cents" + "held_cents"), 0) AS "total" FROM "lookup_usage" WHERE "workspace_id" = $1 AND "month" = $2`,
          [input.workspaceId, month],
        );
        if (Number(used[0]?.total ?? 0) + hold > capCents) {
          const resets = resetsOn(monthResetsAt());
          throw new ToolError(`This workspace's lookups reached their ${dollars(capCents)} monthly cap. They start again on ${resets}. An owner can raise the cap in Plugins › Built-in lookups.`, 'budget');
        }
      }
      await tx.query(UPSERT, [input.workspaceId, month, input.lookup, input.teamId, 0, 0, hold]);
    });
    return month;
  }

  /** Lets a call's hold go and charges what it cost; `answered` counts one call. */
  async settle(input: { workspaceId: string; month: string; lookup: string; teamId: string | null; heldCents: number; spentCents: number; answered: boolean }): Promise<void> {
    await this.db.query(UPSERT, [input.workspaceId, input.month, input.lookup, input.teamId, input.answered ? 1 : 0, cents(Math.max(input.spentCents, 0)), -cents(input.heldCents)]);
  }

  /** A run's team folder, as the ledger charges it (`run_spend.team_id`): null for a run without one. */
  async teamOfRun(runId: string | null): Promise<string | null> {
    if (!runId || !/^[0-9a-f-]{36}$/i.test(runId)) return null;
    const rows: Array<{ team_id: string | null }> = await this.db.query(`SELECT "team_id" FROM "run_spend" WHERE "run_id" = $1`, [runId]);
    return rows[0]?.team_id ?? null;
  }

  /** A workspace's usage of a month (`YYYY-MM`), by lookup and team folder. */
  async usage(workspaceId: string, month: string = usageMonth()): Promise<UsageRow[]> {
    const rows: Array<{ lookup: string; team_id: string | null; calls: number; spent_cents: string; held_cents: string }> = await this.db.query(
      `SELECT "lookup", "team_id", "calls", "spent_cents", "held_cents" FROM "lookup_usage" WHERE "workspace_id" = $1 AND "month" = $2`,
      [workspaceId, month],
    );
    return rows.map((row) => ({ lookup: row.lookup, teamId: row.team_id, calls: Number(row.calls), spentCents: Number(row.spent_cents), heldCents: Number(row.held_cents) }));
  }
}
