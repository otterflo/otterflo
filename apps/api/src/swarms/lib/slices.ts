// A lead's budget is the pool for its whole tree (contracts/agent-swarms.md, "Nesting"): the
// arithmetic of reserving helpers' slices from it, and the default shares. Money in whole cents,
// time in whole working minutes. Framework-free.
import type { RunBudget } from '../../runs/lib/run-types.js';
import { dollars } from '../../spend/lib/budget-math.js';
import type { HelperSlice, HelperSpent } from './swarm-types.js';

/** What one model call of a helper's model may cost at the least (`callFloorCents`), and the model, for the message. */
export interface CallFloor {
  cents: number;
  model: string;
}

/** What the money caps that charge the helpers (a monthly budget, included AI) have left for them, and the cap's name. */
export interface MoneyRoom {
  leftCents: number;
  name: string;
}

/** What a lead's pool holds now. */
export interface PoolState {
  /** The lead's budget: its run's `budget`, or a local agent's pool. */
  budget: RunBudget;
  /** The lead's own spend so far: what it spent or holds borrowed, and its working minutes. */
  own: HelperSpent;
  /** The slices of helpers going (pending ones included): reserved until they end. */
  reserved: HelperSpent;
  /** What helpers that ended spent: their reservation became that. */
  ended: HelperSpent;
}

/** A helper needs at least this much: 10 cents (on keys) and 3 minutes. */
export const MIN_SLICE = { costCents: 10, minutes: 3 } as const;

/** The lead keeps a fifth of its budget for combining, at least $0.50 and 5 minutes, at most what is left. */
export const LEAD_RESERVE = { share: 5, costCents: 50, minutes: 5 } as const;

/**
 * What the pool has left for new slices: the budget less the lead's own spend, the slices reserved
 * by helpers going and the spend of helpers that ended, never below 0. Whole cents and minutes, rounded down.
 */
export function poolLeft(pool: PoolState): HelperSpent {
  const left = (budget: number, ...used: number[]) => Math.max(0, Math.floor(budget - used.reduce((sum, value) => sum + value, 0) + 1e-9));
  return {
    costCents: left(pool.budget.maxCostCents, pool.own.costCents, pool.reserved.costCents, pool.ended.costCents),
    minutes: left(pool.budget.maxMinutes, pool.own.minutes, pool.reserved.minutes, pool.ended.minutes),
  };
}

/** The lead's reserve for combining, out of what is left. */
export function leadReserve(budget: RunBudget, left: HelperSpent): HelperSpent {
  return {
    costCents: Math.min(Math.max(Math.floor(budget.maxCostCents / LEAD_RESERVE.share), LEAD_RESERVE.costCents), left.costCents),
    minutes: Math.min(Math.max(Math.floor(budget.maxMinutes / LEAD_RESERVE.share), LEAD_RESERVE.minutes), left.minutes),
  };
}

/** Why the slices asked for don't fit: the `helper_budget` tool error, with what is left for helpers. */
export interface SliceProblem {
  code: 'helper_budget';
  message: string;
  left: HelperSpent;
}

/**
 * The slices for the helpers of one call, in order, or why they don't fit. A helper's `budget` is
 * used as asked when it fits (the pool less what this call reserves before it); the rest share what
 * is left after the lead's reserve equally, rounded down. `money: false` (helpers on a person's own
 * plan) reserves minutes and no money; a list says it for each helper, so a call can mix them: only
 * those with money share the money. `who` words the message for a run's pool or a local agent's.
 */
