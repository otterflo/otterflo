// Runs that start runs (contracts/spend.md, "Runs that start runs"): a lead's `maxCostCents` is the
// pool for its whole tree, kept on its ledger row. What the lead has left for its own borrows and
// for new slices, what a park gives back, and what a helper took from its lead when it ends.
// Framework-free. Amounts are cents, kept to hundredths of a cent as Postgres stores them.
import { cents, dollars } from './budget-math.js';

/** A ledger row as the pool needs it. */
export interface PoolRow {
  /** The run's own limit (`budget.maxCostCents`): a lead's pool. */
  limitCents: number;
  /** Every slice granted to it and not given back. */
  borrowedCents: number;
  spentCents: number;
  heldCents: number;
  pluginSpentCents: number;
  pluginHeldCents: number;
  /** The slices its helpers going reserve, waiting ones included. */
  reservedCents: number;
  /** What its ended helpers were charged. */
  helpersSpentCents: number;
}

/** What a run used of its own limit: what it borrowed, or what it spent and holds if that is more, and its plugin calls. */
export function ownUse(row: Pick<PoolRow, 'borrowedCents' | 'spentCents' | 'heldCents' | 'pluginSpentCents' | 'pluginHeldCents'>): number {
  return cents(Math.max(row.borrowedCents, row.spentCents + row.heldCents) + row.pluginSpentCents + row.pluginHeldCents);
}

/** What a lead's agents took from its pool: the slices of those going, and what those that ended were charged. */
export const helpersUse = (row: Pick<PoolRow, 'reservedCents' | 'helpersSpentCents'>): number => cents(row.reservedCents + row.helpersSpentCents);

/**
 * What a run's own limit still lets it use: its pool, less what it used itself and what its agents
 * reserved or were charged. For a run that started none, its limit less what it used, as before.
 */
export function poolRoom(row: PoolRow): number {
  return cents(row.limitCents - ownUse(row) - helpersUse(row));
}

/**
 * Whether new slices fit in a lead's pool now: they must be at most what the pool has left, in
 * whole cents (contracts/spend.md, "Runs that start runs", "Reserved at start").
 */
export function fitSlices(row: PoolRow, slicesCents: number): { fits: boolean; leftCents: number } {
  const leftCents = Math.max(0, Math.floor(poolRoom(row) + 1e-9));
  return { fits: Math.ceil(cents(slicesCents)) <= leftCents, leftCents };
}

/** What a park changes: the turn's spend is charged, and everything borrowed and not spent goes back. */
export interface Park {
  /** Spend reported since the last borrow, moved into spent. */
  deltaCents: number;
  /** What the run held: all of it leaves the budgets' held, the part it spent as spend. */
  heldCents: number;
  /** The run's spend after the park: also what it keeps borrowed. */
  spentCents: number;
}

/**
 * A lead's park (contracts/spend.md, "A parked lead holds nothing"): `reportedCents` is what the
 * runner reported spent at `turn-ended`, the run's total over all its turns. The spend it reported
 * and the ledger hadn't moved yet is charged; every cent held goes back, so the waiting lead holds
 * nothing.
 */
export function parkOf(row: Pick<PoolRow, 'spentCents' | 'heldCents'>, reportedCents: number): Park {
  const delta = cents(Math.max(0, cents(reportedCents) - row.spentCents));
  return { deltaCents: delta, heldCents: cents(row.heldCents), spentCents: cents(row.spentCents + delta) };
}

/** What a release changes (contracts/spend.md, "Giving back"). */
export interface Release {
  /** Spend reported since the last borrow, moved into spent. */
  deltaCents: number;
  /** Of that spend, what came out of what the run held. */
  fromHeldCents: number;
  /** What the run gives back to its budgets. */
  releasedCents: number;
  /** The run's row after it. */
  spentCents: number;
  heldCents: number;
  borrowedCents: number;
}

/**
 * A run giving back what it holds: `reportedCents` is its spend so far (moved from held to spent,
 * as a borrow moves it), and it keeps borrowed only that plus `keepCents`, what its calls in flight
 * reserved. Never more than it held goes back, and it never keeps less than it spent.
 */
export function releaseOf(row: Pick<PoolRow, 'borrowedCents' | 'spentCents' | 'heldCents'>, reportedCents: number, keepCents: number): Release {
  const delta = cents(Math.max(0, cents(reportedCents) - row.spentCents));
  const fromHeld = Math.min(delta, row.heldCents);
  const spent = cents(row.spentCents + delta);
  const heldAfterSpend = cents(row.heldCents - fromHeld);
  const keep = cents(Math.max(0, keepCents));
  const released = cents(Math.max(0, Math.min(heldAfterSpend, row.borrowedCents - spent - keep)));
  const held = cents(heldAfterSpend - released);
  return { deltaCents: delta, fromHeldCents: fromHeld, releasedCents: released, spentCents: spent, heldCents: held, borrowedCents: cents(Math.max(spent, row.borrowedCents - released)) };
}

/**
 * What a helper took from its lead's pool once it settled: what it was charged, its plugin calls,
 * and, when it led agents of its own (depth 2), what they were charged and what those still going
 * reserve. Its reservation (its slice) ends, and the rest of the slice goes back to the pool.
 */
export function settledHelperUse(helper: Pick<PoolRow, 'pluginSpentCents' | 'pluginHeldCents' | 'reservedCents' | 'helpersSpentCents'> & { chargedCents: number }): number {
  return cents(helper.chargedCents + helper.pluginSpentCents + helper.pluginHeldCents + helpersUse(helper));
}

/**
 * Why a lead's borrow was refused when its own pool is what is short. `summary` is the run's line
 * people read, so it says "subagents"; `message` answers the agent's model call.
 */
export function poolRefusal(row: Pick<PoolRow, 'limitCents' | 'reservedCents' | 'helpersSpentCents'>): { message: string; summary: string } {
  const limit = dollars(row.limitCents);
  const agents = helpersUse(row);
  if (agents <= 0) {
    return { message: `This run has borrowed all of its own spending limit of ${limit}.`, summary: `The run reached its spending limit of ${limit}.` };
  }
  return {
    message: `This run's spending limit of ${limit} is used up: ${dollars(agents)} of it is for the agents it started.`,
    summary: `The run reached its spending limit of ${limit}, with ${dollars(agents)} of it for the subagents it started.`,
  };
}
