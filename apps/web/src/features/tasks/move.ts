import { firstName } from "@/lib/storage/authors";
import { conflictingTask } from "./api";
import { patchTask, replaceTask, type DropPlan } from "./board";
import type { Task, TaskSummary, UpdateTaskInput } from "./types";

/*
 * Moving a card: send the new status, and the new rank where the column has places, with the version
 * the card was based on. A stale version answers 409 with the current task: the card takes the current
 * values (it "refreshes") and the person is told why it didn't move.
 */

export type MoveOutcome =
  | { kind: "moved"; task: Task }
  | { kind: "conflict"; current: Task }
  | { kind: "failed"; error: unknown };

/** Sends a move. Never throws: a conflict and a failure are outcomes. */
export async function sendMove(
  patch: (input: UpdateTaskInput) => Promise<Task>,
  plan: DropPlan,
  baseVersion: number | undefined,
): Promise<MoveOutcome> {
  try {
    const input: UpdateTaskInput = { ...(plan.rank !== undefined ? { rank: plan.rank } : {}), ...(plan.status ? { status: plan.status } : {}) };
    if (baseVersion !== undefined) input.baseVersion = baseVersion;
    return { kind: "moved", task: await patch(input) };
  } catch (error) {
    const current = conflictingTask(error);
    return current ? { kind: "conflict", current } : { kind: "failed", error };
  }
}

/**
 * The list once a move settles. `list` already shows the move (optimistic); `before` is the list
 * from before it. A move takes the server's copy; a conflict takes the current task; a failure
 * puts the card back where it was.
 */
export function settleMove(list: readonly TaskSummary[], before: readonly TaskSummary[], taskId: string, outcome: MoveOutcome): TaskSummary[] {
  switch (outcome.kind) {
    case "moved":
      return replaceTask(list, outcome.task);
    case "conflict":
      return replaceTask(list, outcome.current);
    case "failed": {
      const previous = before.find((task) => task.id === taskId);
      // Its place alone: whatever else changed in it meanwhile stays.
      return previous ? patchTask(list, taskId, { status: previous.status, rank: previous.rank }) : [...list];
    }
  }
}

/** What the person reads when someone else changed the task first. */
export function conflictMessage(current: Task): { title: string; description: string } {
  const by = current.updatedBy;
  const who = by ? (by.agent ? `${by.agent.name} for ${firstName(by.name)}` : firstName(by.name)) : "Someone";
  return {
    title: `${who} changed ${current.id ?? "this task"} first`,
    description: "It didn't move. The card now shows the latest version.",
  };
}

/**
 * The version to base a change on: the newer of what the file tree last saw and what the API
 * last answered (the feed can lag right after a save). Undefined when neither is known, which
 * applies the change to the latest version.
 */
export function baseVersionOf(treeVersion: number | null | undefined, knownVersion: number | undefined): number | undefined {
  const versions = [treeVersion, knownVersion].filter((value): value is number => typeof value === "number" && value > 0);
  return versions.length > 0 ? Math.max(...versions) : undefined;
}
