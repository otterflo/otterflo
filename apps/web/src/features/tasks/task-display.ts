import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { agentDisplayName } from "@/lib/agents";
import { elapsed, firstName, plural } from "./format";
import type { ActivityItem, Run, TaskSummary } from "./types";

/*
 * How a task reads on cards and rows: its assignee, the strip of a running agent (the halftone
 * sea; amber words while it waits for a person) and the indigo strip of a task waiting for
 * review. Everything comes from the task list itself (`running`, `lastRun`), so a board makes one
 * request however many cards it shows.
 */

/** The assignee, with agents named as the picker names them. */
export function assigneeOf(task: Pick<TaskSummary, "assignee">): TaskAssignee | null {
  const assignee = task.assignee;
  if (!assignee) return null;
  return assignee.type === "agent" ? { ...assignee, name: agentDisplayName(assignee) } : assignee;
}

/** "Claude Code for Alex", with how long it has run, and whether it waits for a person. Null when no agent is on the task. */
export function runningOf(
  task: Pick<TaskSummary, "running"> & Partial<Pick<TaskSummary, "lastRun">>,
  now: Date,
): { agentName: string; startedFor: string; elapsed: string; waiting?: boolean } | null {
  const running = task.running;
  if (!running) return null;
  const waiting = runWaiting({ running, lastRun: task.lastRun ?? null });
  return { agentName: running.agentName, startedFor: firstName(running.startedFor), elapsed: elapsed(running.startedAt, now), ...(waiting ? { waiting } : {}) };
}

/** Who reviews a task in review: the person it went back to, by first name. */
export function reviewerOf(task: Pick<TaskSummary, "assignee">): string | null {
  return task.assignee?.type === "user" ? firstName(task.assignee.name) : null;
}

/** Whether the task waits for a person to review an agent's work. */
export function inReview(task: Pick<TaskSummary, "status" | "running">): boolean {
  return task.status === "in_review" && !task.running;
}

/** The task's newest run, from its activity (oldest first). */
export function latestRun(items: readonly ActivityItem[] | undefined): Run | null {
  if (!items) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const run = items[i]?.run;
    if (items[i]?.type === "run" && run) return run;
  }
  return null;
}

/** "3 files": what the newest run changed, on a task waiting for review after it finished. */
export function changedFilesLabel(task: Pick<TaskSummary, "status" | "running" | "lastRun">): string | undefined {
  const run = task.lastRun;
  if (!inReview(task) || run?.status !== "finished" || run.changedFiles <= 0) return undefined;
  return plural(run.changedFiles, "file", "files");
}

/** The agent on the task waits for a person to answer an approval: it keeps its sea, in amber words. */
export function runWaiting(task: Pick<TaskSummary, "running" | "lastRun">): boolean {
  return Boolean(task.running) && task.lastRun?.status === "waiting_approval";
}
