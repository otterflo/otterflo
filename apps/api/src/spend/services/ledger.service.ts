import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { bindingBudget, cents, dollars, isSpent, monthKey, monthOf, planGrant, refusalMessage, refusalSummary, startRefusal, subjectsOf } from '../lib/budget-math.js';
import { hasPrice } from '../lib/prices.js';
import { spendError } from '../lib/spend-errors.js';
import type { BudgetRef, BudgetScope, BudgetState, Subject } from '../lib/spend-types.js';
import { BudgetNoticesService } from './budget-notices.service.js';
import { ModelPricesService } from './model-prices.service.js';

/** Who a new run is charged to, worked out before it is saved. */
export interface RunCharge {
  /** The person the run acts for. */
  userId: string;
  /** The team that owns the run's folder; null for chat runs. */
  teamId: string | null;
  /** False for runs on a person's own plan: tokens only. */
  money: boolean;
  /** The month it counts in (its first day, UTC). */
  month: string;
}

export interface BorrowInput {
  /** The run's spend so far, in cents. */
  spentCents: number;
  /** The least that lets its waiting call go. */
  minCents: number;
  /** What it asks for: at least a slice. */
  wantCents: number;
}

export interface BorrowResult {
  grantedCents: number;
  borrowedCents: number;
  heldCents: number;
}

/** How a run ended, for settling it. */
export interface RunOutcome {
  /** The last event carried the run's usage. False when the runner stopped in the middle of it. */
  usageKnown: boolean;
  /** `usage.costCents`: null for a model without a price. */
  costCents: number | null;
}

interface RunSpendRow {
  run_id: string;
  workspace_id: string;
  /** As text (`YYYY-MM-DD`): the driver would read a date in the server's time zone. */
  month: string;
  user_id: string;
  team_id: string | null;
  money: boolean;
  limit_cents: number;
  borrowed_cents: string;
  held_cents: string;
  spent_cents: string;
  settled_at: Date | null;
}

interface BudgetRow {
  id: string;
  scope: BudgetScope;
  team_id: string | null;
  user_id: string | null;
  workspace_id: string;
  limit_cents: number;
  name: string;
}

const num = (value: string | number | null | undefined): number => (value === null || value === undefined ? 0 : Number(value));

/** What a refusal's details name a budget by. */
export function budgetRef(budget: BudgetState & { teamId?: string | null; userId?: string | null }): BudgetRef {
  return {
    id: budget.budgetId,
    scope: budget.scope,
    name: budget.name,
    teamId: budget.scope === 'team' ? budget.subjectId : null,
    userId: budget.scope === 'person' ? budget.subjectId : null,
  };
}

/**
 * The spend ledger (contracts/spend.md): checks a run can start, records who it charges, lends it
 * money in slices and settles it when it ends. Every change takes the run's ledger row lock, then
 * its budgets' totals for the month in one fixed order (`subjectsOf`), so runs and their calls
 * racing for the same money can't both get it.
 */
