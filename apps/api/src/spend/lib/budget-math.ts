// The ledger's arithmetic, without the database (contracts/spend.md). Amounts are cents, kept to
// hundredths of a cent as Postgres stores them (numeric(16,4) rounds to four places).

import { type BudgetScope, type BudgetState, NOTICE_LEVELS, type NoticeLevel, type Subject } from './spend-types.js';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The month a moment falls in, as its first day in UTC: `2026-11-01`. */
export function monthOf(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** `?month=2026-11` as the month's first day, or null when it isn't one. */
export function parseMonth(value: string): string | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value.trim());
  return match ? `${match[1]}-${match[2]}-01` : null;
}

/** `2026-11-01` as the API shows it: `2026-11`. */
export const monthKey = (month: string): string => month.slice(0, 7);

/** `2026-11-01` in a sentence: "November". */
export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

/** Cents to hundredths of a cent, as stored, so float noise never reaches the ledger. */
export const cents = (value: number): number => Math.round(value * 10_000) / 10_000;

/** "$12.50". */
export function dollars(value: number): string {
  return `$${(Math.max(value, 0) / 100).toFixed(2)}`;
}

/** What a budget has left for the month: its limit, less what was spent and what runs hold now. */
export function remaining(budget: Pick<BudgetState, 'limitCents' | 'spentCents' | 'heldCents'>): number {
  return cents(budget.limitCents - budget.spentCents - budget.heldCents);
}

/** Nothing is left: a run that starts now could not borrow a cent. */
export const isSpent = (budget: Pick<BudgetState, 'limitCents' | 'spentCents' | 'heldCents'>): boolean => remaining(budget) < 1;

/** The order a refusal names budgets in: the narrowest first. */
const NARROWEST: Record<BudgetScope, number> = { person: 0, team: 1, workspace: 2 };

/**
 * The budget a refusal names among those that can't give `needCents`: the one with the least left,
 * then the narrowest (person, then team, then workspace). Null when every one can.
 */
export function bindingBudget(budgets: readonly BudgetState[], needCents = 1): BudgetState | null {
  const short = budgets.filter((budget) => remaining(budget) < needCents);
  short.sort((a, b) => remaining(a) - remaining(b) || NARROWEST[a.scope] - NARROWEST[b.scope]);
  return short[0] ?? null;
}

export interface GrantInput {
  budgets: readonly BudgetState[];
  /** What the run's own limit (`maxCostCents`) still allows it to borrow. */
  runRemainingCents: number;
  /** The least that lets the run's waiting call go: its floor (contracts/spend.md, "Sizing holds"). */
  minCents: number;
  /** What the run asks for: its call as asked, at least a slice. */
  wantCents: number;
  /** What the run itself holds now in every one of `budgets`: a refusal is `retryable` when only others' holds stand in the way. */
  runHeldCents?: number;
}

export type Grant = { grantedCents: number } | { refused: BudgetState | 'run'; retryable: boolean };

/** A grant takes at most this share of what a budget other runs hold money in has left, so runs going at once share it. */
export const GRANT_SHARE = 0.5;

/**
 * A slice: the most, in whole cents, up to what the run wants that fits in every budget and in the
 * run's own limit, and, in a budget other runs hold money in now, at most half of what it has left
 * when that half is more than `minCents` (contracts/spend.md, "Slices", "Sizing holds"). Less than
 * `minCents` is no grant: the budget with the least left refuses it (or the run's own limit, when
 * that is what is short), `retryable` when the budget would have room once other runs give back
 * what they hold.
 */
