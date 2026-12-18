import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { type IncludedModels, includedModelsFrom, includedPriced } from '../../model-providers/lib/included-models.js';
import { isUuid } from '../../common/lib/ids.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { bindingBudget, budgetLabel, cents, dollars, isSpent, monthKey, monthOf, planGrant, refusalMessage, refusalSummary, remaining, startRefusal, subjectsOf, waitingMessage, waitingSummary } from '../lib/budget-math.js';
import { callFloorCents, MIN_CALL_CENTS } from '../lib/call-floor.js';
import { callCostCents, customRates } from '../lib/model-rates.js';
import { type CustomPrice, hasPrice, pricesForCall } from '../lib/prices.js';
import { withAllowances } from '../lib/spend-requests.js';
import { spendError } from '../lib/spend-errors.js';
import { fitSlices, parkOf, type PoolRow, poolRefusal, poolRoom, releaseOf, settledHelperUse } from '../lib/pools.js';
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
  /** On the deployment's included models: it also counts against the included caps (contracts/spend.md, "Included AI"). */
  included?: boolean;
  /** A helper's lead: the run whose pool reserved its slice (contracts/spend.md, "Runs that start runs"). */
  parentRunId?: string | null;
  /** What one model call of its model may cost at the least (`callFloorCents`), as `checkStart` found it. */
  floorCents?: number;
}

/** What a start must have room for besides a cent (contracts/spend.md, "Sizing holds"). */
export interface StartNeed {
  /** A routine's lane: every budget and included cap needs this many model calls left, or the lane waits. */
  fundCalls?: number;
}

export interface BorrowInput {
  /** The run's spend so far, in cents. */
  spentCents: number;
  /** The least that lets its waiting call go. */
  minCents: number;
  /** What it asks for: at least a slice. */
  wantCents: number;
}

export interface ReleaseInput {
  /** The run's spend so far, in cents. */
  spentCents: number;
  /** What its calls in flight reserved: kept borrowed. */
  keepCents: number;
}

export interface ReleaseResult {
  releasedCents: number;
  borrowedCents: number;
  heldCents: number;
}

export interface BorrowResult {
  grantedCents: number;
  borrowedCents: number;
  heldCents: number;
}

/**
 * A search answer about to call its model (contracts/spend.md, "Search answers"): charged like a
 * chat run, to its person and the workspace, and on included models to the included caps.
 */
export interface AnswerHold {
  answerId: string;
  workspaceId: string;
  userId: string;
  parentId: string | null;
  model: RunModel;
  /** The month it counts in (its first day, UTC). */
  month: string;
  included: boolean;
  /** Its worst case, in cents: what its budgets must have room for, held until it settles. 0 when unpriced. */
  worstCents: number;
  /** False for a model without a price: no budget may charge it. */
  priced: boolean;
  /**
   * A memory extraction's call (contracts/memory.md, "Cost"), held and settled as an answer is, in
   * `memory_extractions`: also charged to its task's teamspace (`teamId`), as the task's runs are.
   */
  memory?: { teamId: string | null; chatId: string | null; taskId: string | null };
  /**
   * A dictated recording's transcription (contracts/spend.md, "Dictation"), held and settled as an
   * answer is, in `dictations`: charged to its person and the workspace.
   */
  dictation?: true;
  /**
   * A pull request's AI-written title and description at open, or Rewrite with AI
   * (contracts/pull-request-review.md, "Rewrite with AI"), held and settled as an answer is, in
   * `pull_request_rewrites`: at open also charged to its task's team (`teamId`), as the run was.
   */
  pullRequest?: { teamId: string | null; mode: 'open' | 'rewrite'; runId: string | null; mountId: string; number: number | null };
}

/**
 * The tables background calls are held in: search answers, memory's extraction calls, dictation's
 * transcriptions and pull requests' AI-written descriptions.
 */
export type HeldCallTable = 'search_answers' | 'memory_extractions' | 'dictations' | 'pull_request_rewrites';

/** How a search answer ended, for settling it. */
export interface AnswerOutcome {
  status: 'finished' | 'failed' | 'canceled';
  /** What to charge: its cost, its worst case when its counts never came, nothing when no call went out. */
  chargeCents: number;
  /** What the provider's counts cost; null when unpriced or unknown. */
  costCents: number | null;
  inputTokens: number;
  outputTokens: number;
  /** A dictation's audio, in seconds, as the provider counted it (else as Otterflo knew it). */
  seconds?: number;
  /** A dictation's model that answered, when another than the one held for (a fallback engine). */
  model?: RunModel | null;
}

/**
 * An image generate_image is about to make (contracts/spend.md, "Images"): in a run, charged as the
 * run is (its person, its team, the workspace) and out of the run's own limit; outside a run, to
 * its person and the workspace. On included models, the included caps too. A run on its person's
 * own plan still pays for its images: the workspace's key, the included models or Otterflo Cloud
 * make them, not the plan.
 */
export interface ImageHold {
  imageId: string;
  workspaceId: string;
  userId: string;
  runId: string | null;
  model: RunModel;
  size: string;
  included: boolean;
  /** Its worst case, in cents: what its budgets (and its run's limit) must have room for, held until it settles. */
  worstCents: number;
}

/** How an image call ended, for settling it. */
export interface ImageOutcome {
  status: 'finished' | 'failed' | 'canceled';
  /** What to charge: its cost, its worst case when its counts never came, nothing when no call went out or it was refused. */
  chargeCents: number;
  costCents: number | null;
  inputTokens: number;
  /** Text and thinking. */
  outputTokens: number;
  imageTokens: number;
  /** The model the charge is for, when another than the one held for answered (the next model of the image class). */
  model?: RunModel | null;
}

/** A budget too short for an image: "Marketing's budget for December has $0.20 left, less than this image could cost ($0.52)." */
export function imageBudgetWords(budget: BudgetState, month: string, worstCents: number): string {
  const left = remaining(budget);
  const label = budgetLabel(budget, month);
  const said = left < 1 ? `${label} is spent.` : `${label} has ${dollars(left)} left, less than this image could cost (${dollars(worstCents)}).`;
  return `${said} No image was made. An owner or admin can raise the budget.`;
}

/** A run's own limit too short for an image. */
export function imageRunWords(limitCents: number, leftCents: number, worstCents: number): string {
  return `This run has ${dollars(leftCents)} left of its spending limit of ${dollars(limitCents)}, less than this image could cost (${dollars(worstCents)}). No image was made.`;
}