export function planSlices(
  pool: PoolState,
  asked: ReadonlyArray<Partial<RunBudget> | undefined>,
  options: { money: boolean | readonly boolean[]; who?: 'run' | 'pool'; calls?: ReadonlyArray<CallFloor | null>; room?: MoneyRoom | null } = { money: true },
): { slices: HelperSlice[] } | { problem: SliceProblem } {
  // What the budgets or included AI that charge the helpers have left binds when it is less than the pool (contracts/spend.md, "Sizing holds").
  const fromPool = poolLeft(pool);
  const room = options.room && options.room.leftCents < fromPool.costCents ? options.room : null;
  const left = room ? { ...fromPool, costCents: Math.max(0, Math.floor(room.leftCents)) } : fromPool;
  const reserve = leadReserve(pool.budget, left);
  const pays = (index: number) => (typeof options.money === 'boolean' ? options.money : options.money[index] !== false);
  const money = asked.some((_, index) => pays(index));
  // A helper's slice holds at least one model call of its model (contracts/spend.md, "Sizing holds").
  const callOf = (index: number): CallFloor | null => {
    const call = options.calls?.[index];
    return call && call.cents > MIN_SLICE.costCents ? call : null;
  };
  const dims = [
    { key: 'maxCostCents' as const, spent: 'costCents' as const, min: (index: number) => callOf(index)?.cents ?? MIN_SLICE.costCents, on: money, applies: pays },
    { key: 'maxMinutes' as const, spent: 'minutes' as const, min: () => MIN_SLICE.minutes, on: true, applies: () => true },
  ];
  const slices: HelperSlice[] = asked.map(() => ({ maxCostCents: 0, maxMinutes: 0 }));
  // What the message says is left for helpers: past the lead's reserve in each dimension default shares come into.
  const defaulted = (key: 'maxCostCents' | 'maxMinutes') => asked.some((budget, index) => (key === 'maxMinutes' || pays(index)) && budget?.[key] === undefined);
  const forHelpers: HelperSpent = {
    costCents: Math.max(0, left.costCents - (defaulted('maxCostCents') ? reserve.costCents : 0)),
    minutes: Math.max(0, left.minutes - (defaulted('maxMinutes') ? reserve.minutes : 0)),
  };
  const problem = (message?: string): { problem: SliceProblem } => ({
    problem: { code: 'helper_budget', left: forHelpers, message: message ?? refusal(forHelpers, { ...options, money }) },
  });

  for (const dim of dims) {
    if (!dim.on) continue;
    let explicit = 0;
    const open: number[] = [];
    for (const [index, budget] of asked.entries()) {
      // A helper on a person's plan reserves no money: its slice's money stays 0.
      if (!dim.applies(index)) continue;
      const value = budget?.[dim.key];
      if (value === undefined) {
        open.push(index);
        continue;
      }
      if (!Number.isFinite(value) || value < dim.min(index)) return problem(tooSmall({ money, call: callOf(index) }));
      slices[index]![dim.key] = Math.floor(value);
      explicit += Math.floor(value);
    }
    if (explicit > left[dim.spent]) return problem();
    if (!open.length) continue;
    const share = Math.floor((left[dim.spent] - reserve[dim.spent] - explicit) / open.length);
    const least = Math.max(...open.map((index) => dim.min(index)));
    if (share < least || share < 1) {
      // Short of a model call each: say so, so the lead starts fewer instead of agents that stop at once.
      const call = dim.key === 'maxCostCents' ? open.map(callOf).find((found) => found?.cents === least) : null;
      return call ? problem(perCall(forHelpers, call, options.who, room)) : problem();
    }
    for (const index of open) slices[index]![dim.key] = share;
  }
  return { slices };
}

function refusal(left: HelperSpent, options: { money: boolean; who?: 'run' | 'pool' }): string {
  const what = options.money ? `${dollars(left.costCents)} and ${minutesWords(left.minutes)}` : minutesWords(left.minutes);
  return options.who === 'pool'
    ? `Your pool has ${what} left for the agents you start. Start fewer, or give each one less.`
    : `This run has ${what} left for the agents it starts. Start fewer, or give each one less.`;
}

function tooSmall(options: { money: boolean; call?: CallFloor | null }): string {
  if (options.call) return `Give each agent at least ${dollars(options.call.cents)} (one model call on ${options.call.model}) and ${MIN_SLICE.minutes} minutes.`;
  return options.money
    ? `Give each agent at least ${dollars(MIN_SLICE.costCents)} and ${MIN_SLICE.minutes} minutes.`
    : `Give each agent at least ${MIN_SLICE.minutes} minutes.`;
}

function perCall(left: HelperSpent, call: CallFloor, who?: 'run' | 'pool', room?: MoneyRoom | null): string {
  const start = room
    ? `${room.name} has ${dollars(room.leftCents)} left, ${dollars(left.costCents)} of it for the agents ${who === 'pool' ? 'you start' : 'this run starts'}`
    : who === 'pool'
      ? `Your pool has ${dollars(left.costCents)} left for the agents you start`
      : `This run has ${dollars(left.costCents)} left for the agents it starts`;
  return `${start}, and each needs at least ${dollars(call.cents)} for one model call on ${call.model}. Start fewer.`;
}

/** "6 minutes", "1 minute". */
export function minutesWords(minutes: number): string {
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** Sums spends and slices: `reserved` from slices, `ended` from spends. */
export function sumSpent(items: ReadonlyArray<HelperSpent>): HelperSpent {
  return items.reduce((sum, item) => ({ costCents: sum.costCents + item.costCents, minutes: sum.minutes + item.minutes }), { costCents: 0, minutes: 0 });
}

export const sliceAsSpent = (slice: HelperSlice): HelperSpent => ({ costCents: slice.maxCostCents, minutes: slice.maxMinutes });

/**
 * What a helper's ended run spent, for the pool: its cost (all of its slice when its cost is unknown),
 * and its working minutes, never more than its slice (the runner stops it there).
 */
export function spentOfRun(slice: HelperSlice, run: { costCents: number | null; minutes: number }): HelperSpent {
  return {
    costCents: run.costCents === null ? slice.maxCostCents : Math.max(0, run.costCents),
    minutes: Math.min(slice.maxMinutes, Math.max(0, Math.ceil(run.minutes))),
  };
}