export function planGrant(input: GrantInput): Grant {
  const min = Math.max(1, Math.ceil(cents(input.minCents)));
  const want = Math.max(min, Math.ceil(cents(input.wantCents)));
  const runHeld = Math.max(0, input.runHeldCents ?? 0);
  const room = Math.min(...input.budgets.map(remaining), input.runRemainingCents);
  // Shared only where other runs hold money now: a run alone in its budgets may take what is left.
  const busy = input.budgets.filter((budget) => budget.heldCents - runHeld >= 1);
  const share = busy.length ? Math.max(min, Math.floor(Math.min(...busy.map(remaining)) * GRANT_SHARE)) : Number.POSITIVE_INFINITY;
  const granted = Math.floor(Math.min(want, room, share));
  if (granted >= min) return { grantedCents: granted };
  const budget = bindingBudget(input.budgets, min);
  if (!budget) return { refused: 'run', retryable: false };
  // Room once every other run gives back what it holds: its limit, less what was spent and what this run holds.
  const freed = cents(budget.limitCents - budget.spentCents - Math.min(runHeld, budget.heldCents));
  return { refused: budget, retryable: freed >= min };
}

/** The Inbox levels a budget's spend has reached: 80% and 100% of its limit. */
export function levelsReached(limitCents: number, spentCents: number): NoticeLevel[] {
  return NOTICE_LEVELS.filter((level) => spentCents * 100 >= limitCents * level);
}

/** `percent` for a budget: spend over the limit, rounded down. */
export const percentOf = (limitCents: number, spentCents: number): number => Math.floor((spentCents * 100) / limitCents);

export interface ChargedRun {
  workspaceId: string;
  userId: string;
  teamId: string | null;
}

/**
 * Who a run is charged to: its person, the team that owns its folder (none for chat runs), and the
 * workspace. Sorted the way the ledger locks them, so two runs always lock in the same order.
 */
export function subjectsOf(run: ChargedRun): Subject[] {
  const subjects: Subject[] = [
    { scope: 'workspace', id: run.workspaceId },
    { scope: 'person', id: run.userId },
    ...(run.teamId ? [{ scope: 'team' as const, id: run.teamId }] : []),
  ];
  return subjects.sort((a, b) => (a.scope === b.scope ? a.id.localeCompare(b.id) : a.scope.localeCompare(b.scope)));
}

/** How messages name a budget: "Marketing's budget for November". */
export function budgetLabel(budget: Pick<BudgetState, 'name' | 'scope'>, month: string): string {
  const owner = budget.scope === 'workspace' ? `The ${budget.name} workspace's` : possessive(budget.name);
  return `${owner} budget for ${monthName(month)}`;
}

function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

/** The line a run's summary uses when a budget stops it. */
export function refusalSummary(budget: BudgetState, month: string): string {
  const label = budgetLabel(budget, month);
  const left = remaining(budget);
  return left < 1 ? `${label} is spent.` : `${label} has ${dollars(left)} left, less than the next model call could cost.`;
}

/** What the agent hears when its call is refused, and what a refused start says. */
export function refusalMessage(budget: BudgetState, month: string): string {
  return `${refusalSummary(budget, month)} Otterflo stopped the run's model calls. An owner or admin can raise the budget.`;
}

/**
 * The line for a refusal that only other runs' holds cause (contracts/spend.md, "Sizing holds"):
 * the money isn't spent, it is reserved by runs going now.
 */
export function waitingSummary(budget: BudgetState, month: string): string {
  const left = cents(budget.limitCents - budget.spentCents);
  return `${budgetLabel(budget, month)} is waiting on other runs' reservations: ${dollars(left)} is left, and runs going now hold ${dollars(Math.min(budget.heldCents, left))} of it.`;
}

/** What such a refusal says to the agent or the person: the money comes back as those runs finish. */
export function waitingMessage(budget: BudgetState, month: string): string {
  return `${waitingSummary(budget, month)} Try again when they finish.`;
}

/** The `budget_spent` message for a run that can't start. */
export function startRefusal(budget: BudgetState, month: string): string {
  const label = budgetLabel(budget, month);
  const spent = `${dollars(budget.spentCents)} of ${dollars(budget.limitCents)}`;
  if (budget.spentCents >= budget.limitCents) return `${label} is spent: ${spent}. An owner or admin can raise it.`;
  // Not spent: held by runs going now, which give it back as they finish (contracts/spend.md, "Sizing holds").
  return `${label} is waiting on other runs' reservations: ${spent} is spent, and ${dollars(budget.heldCents)} is held by runs going now. Try again when they finish, or an owner or admin can raise it.`;
}
