// A helper's state from its run, and when a lead stops waiting (contracts/agent-swarms.md, "Helper",
// "Waiting and waking", "Stuck helpers"). States come only from the runs' own records, never from
// reading an agent's text. Framework-free.
import type { RunStatus } from '../../runs/lib/run-types.js';
import { type HelperState, isEndedHelper, isGoingHelper, type WaitUntil } from './swarm-types.js';

/**
 * A helper's state now: its row's while it waits for a place or once it ended; otherwise its run's
 * (starting, working, or waiting for its person's card). A helper that leads helpers of its own and
 * waits for them is still working.
 */
export function liveState(stored: HelperState, run: { status: RunStatus } | null): HelperState {
  if (stored === 'pending' || isEndedHelper(stored) || !run) return stored;
  switch (run.status) {
    case 'queued':
      return 'queued';
    case 'waiting_approval':
      return 'needs_person';
    case 'running':
    case 'waiting_helpers':
      return 'working';
    case 'finished':
    case 'failed':
    case 'stopped':
      // The run ended and its hook hasn't run yet.
      return run.status;
  }
}

/** What a lead waits for: `until`, for these helpers (task IDs) or, with null, every one. */
export interface WaitCondition {
  until: WaitUntil;
  helpers: readonly string[] | null;
}

/** A helper as waiting reads it: its state, and whether its lead has its result yet. */
export interface HelperWaitState {
  helper: string;
  state: HelperState;
  /** It ended and its lead hasn't had its result (a wake, a prompt, or get_helper_result). */
  unread: boolean;
}

/**
 * A helper as waiting reads it, from its row and its state now (`liveState`). One whose run ended
 * before the run-ended hook kept its result still goes, for waiting: its result is on its way, so a
 * turn of its lead that ends then parks for it, and no wake goes out without it; the hook's own wake
 * brings it (the sweep's, should the hook be lost).
 */
export function waitState(row: { taskId: string; state: HelperState; resultReadAt: Date | null }, live: HelperState): HelperWaitState {
  const kept = isEndedHelper(row.state);
  return { helper: row.taskId, state: !kept && isEndedHelper(live) ? 'working' : live, unread: kept && !row.resultReadAt };
}

/**
 * Whether a lead should hear from its helpers now: something it hasn't read, and either nothing is
 * going any more, or its condition holds for the helpers it waits for: `any`, one ended; `all`, every
 * one ended, or one failed or was stopped (so it can retry it).
 */
export function wakeDue(wait: WaitCondition | null, helpers: readonly HelperWaitState[]): boolean {
  const unread = helpers.filter((helper) => helper.unread && isEndedHelper(helper.state));
  if (!unread.length) return false;
  if (!helpers.some((helper) => isGoingHelper(helper.state))) return true;
  const condition = wait ?? { until: 'all', helpers: null };
  const wanted = condition.helpers ? new Set(condition.helpers.map((id) => id.toUpperCase())) : null;
  const considered = wanted ? helpers.filter((helper) => wanted.has(helper.helper.toUpperCase())) : helpers;
  const news = considered.filter((helper) => helper.unread && isEndedHelper(helper.state));
  if (!news.length) return false;
  if (condition.until === 'any') return true;
  if (!considered.some((helper) => isGoingHelper(helper.state))) return true;
  return news.some((helper) => helper.state === 'failed' || helper.state === 'stopped');
}

/** What `turn-ended` does at the end of a turn, before it is worded. */
export type TurnDecision =
  /** A helper with messages from its lead: they are its next prompt. */
  | { next: 'messages' }
  /** A lead with news from its helpers now: they are its next prompt. */
  | { next: 'results' }
  /** A lead whose helpers still go: it waits, holding nothing. */
  | { next: 'park' }
  | { next: 'finish' };

/**
 * The three answers of `turn-ended`: messages for a helper come first; a lead never finishes while
 * its helpers work, so it gets its news now, or parks; a run whose decision card waits for its
 * person (or whose answer is on its way: `cards`) parks too; anything else finishes.
 */
export function decideTurn(input: { messages: number; helpers: readonly HelperWaitState[] | null; wait: WaitCondition | null; cards?: number }): TurnDecision {
  if (input.messages > 0) return { next: 'messages' };
  const helpers = input.helpers ?? [];
  if (helpers.length && wakeDue(input.wait, helpers)) return { next: 'results' };
  if (helpers.some((helper) => isGoingHelper(helper.state))) return { next: 'park' };
  // Asked its person with a card (contracts/agent-swarms.md, "Asking the person"): their answer wakes it.
  if ((input.cards ?? 0) > 0) return { next: 'park' };
  return { next: 'finish' };
}

/** The longest a lead waits for its helpers before it is woken (HELPERS_WAIT_HOURS). */
export const HELPERS_WAIT_HOURS = 24;
/** A wake asked for longer ago than this, for a lead still waiting, was lost: the sweep wakes it. */
export const LOST_WAKE_MS = 60_000;

/** Whether a lead has waited past HELPERS_WAIT_HOURS. */
export function waitedTooLong(waitingSince: Date | null, now: Date, hours = HELPERS_WAIT_HOURS): boolean {
  return !!waitingSince && now.getTime() - waitingSince.getTime() >= hours * 3_600_000;
}

/** Whether a lead's wake may have been lost: never asked for, or asked for over a minute ago. */
export function wakeLost(wakeRequestedAt: Date | null, now: Date): boolean {
  return !wakeRequestedAt || now.getTime() - wakeRequestedAt.getTime() > LOST_WAKE_MS;
}

/**
 * Whether a helper on a person's Mac worked past its slice's minutes: a Mac doesn't enforce
 * `maxMinutes`, so the sweep stops it. Its working time is read from its events: from its start,
 * less the time its person's cards were open.
 */
export function pastSlice(input: { startedAt: Date | null; heldMs: number; maxMinutes: number }, now: Date): boolean {
  if (!input.startedAt) return false;
  return now.getTime() - input.startedAt.getTime() - Math.max(0, input.heldMs) > input.maxMinutes * 60_000;
}
