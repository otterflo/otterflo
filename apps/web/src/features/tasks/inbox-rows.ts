import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, runPlace, type InboxCrumb, type InboxFace, type InboxLine, type InboxLineContext, type InboxRow, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, inboxApprovalsQuery, inboxResultsQuery, refreshEvery } from "@/features/inbox/use-inbox";
import { tasksQuery } from "./queries";
import type { TaskSummary } from "./types";

/*
 * Tasks in review whose reviewer is the person: they wait for a look before they are done. One leaves
 * the Inbox when it leaves In review, however that happens. While an agent works on it, asks something
 * on it, or a routine's result of it waits, that is what needs the person, and the task isn't said twice.
 */

export interface TaskToCheckRow extends InboxRow {
  task: TaskSummary;
}

export const taskRowKey = (taskId: string): string => `task:${taskId}`;

/** The tasks that wait for this person's look, without the ones something else in the Inbox is about. */
export function tasksToCheck(tasks: readonly TaskSummary[], viewerId: string, spokenFor: ReadonlySet<string>): TaskToCheckRow[] {
  return tasks
    .filter((task) => task.id && task.status === "in_review" && !task.running && !task.error && task.reviewer?.id === viewerId && !spokenFor.has(task.id))
    .map((task) => ({ key: taskRowKey(task.id!), at: task.updatedAt, task }));
}

function useTaskRows(options: InboxRowsOptions): InboxRows<TaskToCheckRow> {
  const { me, workspace } = useActiveWorkspace();
  const review = useQuery({ ...tasksQuery(workspace.id, { reviewer: "me", status: "in_review" }), retry: false, refetchInterval: refreshEvery(options, 30_000, 60_000) });
  // Lists the Inbox reads anyway.
  const cards = useQuery(inboxApprovalsQuery(workspace.id, "pending"));
  const results = useQuery(inboxResultsQuery(workspace.id, "open"));
  const needsYou = useMemo(() => {
    const spokenFor = new Set([...(cards.data ?? []).map((card) => card.run?.taskId), ...(results.data ?? []).map((result) => result.taskId)].filter((id) => typeof id === "string"));
    return tasksToCheck(review.data ?? [], me.user.id, spokenFor);
  }, [review.data, cards.data, results.data, me.user.id]);
  return { loaded: areLoaded(review, cards, results), handledLoaded: true, needsYou, handled: NONE, failed: failedToLoad("Tasks to check", review) };
}

const NONE: readonly never[] = [];

/** Who did the work: the agent that ran last, else whose task it is. */
function whoDidIt({ lastRun, assignee }: TaskSummary): { name: string; face: InboxFace } | null {
  if (lastRun?.agent) return { name: agentDisplayName(lastRun.agent), face: { agent: lastRun.agent } };
  if (!assignee) return null;
  return assignee.type === "agent" ? { name: agentDisplayName(assignee), face: { agent: assignee } } : { name: assignee.name, face: { person: { userId: assignee.id, name: assignee.name } } };
}

export function taskLine({ task }: TaskToCheckRow, { teamOf }: InboxLineContext): InboxLine {
  const who = whoDidIt(task);
  return {
    face: who?.face ?? { icon: "tasks" },
    title: `Check ${task.title}`,
    from: who?.name ?? "Tasks",
    note: task.id,
    teamId: teamOf({ taskId: task.id }) ?? task.teamId,
  };
}

const taskCrumbs = ({ task }: TaskToCheckRow): InboxCrumb[] => [{ label: `${task.id} ${task.title}`, icon: "tasks", leads: { item: { kind: "task", id: task.id!, title: task.title } } }, { label: "To check" }];

export const taskInboxRows = defineInboxRows<TaskToCheckRow>({
  id: "tasks",
  useRows: useTaskRows,
  line: taskLine,
  crumbs: taskCrumbs,
  place: ({ task }) => runPlace({ taskId: task.id, title: task.title }),
  sender: (row) => {
    const { agent } = row.task.lastRun ?? {};
    return agent ? { id: agent.id, label: agentDisplayName(agent), face: { agent } } : null;
  },
  about: ({ task }) => ({ kind: "task", id: task.id!, label: task.title }),
  View: lazyView(() => import("./inbox-view").then((module) => module.TaskToCheckView)),
});