/** How a run ended, for settling it. */
export interface RunOutcome {
  /** The last event carried the run's usage. False when the runner stopped in the middle of it. */
  usageKnown: boolean;
  /** `usage.costCents`: null for a model without a price. */
  costCents: number | null;
  /** `usage.inputTokens` and `outputTokens`, to cost an included run the runner sent no cost for. */
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * One run allowed past the spent budgets that charge it (contracts/spend.md, "Asking to go over"):
 * the grants Allow this run made, one per budget, for the run its request starts. It applies to
 * the run started inside `LedgerService.withAllowance`, and only for the person it was granted to.
 */
export interface Allowance {
  /** One `allow_run` grant per budget; the run takes them all. */
  grantIds: string[];
  workspaceId: string;
  /** The budgets the run may go past, each by `extraCents`. */
  budgetIds: string[];
  userId: string;
  extraCents: number;
}

/** A start that monthly budgets refuse, as `probeStart` reports it instead of throwing. */
export interface StartRefusal {
  /** The budget the refusal names: the one with the least left, then the narrowest. */
  budget: BudgetRef;
  /** Every spent budget that charges the run, the named one first. */
  spent: BudgetRef[];
  /** The month's first day, UTC. */
  month: string;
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
  included: boolean;
  /** As text, like `month`. */
  included_day: string | null;
  /** What its plugin calls hold now, and spent (contracts/plugins.md, "Spend"): apart from model spend. */
  plugin_held_cents: string;
  plugin_spent_cents: string;
  /** A helper's lead, whose pool reserved its slice; a lead's pool: what its agents reserve and were charged (contracts/spend.md, "Runs that start runs"). */
  parent_run_id: string | null;
  reserved_cents: string;
  helpers_spent_cents: string;
}

/** The two included caps' implicit budgets (contracts/spend.md, "Included AI"). Never in `spend_budgets`. */
const INCLUDED_MONTH = 'included:month';
const INCLUDED_DAY = 'included:day';
const isIncludedCap = (budgetId: string) => budgetId === INCLUDED_MONTH || budgetId === INCLUDED_DAY;

const INCLUDED_MESSAGES = {
  month: { message: "This month's included AI is used up. Add your own key in Settings.", summary: "This month's included AI is used up." },
  day: { message: "Today's included AI is used up. Add your own key in Settings, or try again tomorrow.", summary: "Today's included AI is used up." },
} as const;

/**
 * An included cap that isn't spent but is held by runs going now (contracts/spend.md, "Sizing
 * holds"): it says so, and what is left, instead of "used up".
 */
function includedWaiting(limit: 'month' | 'day', limitCents: number, spentCents: number): { message: string; summary: string } {
  const which = limit === 'month' ? "This month's" : "Today's";
  const summary = `${which} included AI is waiting on other runs' reservations.`;
  return {
    summary,
    message: `${which} included AI is waiting on other runs' reservations: ${dollars(Math.max(0, limitCents - spentCents))} is left, and runs going now hold it. Try again when they finish, or add your own key in Settings.`,
  };
}

/** The words for an included cap's refusal: used up only when its money is spent. */
const includedWords = (limit: 'month' | 'day', limitCents: number, spentCents: number, waiting: boolean) =>
  waiting ? includedWaiting(limit, limitCents, spentCents) : INCLUDED_MESSAGES[limit];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** When an included cap starts again: the next month's first day ("Jan 1"), or tomorrow. */
function includedResets(limit: 'month' | 'day', month: string): string {
  if (limit === 'day') return 'tomorrow';
  const next = (Number(month.slice(5, 7)) % 12) + 1;
  return `${SHORT_MONTHS[next - 1]} 1`;
}

/**
 * An included cap with money left, but less than what asks for it needs (contracts/spend.md,
 * "Sizing holds"): it says how much each is, never "used up", which is for a cap that is spent.
 */
export function includedShort(
  limit: 'month' | 'day',
  month: string,
  input: { needCents: number; leftCents: number; who?: 'run' | 'answer' | 'image' | 'dictation' | 'description' },
): { message: string; summary: string } {
  const which = limit === 'month' ? "this month's" : "today's";
  const needer =
    input.who === 'answer' ? 'this answer' : input.who === 'image' ? 'this image' : input.who === 'dictation' ? 'this recording' : input.who === 'description' ? 'this description' : "the run's next call";
  const who = input.who && input.who !== 'run' ? `${needer[0]!.toUpperCase()}${needer.slice(1)}` : "This run's next call";
  return {
    summary: `${which[0]!.toUpperCase()}${which.slice(1)} included AI has ${dollars(input.leftCents)} left, less than ${needer} needs.`,
    message: `${who} needs about ${dollars(input.needCents)} and ${which} included AI has ${dollars(input.leftCents)} left. Add your own model key in Settings › Models, or wait until ${includedResets(limit, month)}.`,
  };
}

/** The day a run counts in for the daily cap, UTC: `YYYY-MM-DD`. */
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

const RUN_COLUMNS = `"run_id", "workspace_id", "month"::text AS "month", "user_id", "team_id", "money", "limit_cents", "borrowed_cents", "held_cents", "spent_cents", "settled_at", "included", "included_day"::text AS "included_day", "plugin_held_cents", "plugin_spent_cents", "parent_run_id", "reserved_cents", "helpers_spent_cents"`;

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

/** A ledger row's pool (contracts/spend.md, "Runs that start runs"). */
const poolOf = (run: RunSpendRow): PoolRow => ({
  limitCents: run.limit_cents,
  borrowedCents: num(run.borrowed_cents),
  spentCents: num(run.spent_cents),
  heldCents: num(run.held_cents),
  pluginSpentCents: num(run.plugin_spent_cents),
  pluginHeldCents: num(run.plugin_held_cents),
  reservedCents: num(run.reserved_cents),
  helpersSpentCents: num(run.helpers_spent_cents),
});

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
  /** The allowance for the run being started in this call, if an approval starts it. */
  private readonly allowance = new AsyncLocalStorage<Allowance>();
  /** Set while `probeStart` checks a start: a budget's refusal is recorded here, not thrown. */
  private readonly probe = new AsyncLocalStorage<{ refusal: StartRefusal | null }>();
  /** The deployment's included models and their caps, or null when it includes none. */
  private readonly included: IncludedModels | null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notices: BudgetNoticesService,
    private readonly prices: ModelPricesService,
    @InjectEnv() env: Env,
  ) {
    this.included = includedModelsFrom(env);
  }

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
    const rows: Array<BudgetRow & { spent: string | null; held: string | null; raised: string | null }> = await manager.query(
      `SELECT b."id", b."scope", b."team_id", b."user_id", b."workspace_id", b."limit_cents",
              CASE b."scope" WHEN 'workspace' THEN w."name" WHEN 'team' THEN tm."name" ELSE COALESCE(NULLIF(u."name", ''), u."email") END AS "name",
              t."spent_cents" AS "spent", t."held_cents" AS "held",
              (SELECT SUM(g."amount_cents") FROM "spend_grants" g WHERE g."budget_id" = b."id" AND g."month" = $2 AND g."kind" = 'raise') AS "raised"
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
      // The month's limit: what is set, plus the month's raises.
      limitCents: row.limit_cents + num(row.raised),
      spentCents: num(row.spent),
      heldCents: num(row.held),
    }));
  }

  /**
   * Whether a run can start (contracts/spend.md, "Starting a run", steps 2 and 3): with any monthly
   * budget charging it, its models need a price, and no budget may be spent. A spent budget sends
   * its owners its `budget_spent` item. `cloudPrices`: Otterflo Cloud's prices, which price every
   * model of a run on the cloud's models.
   */
  async checkStart(workspaceId: string, charge: RunCharge, models: RunModel[], cloudPrices: CustomPrice[] = [], need: StartNeed = {}): Promise<number> {
    const floor = models[0] ? await this.callFloor(workspaceId, models[0], charge, cloudPrices) : MIN_CALL_CENTS;
    if (!charge.money) return floor;
    // A lane needs a model call for each lane run going and itself; any other start a cent (contracts/spend.md, "Sizing holds").
    const needCents = need.fundCalls ? floor * Math.max(1, need.fundCalls) : 0;
    if (charge.included) await this.checkIncluded(workspaceId, charge, models, needCents, floor);
    const budgets = await this.budgetsFor(workspaceId, charge.month, charge);
    if (!budgets.length) return floor;
    for (const model of models) {
      const custom = await this.callPrices(workspaceId, model, charge);
      if (!hasPrice(model.provider, model.id, [...custom, ...cloudPrices])) {
        throw spendError(
          'model_unpriced',
          `${model.id} has no price, and runs here have a spending budget, so Otterflo can't keep this run inside it. ` +
            'An owner or admin can set its price under model providers.',
          400,
          { provider: model.provider, model: model.id },
        );
      }
    }
    // A run an owner or admin allowed sees its budgets' limits plus the allowance.
    const allowance = this.allowanceFor(workspaceId, charge.userId);
    const stretched = withAllowances(budgets, new Map(allowance ? allowance.budgetIds.map((id) => [id, allowance.extraCents]) : []));
    const short = (budget: BudgetState) => (needCents ? remaining(budget) < needCents : isSpent(budget));
    const spentIds = new Set(stretched.filter(short).map((budget) => budget.budgetId));
    const spent = budgets.filter((budget) => spentIds.has(budget.budgetId));
    if (!spent.length) return floor;
    // Short only of what runs going now hold: the lane waits for them, nothing is spent.
    if (needCents && stretched.filter(short).every((budget) => cents(budget.limitCents - budget.spentCents) >= floor)) {
      const budget = bindingBudget(spent, needCents) ?? spent[0]!;
      throw spendError('budget_spent', startRefusal(budget, charge.month), 403, { budget: budgetRef(budget), month: monthKey(charge.month), retryable: true });
    }
    const budget = bindingBudget(spent, 1) ?? spent[0]!;
    const probe = this.probe.getStore();
    if (probe) {
      probe.refusal = {
        budget: budgetRef(budget),
        spent: [budget, ...spent.filter((other) => other.budgetId !== budget.budgetId)].map((spentBudget) => budgetRef(spentBudget)),
        month: charge.month,
      };
      return floor;
    }
    await this.notices.reached(workspaceId, charge.month, [budget], budget.budgetId);
    throw spendError('budget_spent', startRefusal(budget, charge.month), 403, {
      budget: budgetRef(budget),
      month: monthKey(charge.month),
      limitCents: budget.limitCents,
      spentCents: budget.spentCents,
      heldCents: budget.heldCents,
      // The person can ask to go over it: POST /v1/workspaces/:id/spend/requests.
      requestable: true,
    });
  }

  /**
   * What the budgets and included caps that charge a lead's new helpers have left for them now
   * (contracts/spend.md, "Sizing holds"): the least any of them has, plus what the lead holds itself
   * (it gives that back while it waits), less what its helpers going may still borrow of their
   * slices. With the cap's name, for the words of a refusal. Null when no money cap charges them.
   */
  async helpersRoom(workspaceId: string, leadRunId: string | null, charges: RunCharge[]): Promise<{ leftCents: number; name: string } | null> {
    let tightest: { leftCents: number; name: string } | null = null;
    const consider = (leftCents: number, name: string) => {
      if (!tightest || leftCents < tightest.leftCents) tightest = { leftCents, name };
    };
    const day = dayOf(new Date());
    for (const charge of charges) {
      if (!charge.money) continue;
      for (const budget of await this.budgetsFor(workspaceId, charge.month, charge)) consider(remaining(budget), budgetLabel(budget, charge.month));
      if (charge.included && this.included) {
        const state = await this.includedState(this.dataSource.manager, workspaceId, charge.month, day);
        consider(this.included.monthlyCents - state.month.spent - state.month.held, "This month's included AI");
        consider(this.included.dailyCents - state.day.spent - state.day.held, "Today's included AI");
      }
    }
    const found = tightest as { leftCents: number; name: string } | null;
    if (!found) return null;
    let back = 0;
    if (leadRunId && isUuid(leadRunId)) {
      const lead: Array<{ held: string }> = await this.dataSource.query(`SELECT "held_cents" AS "held" FROM "run_spend" WHERE "run_id" = $1 AND "settled_at" IS NULL`, [leadRunId]);
      back += num(lead[0]?.held);
      // Its helpers going may still borrow the rest of their slices.
      const going: RunSpendRow[] = await this.dataSource.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "parent_run_id" = $1 AND "settled_at" IS NULL AND "money"`, [leadRunId]);
      for (const helper of going) back -= Math.max(0, poolRoom(poolOf(helper)));
    }
    return { leftCents: Math.max(0, Math.floor(found.leftCents + back + 1e-9)), name: found.name };
  }

  /**
   * What one model call of `model` may cost at the least (contracts/spend.md, "Sizing holds"), at
   * the prices its run pays: the cloud's, the runner's table, then the operator's (included) or the
   * workspace's own.
   */
  async callFloor(workspaceId: string, model: RunModel, charge: Pick<RunCharge, 'included'>, cloudPrices: CustomPrice[] = []): Promise<number> {
    return callFloorCents(model, { custom: await this.callPrices(workspaceId, model, charge), cloud: cloudPrices });
  }

  /** The prices a run's model counts with besides the table's: the operator's alone on the included models, else the workspace's (pricesForCall). */
  private async callPrices(workspaceId: string, model: RunModel, charge: Pick<RunCharge, 'included'>): Promise<CustomPrice[]> {
    const operator = charge.included && this.included ? this.included.prices : null;
    return pricesForCall(operator ? [] : await this.prices.forProvider(workspaceId, model.provider), operator);
  }

  /**
   * Starts a run with an allowance past its spent budgets: `start` creates the run (as the run's
   * person), and the run that `record` saves inside it takes the grants. Used by Allow this run.
   */
  withAllowance<T>(allowance: Allowance, start: () => Promise<T>): Promise<T> {
    return this.allowance.run(allowance, start);
  }

  /**
   * Runs `check` (a run's `prepare`, which saves nothing) with a monthly budget's refusal recorded
   * instead of thrown, so a request to go over can be checked exactly as the run would start. Any
   * other refusal (the role cap, a model without a price) still throws.
   */
  async probeStart<T>(check: () => Promise<T>): Promise<{ result: T; refusal: StartRefusal | null }> {
    const probe: { refusal: StartRefusal | null } = { refusal: null };
    const result = await this.probe.run(probe, check);
    return { result, refusal: probe.refusal };
  }

  private allowanceFor(workspaceId: string, userId: string): Allowance | null {
    const allowance = this.allowance.getStore();
    return allowance && allowance.workspaceId === workspaceId && allowance.userId === userId ? allowance : null;
  }

  /** The allowances granted to a run, by budget. */
  private async allowancesOf(manager: EntityManager, runId: string): Promise<Map<string, number>> {
    const rows: Array<{ budget_id: string; extra: string }> = await manager.query(
      `SELECT "budget_id", SUM("amount_cents") AS "extra" FROM "spend_grants" WHERE "run_id" = $1 AND "kind" = 'allow_run' GROUP BY "budget_id"`,
      [runId],
    );
    return new Map(rows.map((row) => [row.budget_id, num(row.extra)]));
  }

  /**
   * A run on included models (contracts/spend.md, "Included AI"): its models need a price, and the
   * workspace's monthly allowance and the deployment's daily cap must have money left. Not
   * requestable: nobody in the workspace can raise either.
   */
  private async checkIncluded(workspaceId: string, charge: RunCharge, models: RunModel[], needCents = 0, floorCents = 0): Promise<void> {
    const included = this.included;
    if (!included) return;
    for (const model of models) {
      if (!includedPriced(included, model)) {
        throw spendError(
          'model_unpriced',
          `${model.id} is one of this deployment's included models but has no price, so Otterflo can't keep it inside the included allowance. ` +
            'The operator sets INCLUDED_PRICE_INPUT_USD_PER_MTOK and INCLUDED_PRICE_OUTPUT_USD_PER_MTOK.',
          400,
          { provider: model.provider, model: model.id },
        );
      }
    }
    const state = await this.includedState(this.dataSource.manager, workspaceId, charge.month, dayOf(new Date()));
    for (const limit of ['month', 'day'] as const) {
      const { spent, held } = state[limit];
      const limitCents = limit === 'month' ? included.monthlyCents : included.dailyCents;
      if (spent + held >= limitCents || (needCents && limitCents - spent - held < needCents)) {
        // Short only of what runs going hold: a lane waits for them (contracts/spend.md, "Sizing holds"), and the words say so.
        const retryable = needCents > 0 ? limitCents - spent >= floorCents : limitCents - spent >= 1;
        // Money left, but less than a model call: say how much, not "used up".
        const words =
          !retryable && limitCents - spent >= 1
            ? includedShort(limit, charge.month, { needCents: floorCents, leftCents: limitCents - spent - held })
            : includedWords(limit, limitCents, spent, retryable);
        throw spendError('included_spent', words.message, 403, { limit, limitCents, spentCents: spent, heldCents: held, ...(needCents || retryable ? { retryable } : {}) });
      }
    }
  }

  /** The included caps' spend: the workspace's month and the deployment's day. Locked when `manager` locked them. */
  private async includedState(manager: EntityManager, workspaceId: string, month: string, day: string) {
    const [monthRows, dayRows]: [Array<{ spent_cents: string; held_cents: string }>, Array<{ spent_cents: string; held_cents: string }>] = await Promise.all([
      manager.query(`SELECT "spent_cents", "held_cents" FROM "included_spend" WHERE "workspace_id" = $1 AND "month" = $2`, [workspaceId, month]),
      manager.query(`SELECT "spent_cents", "held_cents" FROM "included_spend_daily" WHERE "day" = $1`, [day]),
    ]);
    return {
      month: { spent: num(monthRows[0]?.spent_cents), held: num(monthRows[0]?.held_cents) },
      day: { spent: num(dayRows[0]?.spent_cents), held: num(dayRows[0]?.held_cents) },
    };
  }

  /** Locks the included caps' rows (made if missing): the month's, then the day's, after the budgets' totals. */
  private async lockIncluded(tx: EntityManager, workspaceId: string, month: string, day: string) {
    await tx.query(`INSERT INTO "included_spend" ("workspace_id", "month") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [workspaceId, month]);
    await tx.query(`SELECT 1 FROM "included_spend" WHERE "workspace_id" = $1 AND "month" = $2 FOR UPDATE`, [workspaceId, month]);
    await tx.query(`INSERT INTO "included_spend_daily" ("day") VALUES ($1) ON CONFLICT DO NOTHING`, [day]);
    await tx.query(`SELECT 1 FROM "included_spend_daily" WHERE "day" = $1 FOR UPDATE`, [day]);
    return this.includedState(tx, workspaceId, month, day);
  }

  private async addToIncluded(tx: EntityManager, workspaceId: string, month: string, day: string, spent: number, held: number): Promise<void> {
    if (!spent && !held) return;
    await tx.query(
      `UPDATE "included_spend" SET "spent_cents" = "spent_cents" + $3, "held_cents" = GREATEST("held_cents" + $4, 0), "updated_at" = now() WHERE "workspace_id" = $1 AND "month" = $2`,
      [workspaceId, month, cents(spent), cents(held)],
    );
    await tx.query(
      `UPDATE "included_spend_daily" SET "spent_cents" = "spent_cents" + $2, "held_cents" = GREATEST("held_cents" + $3, 0), "updated_at" = now() WHERE "day" = $1`,
      [day, cents(spent), cents(held)],
    );
  }

  /**
   * What an included run cost when its runner sent no cost: its tokens at the operator's price for
   * its model (what it reported spent still counts if more), else (a model the runner's own table
   * prices) everything it borrowed.
   */
  private async includedCost(tx: EntityManager, runId: string, outcome: RunOutcome, borrowed: number): Promise<number> {
    const rows: Array<{ model: { provider: string; id: string } | null }> = await tx.query(`SELECT "model" FROM "runs" WHERE "id" = $1`, [runId]);
    const input = outcome.inputTokens ?? 0;
    const rates = customRates(this.included?.prices.find((entry) => entry.model === rows[0]?.model?.id), input);
    const cost = rates ? callCostCents(rates, { inputTokens: input, outputTokens: outcome.outputTokens ?? 0, cachedInputTokens: 0 }, null) : null;
    return cost === null ? borrowed : cents(cost);
  }

  /** What a workspace's runs spent on included models in a month, for the Usage page. Null when none are included. */
  async includedUsage(workspaceId: string, month: string): Promise<{ allowanceCents: number; spentCents: number; heldCents: number } | null> {
    if (!this.included) return null;
    const rows: Array<{ spent_cents: string; held_cents: string }> = await this.dataSource.query(
      `SELECT "spent_cents", "held_cents" FROM "included_spend" WHERE "workspace_id" = $1 AND "month" = $2`,
      [workspaceId, month],
    );
    return { allowanceCents: this.included.monthlyCents, spentCents: num(rows[0]?.spent_cents), heldCents: num(rows[0]?.held_cents) };
  }

  /** Records who a new run charges, in the run's transaction. */
  async record(runId: string, workspaceId: string, charge: RunCharge, limitCents: number, manager: EntityManager): Promise<void> {
    const included = !!charge.included && charge.money;
    await manager.query(
      `INSERT INTO "run_spend" ("run_id", "workspace_id", "month", "user_id", "team_id", "money", "limit_cents", "included", "included_day", "parent_run_id") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [runId, workspaceId, charge.month, charge.userId, charge.teamId, charge.money, Math.round(limitCents), included, included ? dayOf(new Date()) : null, charge.parentRunId ?? null],
    );
    // A run started by Allow this run takes its grants: once, so only one run goes over.
    const allowance = charge.money ? this.allowanceFor(workspaceId, charge.userId) : null;
    if (allowance && allowance.grantIds.length) {
      const linked: unknown[] = await manager.query(`UPDATE "spend_grants" SET "run_id" = $1 WHERE "id" = ANY($2::uuid[]) AND "run_id" IS NULL RETURNING "id"`, [
        runId,
        allowance.grantIds,
      ]);
      const rows = Array.isArray(linked[0]) ? (linked[0] as unknown[]) : linked;
      if (rows.length !== allowance.grantIds.length) throw conflict('This run was allowed past its budgets once already.');
    }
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
      // A lead waiting for its helpers holds nothing (contracts/spend.md, "A parked lead holds nothing"): read after the row lock, so a park that committed first is seen.
      const status: Array<{ status: string }> = await tx.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId]);
      if (status[0]?.status === 'waiting_helpers') throw conflict('This run is waiting for the agents it started, so it borrows nothing until it is woken.');
      const month = run.month;
      const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
      await this.lockTotals(tx, run.workspace_id, month, subjects);
      const before = await this.budgetsFor(run.workspace_id, month, { userId: run.user_id, teamId: run.team_id }, tx);
      // A run on included models also fits in the included caps, as two more budgets (contracts/spend.md, "Included AI").
      const includedDay = run.included_day ?? dayOf(new Date());
      if (run.included && this.included) {
        const state = await this.lockIncluded(tx, run.workspace_id, month, includedDay);
        before.push(
          { budgetId: INCLUDED_MONTH, scope: 'workspace', subjectId: run.workspace_id, name: 'Included AI', limitCents: this.included.monthlyCents, spentCents: state.month.spent, heldCents: state.month.held },
          { budgetId: INCLUDED_DAY, scope: 'workspace', subjectId: run.workspace_id, name: 'Included AI', limitCents: this.included.dailyCents, spentCents: state.day.spent, heldCents: state.day.held },
        );
      }

      // What the run reports spent moves from held to spent: its total, a woken lead's earlier turns included.
      const held = num(run.held_cents);
      const delta = cents(Math.max(0, cents(input.spentCents) - num(run.spent_cents)));
      const fromHeld = Math.min(delta, held);
      const budgets = before.map((budget) => ({ ...budget, spentCents: cents(budget.spentCents + delta), heldCents: cents(Math.max(0, budget.heldCents - fromHeld)) }));
      const spent = cents(num(run.spent_cents) + delta);
      const runHeld = cents(held - fromHeld);
      // A budget this run was allowed past lends it up to its limit plus the allowance.
      const allowances = await this.allowancesOf(tx, runId);
      const plan = planGrant({
        budgets: withAllowances(budgets, allowances),
        // The run's own limit covers its plugin calls too (contracts/plugins.md, "Spend"), and a
        // lead's is its pool, less what its helpers reserve and were charged ("Runs that start runs").
        runRemainingCents: poolRoom({ ...poolOf(run), spentCents: spent, heldCents: runHeld }),
        minCents: input.minCents,
        wantCents: input.wantCents,
        runHeldCents: runHeld,
      });
      const granted = 'grantedCents' in plan ? plan.grantedCents : 0;
      const refused = 'refused' in plan ? plan.refused : null;
      // Short only while other runs hold the money: nothing is recorded, and the runner asks again (contracts/spend.md, "Sizing holds").
      const retryable = 'refused' in plan && plan.retryable;

      await this.addToTotals(tx, run.workspace_id, month, subjects, delta, granted - fromHeld);
      if (run.included && this.included) await this.addToIncluded(tx, run.workspace_id, month, includedDay, delta, granted - fromHeld);
      await tx.query(
        `UPDATE "run_spend" SET "spent_cents" = "spent_cents" + $2, "held_cents" = GREATEST("held_cents" - $3 + $4, 0),
           "borrowed_cents" = "borrowed_cents" + $4, "refused" = COALESCE($5::jsonb, "refused")
         WHERE "run_id" = $1`,
        [
          runId,
          delta,
          fromHeld,
          granted,
          refused && !retryable && refused !== 'run' && !isIncludedCap(refused.budgetId) ? JSON.stringify({ budget: budgetRef(refused), at: new Date().toISOString() }) : null,
        ],
      );
      const after = budgets.map((budget) => ({ ...budget, heldCents: cents(budget.heldCents + granted) }));
      return { run, month, delta, granted, refused, retryable, after, borrowed: cents(num(run.borrowed_cents) + granted), held: cents(runHeld + granted) };
    });

    const { run, month, refused, retryable } = outcome;
    // The included caps aren't budgets anyone owns: no Inbox items for them. A refusal that waits on others' holds isn't one.
    const after = outcome.after.filter((budget) => !isIncludedCap(budget.budgetId));
    if (outcome.delta > 0 || (refused && !retryable && (refused === 'run' || !isIncludedCap(refused.budgetId)))) {
      const refusedId = refused && !retryable && refused !== 'run' && !isIncludedCap(refused.budgetId) ? refused.budgetId : undefined;
      await this.notices.reached(run.workspace_id, month, after, refusedId);
    }
    if (refused && refused !== 'run' && isIncludedCap(refused.budgetId)) {
      const limit = refused.budgetId === INCLUDED_MONTH ? 'month' : 'day';
      const state = outcome.after.find((budget) => budget.budgetId === refused.budgetId) ?? refused;
      // What is left for this run: what isn't spent, nor held by other runs (what it holds itself is its own).
      const leftForRun = cents(state.limitCents - state.spentCents - Math.max(0, state.heldCents - outcome.held));
      const words =
        !retryable && leftForRun >= 1
          ? includedShort(limit, month, { needCents: cents(input.minCents + outcome.held), leftCents: leftForRun })
          : includedWords(limit, state.limitCents, state.spentCents, retryable);
      throw spendError('included_spent', words.message, 403, {
        limit,
        limitCents: state.limitCents,
        spentCents: state.spentCents,
        heldCents: state.heldCents,
        summary: words.summary,
        retryable,
      });
    }
    if (refused === 'run') {
      const words = poolRefusal(poolOf(run));
      throw spendError('budget_spent', words.message, 403, {
        budget: null,
        month: monthKey(month),
        limitCents: run.limit_cents,
        summary: words.summary,
        retryable: false,
      });
    }
    if (refused) {
      const state = after.find((budget) => budget.budgetId === refused.budgetId) ?? refused;
      throw spendError('budget_spent', retryable ? waitingMessage(state, month) : refusalMessage(state, month), 403, {
        budget: budgetRef(state),
        month: monthKey(month),
        limitCents: state.limitCents,
        spentCents: state.spentCents,
        heldCents: state.heldCents,
        summary: retryable ? waitingSummary(state, month) : refusalSummary(state, month),
        retryable,
      });
    }
    return { grantedCents: outcome.granted, borrowedCents: outcome.borrowed, heldCents: outcome.held };
  }

  /**
   * Gives back what a run holds and won't use now (contracts/spend.md, "Slices", "Giving back"):
   * moves what it reports spent from held to spent, as a borrow does, then lets go of everything it
   * borrowed beyond `spentCents + keepCents` (what its calls in flight reserved), in every budget
   * and included cap. The runner calls it while the run is idle, so a run between calls holds nothing.
   */
  async release(runId: string, input: ReleaseInput): Promise<ReleaseResult> {
    if (!isUuid(runId)) throw notFound('Run not found.');
    return this.dataSource.transaction(async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (!run.money) throw invalid("This run is on its person's own plan, so it holds no money.");
      const plan = releaseOf(
        { borrowedCents: num(run.borrowed_cents), spentCents: num(run.spent_cents), heldCents: num(run.held_cents) },
        input.spentCents,
        input.keepCents,
      );
      if (plan.deltaCents > 0 || plan.releasedCents > 0) {
        const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
        await this.lockTotals(tx, run.workspace_id, run.month, subjects);
        // Spend reported moves from held to spent; what goes back leaves held.
        await this.addToTotals(tx, run.workspace_id, run.month, subjects, plan.deltaCents, -(plan.fromHeldCents + plan.releasedCents));
        if (run.included && this.included) {
          const day = run.included_day ?? dayOf(new Date());
          await this.lockIncluded(tx, run.workspace_id, run.month, day);
          await this.addToIncluded(tx, run.workspace_id, run.month, day, plan.deltaCents, -(plan.fromHeldCents + plan.releasedCents));
        }
      }
      await tx.query(`UPDATE "run_spend" SET "spent_cents" = $2, "held_cents" = $3, "borrowed_cents" = $4 WHERE "run_id" = $1`, [
        runId,
        plan.spentCents,
        plan.heldCents,
        plan.borrowedCents,
      ]);
      return { releasedCents: plan.releasedCents, borrowedCents: plan.borrowedCents, heldCents: plan.heldCents };
    });
  }

  /**
   * Settles a run that ended: charges what it spent (its usage, or the last spend it reported, if
   * more; what it last reported when its usage is unknown) and gives back what it held. Once only:
   * a run already settled is left as it is.
   */
  async settle(runId: string, outcome: RunOutcome): Promise<boolean> {
    if (!isUuid(runId)) return false;
    const done = await this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [runId]);
      const run = rows[0];
      if (!run || run.settled_at) return null;
      // A helper's lead's row, locked before the budgets' totals: its reservation ends here (contracts/spend.md, "Runs that start runs").
      // A helper on its person's own plan reserved no money, so it gives nothing back.
      const lead = run.parent_run_id && run.money ? await tx.query(`SELECT "run_id" FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [run.parent_run_id]) : [];
      const month = run.month;
      const reported = num(run.spent_cents);
      // An included run always has a cost (contracts/spend.md, "Included AI"): without one from the
      // runner, its tokens at the operator's price, and never less than it borrowed.
      const includedCost = run.money && run.included && outcome.usageKnown && outcome.costCents === null ? await this.includedCost(tx, runId, outcome, num(run.borrowed_cents)) : null;
      const cost = outcome.costCents ?? includedCost;
      // A run whose usage never came (its runner stopped in the middle) is charged what it last
      // reported spent: what it borrowed and held is never spend (contracts/spend.md, "Settling").
      const final = !run.money ? 0 : outcome.usageKnown ? cents(Math.max(reported, cost ?? 0)) : reported;
      const delta = cents(final - reported);
      const release = num(run.held_cents);
      const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
      if (run.money && (delta > 0 || release > 0)) {
        await this.lockTotals(tx, run.workspace_id, month, subjects);
        await this.addToTotals(tx, run.workspace_id, month, subjects, delta, -release);
        if (run.included && this.included) {
          const day = run.included_day ?? dayOf(new Date());
          await this.lockIncluded(tx, run.workspace_id, month, day);
          await this.addToIncluded(tx, run.workspace_id, month, day, delta, -release);
        }
      }
      const priced = !run.money || !outcome.usageKnown || cost !== null;
      await tx.query(`UPDATE "run_spend" SET "spent_cents" = $2, "held_cents" = 0, "priced" = $3, "settled_at" = now() WHERE "run_id" = $1`, [runId, final, priced]);
      // A helper's slice stops being reserved: what it took from its lead's pool counts instead, and the rest goes back.
      if (lead.length) {
        await tx.query(
          `UPDATE "run_spend" SET "reserved_cents" = GREATEST("reserved_cents" - $2, 0), "helpers_spent_cents" = "helpers_spent_cents" + $3 WHERE "run_id" = $1`,
          [run.parent_run_id, run.limit_cents, settledHelperUse({ ...poolOf(run), chargedCents: final })],
        );
      }
      // The run shows the cost it was charged, in whole hundredths as the runner reports them.
      if (includedCost !== null) {
        await tx.query(`UPDATE "runs" SET "usage" = jsonb_set("usage", '{costCents}', to_jsonb($2::numeric)) WHERE "id" = $1`, [runId, Math.round(final * 100) / 100]);
      }
      return { run, month, delta };
    });
    if (!done) return false;
    if (done.run.money && done.delta > 0) {
      const budgets = await this.budgetsFor(done.run.workspace_id, done.month, { userId: done.run.user_id, teamId: done.run.team_id });
      await this.notices.reached(done.run.workspace_id, done.month, budgets);
    }
    return true;
  }

  /**
   * Reserves helpers' slices from a lead run's pool (contracts/spend.md, "Runs that start runs",
   * "Reserved at start"), under its row lock, so the lead's borrows and its starts take turns. They
   * fit when what the lead used, what its helpers reserve and were charged, and the new slices are
   * within its `maxCostCents`. A run from before budgets has no row, so nothing holds them back.
   */
  async reserve(leadRunId: string, slicesCents: number): Promise<{ reserved: true } | { reserved: false; leftCents: number }> {
    const amount = Math.max(0, Math.ceil(cents(slicesCents)));
    if (!amount || !isUuid(leadRunId)) return { reserved: true };
    return this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [leadRunId]);
      const run = rows[0];
      if (!run) return { reserved: true as const };
      if (run.settled_at) return { reserved: false as const, leftCents: 0 };
      const fit = fitSlices(poolOf(run), amount);
      if (!fit.fits) return { reserved: false as const, leftCents: fit.leftCents };
      await tx.query(`UPDATE "run_spend" SET "reserved_cents" = "reserved_cents" + $2 WHERE "run_id" = $1`, [leadRunId, amount]);
      return { reserved: true as const };
    });
  }

  /** Gives a lead's pool back slices it reserved for helpers that never got a run: stopped while they waited, or whose run couldn't start. */
  async unreserve(leadRunId: string, slicesCents: number): Promise<void> {
    const amount = Math.max(0, Math.ceil(cents(slicesCents)));
    if (!amount || !isUuid(leadRunId)) return;
    await this.dataSource.query(`UPDATE "run_spend" SET "reserved_cents" = GREATEST("reserved_cents" - $2, 0) WHERE "run_id" = $1`, [leadRunId, amount]);
  }

  /**
   * A lead parked to wait for its helpers (contracts/spend.md, "A parked lead holds nothing"), in
   * the park's own transaction (`manager`): what it reported spent (`reportedCents`, the run's
   * total over all its turns) is charged, and everything it borrowed and didn't spend goes back to
   * every budget and included cap. Its helpers' reservations stay. A run on its person's own plan,
   * a settled one and one from before budgets are left as they are.
   */
  async park(runId: string, reportedCents: number, manager: EntityManager): Promise<void> {
    if (!isUuid(runId)) return;
    const rows: RunSpendRow[] = await manager.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [runId]);
    const run = rows[0];
    if (!run || run.settled_at || !run.money) return;
    const park = parkOf({ spentCents: num(run.spent_cents), heldCents: num(run.held_cents) }, reportedCents);
    if (park.deltaCents > 0 || park.heldCents > 0) {
      const subjects = subjectsOf({ workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id });
      await this.lockTotals(manager, run.workspace_id, run.month, subjects);
      await this.addToTotals(manager, run.workspace_id, run.month, subjects, park.deltaCents, -park.heldCents);
      if (run.included && this.included) {
        const day = run.included_day ?? dayOf(new Date());
        await this.lockIncluded(manager, run.workspace_id, run.month, day);
        await this.addToIncluded(manager, run.workspace_id, run.month, day, park.deltaCents, -park.heldCents);
      }
    }
    // It keeps borrowed only what it spent; a woken lead borrows again from there.
    await manager.query(`UPDATE "run_spend" SET "spent_cents" = $2, "held_cents" = 0, "borrowed_cents" = $2 WHERE "run_id" = $1`, [runId, park.spentCents]);
  }

  /**
   * Holds money for a priced call outside the model (contracts/spend.md, "Plugin calls"): a plugin
   * call's quote, or a web call's price (contracts/web-tools.md, "Spend"), out of every monthly
   * budget that charges the run (or, without a run, the person's and the workspace's) and out of
   * the run's own limit while the run goes. A call that doesn't fit is refused with `403`
   * `budget_spent`. A run on its person's own plan holds nothing, unless `ownPlanToo` (a web call:
   * the plan pays for the model, not the web), and then only its budgets, having no limit of its
   * own. Answers the month it counts in.
   */
  async pluginHold(input: { runId: string | null; workspaceId: string; userId: string; teamId: string | null; cents: number; ownPlanToo?: boolean }): Promise<string> {
    const cost = cents(input.cents);
    const outcome = await this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = input.runId && isUuid(input.runId) ? await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [input.runId]) : [];
      const run = rows[0] ?? null;
      const charge = run ? { workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id } : { workspaceId: input.workspaceId, userId: input.userId, teamId: input.teamId };
      const month = run ? run.month : monthOf(new Date());
      if (cost <= 0 || (run && !run.money && !input.ownPlanToo)) return { month, refused: null };
      const subjects = subjectsOf(charge);
      await this.lockTotals(tx, charge.workspaceId, month, subjects);
      const budgets = await this.budgetsFor(charge.workspaceId, month, { userId: charge.userId, teamId: charge.teamId }, tx);
      const short = budgets.find((budget) => budget.limitCents - budget.spentCents - budget.heldCents < cost);
      if (short) return { month, refused: short };
      // A lead's own limit is its pool, less what its helpers reserve and were charged.
      if (run && run.money && !run.settled_at && poolRoom(poolOf(run)) < cost) return { month, refused: 'run' as const, limit: run.limit_cents };
      await this.addToTotals(tx, charge.workspaceId, month, subjects, 0, cost);
      if (run && run.money) await tx.query(`UPDATE "run_spend" SET "plugin_held_cents" = "plugin_held_cents" + $2 WHERE "run_id" = $1`, [run.run_id, cost]);
      return { month, refused: null };
    });
    if (outcome.refused === 'run') {
      throw spendError('budget_spent', `This run's spending limit of ${dollars((outcome as { limit: number }).limit)} is used up, so the call did not run.`, 403, {
        budget: null,
        month: monthKey(outcome.month),
      });
    }
    if (outcome.refused) {
      throw spendError('budget_spent', `${refusalSummary(outcome.refused, outcome.month)} The call did not run. An owner or admin can raise the budget.`, 403, {
        budget: budgetRef(outcome.refused),
        month: monthKey(outcome.month),
      });
    }
    return outcome.month;
  }

  /** Charges a priced call what it cost, and lets go of what `pluginHold` held for it (`ownPlanToo` as it held). */
  async pluginSettle(input: { runId: string | null; workspaceId: string; userId: string; teamId: string | null; month: string; heldCents: number; spentCents: number; ownPlanToo?: boolean }): Promise<void> {
    const held = cents(input.heldCents);
    const spent = cents(input.spentCents);
    if (held <= 0 && spent <= 0) return;
    await this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = input.runId && isUuid(input.runId) ? await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [input.runId]) : [];
      const run = rows[0] ?? null;
      if (run && !run.money && !input.ownPlanToo) return;
      const charge = run ? { workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id } : { workspaceId: input.workspaceId, userId: input.userId, teamId: input.teamId };
      const subjects = subjectsOf(charge);
      await this.lockTotals(tx, charge.workspaceId, input.month, subjects);
      await this.addToTotals(tx, charge.workspaceId, input.month, subjects, spent, -held);
      if (run && run.money) {
        await tx.query(`UPDATE "run_spend" SET "plugin_held_cents" = GREATEST("plugin_held_cents" - $2, 0), "plugin_spent_cents" = "plugin_spent_cents" + $3 WHERE "run_id" = $1`, [run.run_id, held, spent]);
      }
    });
  }

  /**
   * Holds a search answer's worst case from every budget that charges it, and records the answer
   * (contracts/spend.md, "Search answers"), under the locks and in the order a slice takes them.
   * Refuses, recording nothing, when a budget or an included cap has no room for it: `budget_spent`
   * (not requestable), `included_spent`; and `model_unpriced` when a budget would charge a model
   * without a price.
   */
  async holdAnswer(hold: AnswerHold): Promise<void> {
    const worst = cents(Math.max(0, hold.worstCents));
    const teamId = hold.memory?.teamId ?? hold.pullRequest?.teamId ?? null;
    const charge = { userId: hold.userId, teamId };
    const calls = hold.dictation ? 'recordings' : hold.pullRequest ? 'Rewrite with AI' : 'answers';
    if (!hold.priced) {
      if (hold.included) {
        throw spendError('model_unpriced', `${hold.model.id} is one of this deployment's included models but has no price, so Otterflo can't keep ${calls} inside the included allowance.`, 400, {
          provider: hold.model.provider,
          model: hold.model.id,
        });
      }
      if ((await this.budgetsFor(hold.workspaceId, hold.month, charge)).length) {
        throw spendError(
          'model_unpriced',
          `${hold.model.id} has no price, and a spending budget charges you, so Otterflo can't keep ${calls} inside it. An owner or admin can set its price under model providers.`,
          400,
          { provider: hold.model.provider, model: hold.model.id },
        );
      }
    }
    const day = dayOf(new Date());
    const refused = await this.dataSource.transaction(async (tx) => {
      const subjects = subjectsOf({ workspaceId: hold.workspaceId, userId: hold.userId, teamId });
      await this.lockTotals(tx, hold.workspaceId, hold.month, subjects);
      const budgets = await this.budgetsFor(hold.workspaceId, hold.month, charge, tx);
      const short = worst > 0 ? bindingBudget(budgets, worst) : null;
      if (short) return { kind: 'budget' as const, budget: short };
      if (hold.included && this.included) {
        const state = await this.lockIncluded(tx, hold.workspaceId, hold.month, day);
        for (const limit of ['month', 'day'] as const) {
          const limitCents = limit === 'month' ? this.included.monthlyCents : this.included.dailyCents;
          const { spent, held } = state[limit];
          if (spent + held + worst > limitCents || spent + held >= limitCents) return { kind: 'included' as const, limit, limitCents, spent, held };
        }
        await this.addToIncluded(tx, hold.workspaceId, hold.month, day, 0, worst);
      }
      await this.addToTotals(tx, hold.workspaceId, hold.month, subjects, 0, worst);
      if (hold.memory) {
        await tx.query(
          `INSERT INTO "memory_extractions" ("id", "workspace_id", "user_id", "team_id", "chat_id", "task_id", "model", "status", "month", "included", "included_day", "worst_cents", "held_cents", "priced")
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'answering', $8, $9, $10, $11, $11, $12)`,
          [hold.answerId, hold.workspaceId, hold.userId, teamId, hold.memory.chatId, hold.memory.taskId, JSON.stringify({ provider: hold.model.provider, id: hold.model.id }), hold.month, hold.included, hold.included ? day : null, worst, hold.priced],
        );
        return null;
      }
      if (hold.dictation) {
        await tx.query(
          `INSERT INTO "dictations" ("id", "workspace_id", "user_id", "model", "status", "month", "included", "included_day", "worst_cents", "held_cents", "priced")
           VALUES ($1, $2, $3, $4, 'transcribing', $5, $6, $7, $8, $8, $9)`,
          [hold.answerId, hold.workspaceId, hold.userId, JSON.stringify({ provider: hold.model.provider, id: hold.model.id }), hold.month, hold.included, hold.included ? day : null, worst, hold.priced],
        );
        return null;
      }
      if (hold.pullRequest) {
        const pull = hold.pullRequest;
        await tx.query(
          `INSERT INTO "pull_request_rewrites" ("id", "workspace_id", "user_id", "team_id", "mode", "run_id", "mount_id", "pr_number", "model", "status", "month", "included", "included_day", "worst_cents", "held_cents", "priced")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'rewriting', $10, $11, $12, $13, $13, $14)`,
          [
            hold.answerId,
            hold.workspaceId,
            hold.userId,
            teamId,
            pull.mode,
            pull.runId,
            pull.mountId,
            pull.number,
            JSON.stringify({ provider: hold.model.provider, id: hold.model.id }),
            hold.month,
            hold.included,
            hold.included ? day : null,
            worst,
            hold.priced,
          ],
        );
        return null;
      }
      await tx.query(
        `INSERT INTO "search_answers" ("id", "workspace_id", "user_id", "parent_id", "model", "status", "month", "included", "included_day", "worst_cents", "held_cents", "priced")
         VALUES ($1, $2, $3, $4, $5, 'answering', $6, $7, $8, $9, $9, $10)`,
        [hold.answerId, hold.workspaceId, hold.userId, hold.parentId, JSON.stringify({ provider: hold.model.provider, id: hold.model.id }), hold.month, hold.included, hold.included ? day : null, worst, hold.priced],
      );
      return null;
    });
    if (refused?.kind === 'included') {
      const { limit, limitCents, spent, held } = refused;
      // Held by runs going now, not spent: it says so.
      const waiting = held > 0 && limitCents - spent >= Math.max(1, worst);
      const words =
        !waiting && limitCents - spent - held >= 1
          ? includedShort(limit, hold.month, { needCents: worst, leftCents: limitCents - spent - held, who: hold.dictation ? 'dictation' : hold.pullRequest ? 'description' : 'answer' })
          : includedWords(limit, limitCents, spent, waiting);
      throw spendError('included_spent', words.summary, 403, { limit, limitCents, spentCents: spent, heldCents: held });
    }
    if (refused) {
      const budget = refused.budget;
      await this.notices.reached(hold.workspaceId, hold.month, [budget], budget.budgetId);
      throw spendError('budget_spent', `${hold.dictation ? 'Dictation is' : hold.pullRequest ? 'Rewrite with AI is' : 'Answers are'} paused: ${refusalSummary(budget, hold.month)}`, 403, {
        budget: budgetRef(budget),
        month: monthKey(hold.month),
        limitCents: budget.limitCents,
        spentCents: budget.spentCents,
        heldCents: budget.heldCents,
      });
    }
  }

  /**
   * Settles a search answer, once: charges `chargeCents` to every budget that charges it, lets go
   * of its hold, and records its counts. False when it was settled already.
   */
  async settleAnswer(answerId: string, outcome: AnswerOutcome, table: HeldCallTable = 'search_answers'): Promise<boolean> {
    if (!isUuid(answerId)) return false;
    const done = await this.dataSource.transaction(async (tx) => {
      const rows: Array<{ workspace_id: string; user_id: string; team_id: string | null; month: string; included: boolean; included_day: string | null; held_cents: string; settled_at: Date | null }> =
        await tx.query(
          `SELECT "workspace_id", "user_id", ${table === 'memory_extractions' || table === 'pull_request_rewrites' ? '"team_id"' : 'NULL::uuid AS "team_id"'}, "month"::text AS "month", "included", "included_day"::text AS "included_day", "held_cents", "settled_at"
           FROM "${table}" WHERE "id" = $1 FOR UPDATE`,
          [answerId],
        );
      const row = rows[0];
      if (!row || row.settled_at) return null;
      const charge = cents(Math.max(0, outcome.chargeCents));
      const release = num(row.held_cents);
      const subjects = subjectsOf({ workspaceId: row.workspace_id, userId: row.user_id, teamId: row.team_id });
      if (charge > 0 || release > 0) {
        await this.lockTotals(tx, row.workspace_id, row.month, subjects);
        await this.addToTotals(tx, row.workspace_id, row.month, subjects, charge, -release);
        if (row.included && this.included) {
          const day = row.included_day ?? dayOf(new Date());
          await this.lockIncluded(tx, row.workspace_id, row.month, day);
          await this.addToIncluded(tx, row.workspace_id, row.month, day, charge, -release);
        }
      }
      await tx.query(
        `UPDATE "${table}" SET "status" = $2, "spent_cents" = $3, "held_cents" = 0, "cost_cents" = $4, "input_tokens" = $5, "output_tokens" = $6, "settled_at" = now()
         WHERE "id" = $1`,
        [answerId, outcome.status, charge, outcome.costCents === null ? null : cents(outcome.costCents), Math.max(0, Math.round(outcome.inputTokens)), Math.max(0, Math.round(outcome.outputTokens))],
      );
      if (table === 'dictations') {
        await tx.query(`UPDATE "dictations" SET "seconds" = $2, "model" = COALESCE($3::jsonb, "model") WHERE "id" = $1`, [
          answerId,
          Math.max(0, Math.round((outcome.seconds ?? 0) * 100) / 100),
          outcome.model ? JSON.stringify({ provider: outcome.model.provider, id: outcome.model.id }) : null,
        ]);
      }
      return { row, charge };
    });
    if (!done) return false;
    if (done.charge > 0) {
      const budgets = await this.budgetsFor(done.row.workspace_id, done.row.month, { userId: done.row.user_id, teamId: done.row.team_id });
      await this.notices.reached(done.row.workspace_id, done.row.month, budgets);
    }
    return true;
  }

  /**
   * Settles a workspace's answers left holding money (their API instance stopped while they ran):
   * those unsettled `minutes` after they started, each at its worst case. Returns how many.
   */
  async settleStaleAnswers(workspaceId: string, minutes = 10, table: HeldCallTable = 'search_answers'): Promise<number> {
    if (!isUuid(workspaceId)) return 0;
    const rows: Array<{ id: string; worst_cents: string }> = await this.dataSource.query(
      `SELECT "id", "worst_cents" FROM "${table}"
       WHERE "workspace_id" = $1 AND "settled_at" IS NULL AND "created_at" < now() - make_interval(mins => $2)
       ORDER BY "created_at" LIMIT 50`,
      [workspaceId, minutes],
    );
    let settled = 0;
    for (const row of rows) {
      const charged = await this.settleAnswer(row.id, { status: 'failed', chargeCents: num(row.worst_cents), costCents: null, inputTokens: 0, outputTokens: 0 }, table);
      if (charged) settled++;
    }
    return settled;
  }

  /**
   * Holds an image's worst case (contracts/spend.md, "Images") and records the image, under the
   * run's ledger row lock, then its budgets' totals, then the included caps, as a slice takes them.
   * Refuses, recording nothing, when a budget, the run's own limit or an included cap has no room:
   * `budget_spent` (not requestable: the agent asks for a smaller image, or a person raises the
   * budget) or `included_spent`.
   */
  async holdImage(hold: ImageHold): Promise<void> {
    const worst = cents(Math.max(0, hold.worstCents));
    const day = dayOf(new Date());
    const refused = await this.dataSource.transaction(async (tx) => {
      const rows: RunSpendRow[] = hold.runId && isUuid(hold.runId) ? await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [hold.runId]) : [];
      const run = rows[0] ?? null;
      const charge = run ? { workspaceId: run.workspace_id, userId: run.user_id, teamId: run.team_id } : { workspaceId: hold.workspaceId, userId: hold.userId, teamId: null };
      const month = run ? run.month : monthOf(new Date());
      const subjects = subjectsOf(charge);
      await this.lockTotals(tx, charge.workspaceId, month, subjects);
      const budgets = await this.budgetsFor(charge.workspaceId, month, { userId: charge.userId, teamId: charge.teamId }, tx);
      const short = worst > 0 ? bindingBudget(budgets, worst) : null;
      if (short) return { kind: 'budget' as const, budget: short, month, workspaceId: charge.workspaceId };
      // The run's own limit while it goes (a lead's: its pool, less what its agents reserve and were charged).
      if (run && run.money && !run.settled_at && poolRoom(poolOf(run)) < worst) return { kind: 'run' as const, limit: run.limit_cents, left: poolRoom(poolOf(run)), month };
      if (hold.included && this.included) {
        const state = await this.lockIncluded(tx, charge.workspaceId, month, day);
        for (const limit of ['month', 'day'] as const) {
          const limitCents = limit === 'month' ? this.included.monthlyCents : this.included.dailyCents;
          const { spent, held } = state[limit];
          if (spent + held + worst > limitCents || spent + held >= limitCents) return { kind: 'included' as const, limit, limitCents, spent, held, month };
        }
        await this.addToIncluded(tx, charge.workspaceId, month, day, 0, worst);
      }
      await this.addToTotals(tx, charge.workspaceId, month, subjects, 0, worst);
      if (run && run.money) await tx.query(`UPDATE "run_spend" SET "plugin_held_cents" = "plugin_held_cents" + $2 WHERE "run_id" = $1`, [run.run_id, worst]);
      await tx.query(
        `INSERT INTO "image_generations" ("id", "workspace_id", "user_id", "team_id", "run_id", "model", "size", "status", "month", "included", "included_day", "worst_cents", "held_cents")
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'generating', $8, $9, $10, $11, $11)`,
        [
          hold.imageId,
          charge.workspaceId,
          charge.userId,
          charge.teamId,
          run ? run.run_id : null,
          JSON.stringify({ provider: hold.model.provider, id: hold.model.id }),
          hold.size,
          month,
          hold.included && !!this.included,
          hold.included && this.included ? day : null,
          worst,
        ],
      );
      return null;
    });
    if (refused?.kind === 'included') {
      const { limit, limitCents, spent, held } = refused;
      const waiting = held > 0 && limitCents - spent >= Math.max(1, worst);
      const words =
        !waiting && limitCents - spent - held >= 1 ? includedShort(limit, refused.month, { needCents: worst, leftCents: limitCents - spent - held, who: 'image' }) : includedWords(limit, limitCents, spent, waiting);
      throw spendError('included_spent', words.message, 403, { limit, limitCents, spentCents: spent, heldCents: held });
    }
    if (refused?.kind === 'run') {
      throw spendError('budget_spent', imageRunWords(refused.limit, refused.left, worst), 403, { budget: null, month: monthKey(refused.month) });
    }
    if (refused) {
      const budget = refused.budget;
      await this.notices.reached(refused.workspaceId, refused.month, [budget], budget.budgetId);
      throw spendError('budget_spent', imageBudgetWords(budget, refused.month, worst), 403, {
        budget: budgetRef(budget),
        month: monthKey(refused.month),
        limitCents: budget.limitCents,
        spentCents: budget.spentCents,
        heldCents: budget.heldCents,
      });
    }
  }

  /**
   * Settles an image, once: charges `chargeCents` to every budget (and included cap) that held it,
   * and to its run's own limit, lets go of the hold, and records its counts. False when it was
   * settled already.
   */
  async settleImage(imageId: string, outcome: ImageOutcome): Promise<boolean> {
    if (!isUuid(imageId)) return false;
    const done = await this.dataSource.transaction(async (tx) => {
      const rows: Array<{ workspace_id: string; user_id: string; team_id: string | null; run_id: string | null; month: string; included: boolean; included_day: string | null; held_cents: string; settled_at: Date | null }> =
        await tx.query(
          `SELECT "workspace_id", "user_id", "team_id", "run_id", "month"::text AS "month", "included", "included_day"::text AS "included_day", "held_cents", "settled_at"
           FROM "image_generations" WHERE "id" = $1 FOR UPDATE`,
          [imageId],
        );
      const row = rows[0];
      if (!row || row.settled_at) return null;
      const run: Array<{ money: boolean }> = row.run_id ? await tx.query(`SELECT "money" FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [row.run_id]) : [];
      const charge = cents(Math.max(0, outcome.chargeCents));
      const release = num(row.held_cents);
      const subjects = subjectsOf({ workspaceId: row.workspace_id, userId: row.user_id, teamId: row.team_id });
      if (charge > 0 || release > 0) {
        await this.lockTotals(tx, row.workspace_id, row.month, subjects);
        await this.addToTotals(tx, row.workspace_id, row.month, subjects, charge, -release);
        if (row.included && this.included) {
          const day = row.included_day ?? dayOf(new Date());
          await this.lockIncluded(tx, row.workspace_id, row.month, day);
          await this.addToIncluded(tx, row.workspace_id, row.month, day, charge, -release);
        }
        if (run[0]?.money) {
          await tx.query(`UPDATE "run_spend" SET "plugin_held_cents" = GREATEST("plugin_held_cents" - $2, 0), "plugin_spent_cents" = "plugin_spent_cents" + $3 WHERE "run_id" = $1`, [row.run_id, release, charge]);
        }
      }
      await tx.query(
        `UPDATE "image_generations" SET "status" = $2, "spent_cents" = $3, "held_cents" = 0, "cost_cents" = $4, "input_tokens" = $5, "output_tokens" = $6, "image_tokens" = $7,
           "model" = COALESCE($8::jsonb, "model"), "settled_at" = now()
         WHERE "id" = $1`,
        [
          imageId,
          outcome.status,
          charge,
          outcome.costCents === null ? null : cents(outcome.costCents),
          Math.max(0, Math.round(outcome.inputTokens)),
          Math.max(0, Math.round(outcome.outputTokens)),
          Math.max(0, Math.round(outcome.imageTokens)),
          outcome.model ? JSON.stringify({ provider: outcome.model.provider, id: outcome.model.id }) : null,
        ],
      );
      return { row, charge };
    });
    if (!done) return false;
    if (done.charge > 0) {
      const budgets = await this.budgetsFor(done.row.workspace_id, done.row.month, { userId: done.row.user_id, teamId: done.row.team_id });
      await this.notices.reached(done.row.workspace_id, done.row.month, budgets);
    }
    return true;
  }

  /**
   * Settles a workspace's images left holding money (their API instance stopped while they were
   * made): those unsettled `minutes` after they started, each at its worst case. Returns how many.
   */
  async settleStaleImages(workspaceId: string, minutes = 15): Promise<number> {
    if (!isUuid(workspaceId)) return 0;
    const rows: Array<{ id: string; worst_cents: string }> = await this.dataSource.query(
      `SELECT "id", "worst_cents" FROM "image_generations"
       WHERE "workspace_id" = $1 AND "settled_at" IS NULL AND "created_at" < now() - make_interval(mins => $2)
       ORDER BY "created_at" LIMIT 50`,
      [workspaceId, minutes],
    );
    let settled = 0;
    for (const row of rows) {
      const charged = await this.settleImage(row.id, { status: 'failed', chargeCents: num(row.worst_cents), costCents: null, inputTokens: 0, outputTokens: 0, imageTokens: 0 });
      if (charged) settled++;
    }
    return settled;
  }

  private async lockRun(tx: EntityManager, runId: string): Promise<RunSpendRow> {
    const rows: RunSpendRow[] = await tx.query(`SELECT ${RUN_COLUMNS} FROM "run_spend" WHERE "run_id" = $1 FOR UPDATE`, [runId]);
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