@Injectable()
export class LedgerService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notices: BudgetNoticesService,
    private readonly prices: ModelPricesService,
  ) {}

  /** The team whose folder is a share root, or null (a root no team owns). */
  async teamOfRoot(workspaceId: string, rootId: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(`SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`, [workspaceId, rootId]);
    return rows[0]?.id ?? null;
  }

  /**
   * The budgets that charge a run of this person and team, with the month's spend. Without locks,
   * unless `manager` is a transaction that locked the totals.
   */
  async budgetsFor(
    workspaceId: string,
    month: string,
    charge: { userId: string; teamId: string | null },
    manager: EntityManager = this.dataSource.manager,
  ): Promise<BudgetState[]> {
    const rows: Array<BudgetRow & { spent: string | null; held: string | null }> = await manager.query(
      `SELECT b."id", b."scope", b."team_id", b."user_id", b."workspace_id", b."limit_cents",
              CASE b."scope" WHEN 'workspace' THEN w."name" WHEN 'team' THEN tm."name" ELSE COALESCE(NULLIF(u."name", ''), u."email") END AS "name",
              t."spent_cents" AS "spent", t."held_cents" AS "held"
       FROM "spend_budgets" b
       JOIN "workspaces" w ON w."id" = b."workspace_id"
       LEFT JOIN "teams" tm ON tm."id" = b."team_id"
       LEFT JOIN "users" u ON u."id" = b."user_id"
       LEFT JOIN "spend_totals" t ON t."workspace_id" = b."workspace_id" AND t."month" = $2 AND t."scope" = b."scope"
         AND t."subject_id" = COALESCE(b."team_id", b."user_id", b."workspace_id")
       WHERE b."workspace_id" = $1
         AND (b."scope" = 'workspace' OR (b."scope" = 'team' AND b."team_id" = $3) OR (b."scope" = 'person' AND b."user_id" = $4))`,
      [workspaceId, month, charge.teamId, charge.userId],
    );
    return rows.map((row) => ({
      budgetId: row.id,
      scope: row.scope,
      subjectId: row.team_id ?? row.user_id ?? row.workspace_id,
      name: row.name ?? 'Former member',
      limitCents: row.limit_cents,
      spentCents: num(row.spent),
      heldCents: num(row.held),
    }));
  }

  /**
   * Whether a run can start (contracts/spend.md, "Starting a run", steps 2 and 3): with any monthly
   * budget charging it, its models need a price, and no budget may be spent. A spent budget sends
   * its owners its `budget_spent` item.
   */
  async checkStart(workspaceId: string, charge: RunCharge, models: RunModel[]): Promise<void> {
    if (!charge.money) return;
    const budgets = await this.budgetsFor(workspaceId, charge.month, charge);
    if (!budgets.length) return;
    for (const model of models) {
      const custom = await this.prices.forProvider(workspaceId, model.provider);
      if (!hasPrice(model.provider, model.id, custom)) {
        throw spendError(
          'model_unpriced',
          `${model.id} has no price, and runs here have a spending budget, so Otterflo can't keep this run inside it. ` +
            'An owner or admin can set its price under model providers.',
          400,
          { provider: model.provider, model: model.id },
        );
      }
    }
    const spent = budgets.filter(isSpent);
    if (!spent.length) return;
    const budget = bindingBudget(spent, 1) ?? spent[0]!;
    await this.notices.reached(workspaceId, charge.month, [budget], budget.budgetId);
    throw spendError('budget_spent', startRefusal(budget, charge.month), 403, {
      budget: budgetRef(budget),
      month: monthKey(charge.month),
      limitCents: budget.limitCents,
      spentCents: budget.spentCents,
      heldCents: budget.heldCents,
    });
  }

  /** Records who a new run charges, in the run's transaction. */
  async record(runId: string, workspaceId: string, charge: RunCharge, limitCents: number, manager: EntityManager): Promise<void> {
    await manager.query(`INSERT INTO "run_spend" ("run_id", "workspace_id", "month", "user_id", "team_id", "money", "limit_cents") VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
      runId,
      workspaceId,
      charge.month,
      charge.userId,
      charge.teamId,
      charge.money,
      Math.round(limitCents),
    ]);
  }

  /** A run's ledger row, or null for a run from before budgets existed. */
  async ofRun(runId: string): Promise<{ money: boolean; settled: boolean } | null> {
    if (!isUuid(runId)) return null;
    const rows: Array<{ money: boolean; settled_at: Date | null }> = await this.dataSource.query(`SELECT "money", "settled_at" FROM "run_spend" WHERE "run_id" = $1`, [runId]);
    return rows[0] ? { money: rows[0].money, settled: rows[0].settled_at !== null } : null;
  }

  /**
   * Lends a run a slice (contracts/spend.md, "Slices"): the most up to `wantCents` that fits in every
   * budget that charges it and in its own limit. Also moves what it reports spent from held to
   * spent. A grant below `minCents` is refused with `403` `budget_spent`, naming the budget.
   */
  async borrow(runId: string, input: BorrowInput): Promise<BorrowResult> {
    if (!isUuid(runId)) throw notFound('Run not found.');
    const outcome = await this.dataSource.transaction(async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (!run.money) throw invalid("This run is on its person's own plan, so it borrows no money.");
      const month = run.month;
      const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
      await this.lockTotals(tx, run.workspace_id, month, subjects);
      const before = await this.budgetsFor(run.workspace_id, month, { userId: run.user_id, teamId: run.team_id }, tx);

      // What the run reports spent moves from held to spent.
      const held = num(run.held_cents);
      const delta = cents(Math.max(0, cents(input.spentCents) - num(run.spent_cents)));
      const fromHeld = Math.min(delta, held);
      const budgets = before.map((budget) => ({ ...budget, spentCents: cents(budget.spentCents + delta), heldCents: cents(Math.max(0, budget.heldCents - fromHeld)) }));
      const spent = cents(num(run.spent_cents) + delta);
      const runHeld = cents(held - fromHeld);
      const used = Math.max(num(run.borrowed_cents), cents(spent + runHeld));
      const plan = planGrant({ budgets, runRemainingCents: run.limit_cents - used, minCents: input.minCents, wantCents: input.wantCents });
      const granted = 'grantedCents' in plan ? plan.grantedCents : 0;
      const refused = 'refused' in plan ? plan.refused : null;

      await this.addToTotals(tx, run.workspace_id, month, subjects, delta, granted - fromHeld);
      await tx.query(
        `UPDATE "run_spend" SET "spent_cents" = "spent_cents" + $2, "held_cents" = GREATEST("held_cents" - $3 + $4, 0),
           "borrowed_cents" = "borrowed_cents" + $4, "refused" = COALESCE($5::jsonb, "refused")
         WHERE "run_id" = $1`,
        [runId, delta, fromHeld, granted, refused && refused !== 'run' ? JSON.stringify({ budget: budgetRef(refused), at: new Date().toISOString() }) : null],
      );
      const after = budgets.map((budget) => ({ ...budget, heldCents: cents(budget.heldCents + granted) }));
      return { run, month, delta, granted, refused, after, borrowed: cents(num(run.borrowed_cents) + granted), held: cents(runHeld + granted) };
    });

    const { run, month, refused, after } = outcome;
    if (outcome.delta > 0 || refused) {
      const refusedId = refused && refused !== 'run' ? refused.budgetId : undefined;
      await this.notices.reached(run.workspace_id, month, after, refusedId);
    }
    if (refused === 'run') {
      throw spendError('budget_spent', `This run has borrowed all of its own spending limit of ${dollars(run.limit_cents)}.`, 403, {
        budget: null,
        month: monthKey(month),
        limitCents: run.limit_cents,
        summary: `The run reached its spending limit of ${dollars(run.limit_cents)}.`,
      });
    }
    if (refused) {
      const state = after.find((budget) => budget.budgetId === refused.budgetId) ?? refused;
      throw spendError('budget_spent', refusalMessage(state, month), 403, {
        budget: budgetRef(state),
        month: monthKey(month),
        limitCents: state.limitCents,
        spentCents: state.spentCents,
        heldCents: state.heldCents,
        summary: refusalSummary(state, month),
      });
    }
    return { grantedCents: outcome.granted, borrowedCents: outcome.borrowed, heldCents: outcome.held };
  }

  /**
   * Settles a run that ended: charges what it spent (its usage, or the last spend it reported, if
   * more; everything it borrowed when its usage is unknown) and gives back what it held. Once only:
   * a run already settled is left as it is.
   */
  async settle(runId: string, outcome: RunOutcome): Promise<boolean> {
    if (!isUuid(runId)) return false;
    const done = await this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = await tx.query(
        `SELECT "run_id", "workspace_id", "month"::text AS "month", "user_id", "team_id", "money", "limit_cents", "borrowed_cents", "held_cents", "spent_cents", "settled_at" FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`,
        [runId],
      );
      const run = rows[0];
      if (!run || run.settled_at) return null;
      const month = run.month;
      const reported = num(run.spent_cents);
      const final = !run.money ? 0 : outcome.usageKnown ? cents(Math.max(reported, outcome.costCents ?? 0)) : cents(Math.max(reported, num(run.borrowed_cents)));
      const delta = cents(final - reported);
      const release = num(run.held_cents);
      const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
      if (run.money && (delta > 0 || release > 0)) {
        await this.lockTotals(tx, run.workspace_id, month, subjects);
        await this.addToTotals(tx, run.workspace_id, month, subjects, delta, -release);
      }
      const priced = !run.money || !outcome.usageKnown || outcome.costCents !== null;
      await tx.query(`UPDATE "run_spend" SET "spent_cents" = $2, "held_cents" = 0, "priced" = $3, "settled_at" = now() WHERE "run_id" = $1`, [runId, final, priced]);
      return { run, month, delta };
    });
    if (!done) return false;
    if (done.run.money && done.delta > 0) {
      const budgets = await this.budgetsFor(done.run.workspace_id, done.month, { userId: done.run.user_id, teamId: done.run.team_id });
      await this.notices.reached(done.run.workspace_id, done.month, budgets);
    }
    return true;
  }

  private async lockRun(tx: EntityManager, runId: string): Promise<RunSpendRow> {
    const rows: RunSpendRow[] = await tx.query(
      `SELECT "run_id", "workspace_id", "month"::text AS "month", "user_id", "team_id", "money", "limit_cents", "borrowed_cents", "held_cents", "spent_cents", "settled_at" FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`,
      [runId],
    );
    const run = rows[0];
    if (!run) throw notFound('Run not found, or it started before budgets existed.');
    if (run.settled_at) throw conflict('This run has ended, so it borrows no more.');
    return run;
  }

  /**
   * Makes sure the month's totals exist for each subject, then locks them, in the order
   * `subjectsOf` gives, so every transaction takes these locks the same way round.
   */
  private async lockTotals(tx: EntityManager, workspaceId: string, month: string, subjects: Subject[]): Promise<void> {
    for (const subject of subjects) {
      await tx.query(`INSERT INTO "spend_totals" ("workspace_id", "month", "scope", "subject_id") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [
        workspaceId,
        month,
        subject.scope,
        subject.id,
      ]);
    }
    for (const subject of subjects) {
      await tx.query(`SELECT 1 FROM "spend_totals" WHERE "workspace_id" = $1 AND "month" = $2 AND "scope" = $3 AND "subject_id" = $4 FOR UPDATE`, [
        workspaceId,
        month,
        subject.scope,
        subject.id,
      ]);
    }
  }

  /** Adds to the spent and held totals of every subject. Held never goes below zero. */
  private async addToTotals(tx: EntityManager, workspaceId: string, month: string, subjects: Subject[], spent: number, held: number): Promise<void> {
    if (!spent && !held) return;
    for (const subject of subjects) {
      await tx.query(
        `UPDATE "spend_totals" SET "spent_cents" = "spent_cents" + $5, "held_cents" = GREATEST("held_cents" + $6, 0), "updated_at" = now()
         WHERE "workspace_id" = $1 AND "month" = $2 AND "scope" = $3 AND "subject_id" = $4`,
        [workspaceId, month, subject.scope, subject.id, cents(spent), cents(held)],
      );
    }
  }
}
