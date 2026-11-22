import { useQuery } from "@tanstack/react-query";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { agentName } from "./agent-catalog";
import { elapsed, firstName, plural } from "./format";
import { activityQuery } from "./queries";
import type { ActivityItem, Run, TaskSummary } from "./types";

/*
 * How a task reads on cards and rows: its assignee, the orange strip of a running agent and the
 * indigo strip of a task waiting for review.
 */

/** The assignee, with agents named as the picker names them. */
export function assigneeOf(task: Pick<TaskSummary, "assignee">): TaskAssignee | null {
  const assignee = task.assignee;
  if (!assignee) return null;
  return assignee.type === "agent" ? { ...assignee, name: agentName(assignee.id, assignee.name) } : assignee;
}

/** "Claude Code for Priya", with how long it has run. Null when no agent is on the task. */
export function runningOf(task: Pick<TaskSummary, "running">, now: Date): { agentName: string; startedFor: string; elapsed: string } | null {
  const running = task.running;
  if (!running) return null;
  return { agentName: running.agentName, startedFor: firstName(running.startedFor), elapsed: elapsed(running.startedAt, now) };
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

/** "3 files", from the newest run of a task in review. Loads the activity only when asked. */
export function useChangedFilesLabel(workspaceId: string, task: Pick<TaskSummary, "id" | "status" | "running">): string | undefined {
  const enabled = Boolean(task.id) && inReview(task);
  const { data } = useQuery({
    ...activityQuery(workspaceId, task.id ?? ""),
    enabled,
    staleTime: 60_000,
    select: latestRun,
  });
  if (!enabled || !data || data.status !== "finished") return undefined;
  return data.changedFiles.length > 0 ? plural(data.changedFiles.length, "file", "files") : undefined;
}
