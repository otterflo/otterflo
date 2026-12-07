// A helper's run that moves to another place (contracts/agent-swarms.md, "Where helpers run": a moved
// helper stays in its tree): which helper a run belongs to, what its next run carries of its slice,
// and the words when a move can't carry it, so it stops instead. Framework-free.
import type { RunBudget } from '../../runs/lib/run-types.js';
import { spentOfRun } from './slices.js';
import type { HelperSlice, HelperSpent, HelperStoppedBy } from './swarm-types.js';

/** Who a helper that a move couldn't carry was stopped by: its lead may start it again. */
export const MOVE_STOPPER: HelperStoppedBy = { kind: 'lead_ended', name: 'Its move' };

/**
 * How long a helper's old run may be ended by a move before the move starts its next one: until
 * then its end doesn't end the helper (the move carries it); after, it does, as for any run (a move
 * the API never finished).
 */
export const MOVE_GRACE_MS = 5 * 60_000;

/**
 * Whether a run is one of this helper's: one of its runs, or a run of its swarm on its task, which
 * a move (or a start) made before the helper's row names it. A run with a swarm is a helper's run.
 */
export function isRunOfHelper(row: { swarmId: string; taskId: string; runIds?: readonly string[] | null }, run: { id: string; swarmId: string | null; taskId: string | null }): boolean {
  if ((row.runIds ?? []).includes(run.id)) return true;
  return !!run.swarmId && run.swarmId === row.swarmId && !!run.taskId && run.taskId.toUpperCase() === row.taskId.toUpperCase();
}

/**
 * What a moved helper's next run carries: what its slice has left after its old run's spend (that
 * spend, kept), or why it can't move. A helper on its person's plan runs where its lead runs, so it
 * never moves; a slice with less than a cent or a minute left has nothing to carry.
 */
export function moveOfHelper(
  row: { slice: HelperSlice; plan: unknown },
  run: { usage: { costCents: number | null } | null; startedAt: Date | null; finishedAt: Date | null },
  now: Date,
): { budget: RunBudget; spent: HelperSpent } | { cannot: string } {
  if (row.plan) return { cannot: "it runs on its person's own plan, where the run that started it runs" };
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : now.getTime();
  const minutes = run.startedAt ? Math.max(0, end - new Date(run.startedAt).getTime()) / 60_000 : 0;
  const spent = spentOfRun(row.slice, { costCents: run.usage ? run.usage.costCents : 0, minutes });
  const budget = { maxCostCents: Math.floor(row.slice.maxCostCents - spent.costCents), maxMinutes: Math.floor(row.slice.maxMinutes - spent.minutes) };
  if (budget.maxCostCents < 1 || budget.maxMinutes < 1) return { cannot: 'its share of the budget is spent' };
  return { budget, spent };
}

/** What a move answers when it stopped a helper it couldn't carry. */
export function cantMoveWords(agent: string, place: string, why: string): string {
  return `${agent} was started by another run, and it can't carry on at ${place} with what it was given (${why}), so it stopped. The run that started it hears, and can start it again.`;
}
