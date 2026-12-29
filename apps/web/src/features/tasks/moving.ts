import { patchTask, type DropPlan } from "./board";
import type { MoveOutcome } from "./move";
import type { TaskSummary } from "./types";

/*
 * Moves that are on their way. A card stands at its new place the moment it is dropped. Until the API
 * has answered, every list that arrives (a poll, an event about another file) gets the move laid over
 * it again, so no card jumps back for a moment. Moves of one card go out one after another: each is based
 * on what the one before it saved, or a quick second drag would lose to the first.
 */

interface Moving {
  plan: DropPlan;
  sent: Promise<MoveOutcome>;
}

const moving = new Map<string, Moving>();

const keyOf = (workspaceId: string, taskId: string) => `${workspaceId}:${taskId}`;

/** A list as it arrived, with every move that is still on its way laid over it. */
export function withMoves(workspaceId: string, tasks: TaskSummary[]): TaskSummary[] {
  let list = tasks;
  for (const [key, { plan }] of moving) {
    if (key.startsWith(`${workspaceId}:`)) list = patchTask(list, key.slice(workspaceId.length + 1), plan);
  }
  return list;
}

/** Whether a move in this workspace still waits for its answer. */
export const isMoving = (workspaceId: string): boolean => [...moving.keys()].some((key) => key.startsWith(`${workspaceId}:`));

/**
 * Sends a move after the ones of the same card before it. `last` is false when another one of that card
 * came meanwhile: its place counts then, and this answer is only good for its version.
 */
export async function inTurn(workspaceId: string, taskId: string, plan: DropPlan, send: () => Promise<MoveOutcome>): Promise<{ outcome: MoveOutcome; last: boolean }> {
  const key = keyOf(workspaceId, taskId);
  const before = moving.get(key);
  const sent = before ? before.sent.then(send, send) : send();
  const mine: Moving = { plan: { ...before?.plan, ...plan }, sent };
  moving.set(key, mine);
  const outcome = await sent;
  const last = moving.get(key) === mine;
  if (last) moving.delete(key);
  return { outcome, last };
}
