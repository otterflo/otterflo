import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import type { Task, TaskSummary, UpdateTaskInput } from "./types";

/*
 * What someone picks on a task's page counts at once, however fast they are. One change is on its way at
 * a time, and all that is picked meanwhile goes together in the next one, so nothing they press is lost
 * and nothing they see goes back and forth.
 */

interface Batch {
  input: UpdateTaskInput;
  told: Array<(saved: boolean) => void>;
}

export interface JoinedSaves {
  /** Resolves once this change was saved, or wasn't. */
  save: (input: UpdateTaskInput) => Promise<boolean>;
  /** What was picked and isn't saved yet, or null. */
  waiting: () => UpdateTaskInput | null;
}

/**
 * `send` saves one change and says whether it was saved. `onWaiting` hears of every pick, and again when
 * an answer is in and shown.
 */
export function joinSaves(send: (input: UpdateTaskInput) => Promise<boolean>, onWaiting: (waiting: UpdateTaskInput | null) => void): JoinedSaves {
  let onItsWay: Batch | null = null;
  let next: Batch | null = null;
  const waiting = () => (onItsWay || next ? { ...onItsWay?.input, ...next?.input } : null);

  async function go() {
    if (onItsWay) return;
    while (next) {
      const batch: Batch = (onItsWay = next);
      next = null;
      const saved = await send(batch.input).catch(() => false);
      onItsWay = null;
      onWaiting(waiting());
      for (const tell of batch.told) tell(saved);
    }
  }

  return {
    waiting,
    save: (input) =>
      new Promise((resolve) => {
        next = { input: { ...next?.input, ...input }, told: [...(next?.told ?? []), resolve] };
        onWaiting(waiting());
        void go();
      }),
  };
}

/** Whoever a change names (`user:<id>`), as a task names them. */
type WhoIs = (ref: string) => TaskAssignee | null;

/** The task with what was picked and isn't saved yet. A person nobody knows leaves the task as it is until the answer names them. */
export function withWaiting<T extends TaskSummary>(task: T, waiting: UpdateTaskInput | null, whoIs: WhoIs): T {
  if (!waiting) return task;
  const { assignee, reviewer, baseVersion: _, description: __, rank: ___, ...plain } = waiting;
  const who = (ref: string | null | undefined, now: TaskAssignee | null | undefined) => (ref === undefined ? now : ref === null ? null : (whoIs(ref) ?? now));
  return { ...task, ...plain, assignee: who(assignee, task.assignee) ?? null, reviewer: who(reviewer, task.reviewer) };
}

/** The newer of what the list says and what the last change was answered with: a list that was asked for before the change comes after it now and then. */
export function newest<T extends TaskSummary>(row: T, answer: Partial<TaskSummary> | null): T {
  return answer?.updatedAt && answer.updatedAt > row.updatedAt ? { ...row, ...answer } : row;
}

/** A task as its page knows it: the newer of the list's and its own answer, and how its agent is from its own, which is asked for again while one works. */
export const withDetails = (row: TaskSummary, own: Task | undefined): TaskSummary =>
  own ? { ...newest(row, own), running: own.running, lastRun: own.lastRun, startedBy: own.startedBy } : row;

/** All of a task, with what is shown of it now. */
export const wholeTask = (own: Task, shown: TaskSummary): Task => ({
  ...own,
  ...shown,
  nodeId: own.nodeId,
  startedBy: own.startedBy,
  createdAt: own.createdAt,
  createdBy: own.createdBy,
});
