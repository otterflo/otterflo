import { useMemo } from "react";
import { sortTasks } from "./board";
import { isOpenTask } from "./counts";
import { useWorkspaceTasks } from "./queries";
import { isSubagentTask, isWorking, waitsForReader, type TaskReader } from "./task-display";
import type { TaskSummary } from "./types";
import { useTaskReader } from "./use-task-reader";

/*
 * My tasks: what waits for the person, the agents they started that are still at it or whose work
 * nobody has looked at yet, and the open tasks they have themselves. A task is in one of the three,
 * the first that fits. The side panel counts the same lists.
 */

export interface MyTasks {
  /** An agent asks them something, or finished work is theirs to look at. */
  waiting: TaskSummary[];
  /** Agents they started, the ones at work last. */
  agents: TaskSummary[];
  /** Open tasks assigned to them. */
  assigned: TaskSummary[];
}

/**
 * The person's own out of every task they can see. The parts a lead gave to its subagents are left out:
 * the lead's own task stands for them, until one of them asks the person something.
 */
export function myTasks(tasks: readonly TaskSummary[], reader: TaskReader): MyTasks {
  const mine: MyTasks = { waiting: [], agents: [], assigned: [] };
  for (const task of sortTasks(tasks)) {
    if (!isOpenTask(task)) continue;
    if (waitsForReader(task, reader)) mine.waiting.push(task);
    else if (isSubagentTask(task)) continue;
    else if (startedBy(task, reader.me)) mine.agents.push(task);
    else if (task.assignee?.type === "user" && task.assignee.id === reader.me) mine.assigned.push(task);
  }
  mine.agents.sort((a, b) => Number(isWorking(a)) - Number(isWorking(b)));
  return mine;
}

/** Whether an agent they started is on it, or did it and somebody has to look. A task that only says so, in a copy, had no agent. */
const startedBy = (task: TaskSummary, me: string) =>
  task.startedBy?.id === me && (task.status === "in_progress" || task.status === "in_review") && Boolean(task.running || task.lastRun || task.assignee?.type === "agent");

export const myTasksCount = ({ waiting, agents, assigned }: MyTasks): number => waiting.length + agents.length + assigned.length;

export function useMyTasks(workspaceId: string) {
  const tasks = useWorkspaceTasks(workspaceId);
  const reader = useTaskReader(workspaceId);
  const groups = useMemo(() => (tasks.data ? myTasks(tasks.data, reader) : null), [tasks.data, reader]);
  return { groups, reader, loading: tasks.isPending, error: tasks.data ? null : tasks.error, retry: () => void tasks.refetch() };
}
