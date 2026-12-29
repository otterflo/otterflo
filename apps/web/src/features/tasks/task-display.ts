import type { TagTone } from "@otterflo/ui/components/tag";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { runFailed } from "@/features/chats/item-cards/records/record-facts";
import { designPathOf } from "@/features/design/review/checks";
import { agentDisplayName } from "@/lib/agents";
import { dueDay } from "@/lib/time";
import { firstName, formatDay, plural } from "./format";
import type { ActivityItem, Approval, Run, TaskSummary } from "./types";

/*
 * What a card, a row and a page say of a task: who it names, the one tag it has, and when it is due.
 * Everything comes from the task list itself and from the person's own open questions, so a board
 * makes one request however many cards it shows, and a task reads the same wherever it stands.
 */

/** Who is looking, and which tasks' agents ask them something now. */
export interface TaskReader {
  /** Their user id. */
  me: string;
  /** Their own open questions by task ID, or null until they are known. */
  asks: ReadonlyMap<string, Pick<Approval, "title">> | null;
}

/** The one tag of a task. `title` says it whole, where the tag has only a first name. */
export interface TaskTag {
  tone: TagTone;
  text: string;
  title?: string;
}

/** The person's open questions by the task whose agent asks, the oldest of each. */
export function asksByTask(approvals: readonly Approval[] | undefined): ReadonlyMap<string, Approval> | null {
  if (!approvals) return null;
  const asks = new Map<string, Approval>();
  for (const approval of approvals) {
    const taskId = approval.run?.taskId;
    if (approval.status === "pending" && taskId && !asks.has(taskId)) asks.set(taskId, approval);
  }
  return asks;
}

/** A person's first name for a small place. Whoever has left is called so in full. */
export const shortName = (name: string) => (/^(a )?former member$/i.test(name.trim()) ? name.trim() : firstName(name));

/** What a card calls whoever has the task: a person by their first name, an agent by its whole one. */
export const nameOnCard = (who: TaskAssignee): string => (who.type === "agent" ? who.name : shortName(who.name));

/** The assignee, with agents named as the picker names them. */
export function assigneeOf(task: Pick<TaskSummary, "assignee">): TaskAssignee | null {
  const assignee = task.assignee;
  if (!assignee) return null;
  return assignee.type === "agent" ? { ...assignee, name: agentDisplayName(assignee) } : assignee;
}

type Worked = Pick<TaskSummary, "status" | "assignee" | "running" | "lastRun" | "startedBy">;

/**
 * Who a task's card names: the agent at work on it, else whoever has it. Work an agent finished goes
 * back to the person it worked for, so in review and in done the card goes on naming the agent for as
 * long as that person has it. Once someone else took it over, it names them.
 */
export function workerOf(task: Worked): TaskAssignee | null {
  if (task.running) {
    const agent = task.lastRun?.agent ?? (task.assignee?.type === "agent" ? task.assignee : null);
    return { type: "agent", id: agent?.id ?? "", name: agent ? agentDisplayName(agent) : task.running.agentName };
  }
  const agent = task.status === "in_review" || task.status === "done" ? finishedAgent(task) : null;
  const same = task.assignee?.type === "user" && task.assignee.id === task.startedBy?.id;
  return agent && same ? { type: "agent", id: agent.id, name: agentDisplayName(agent) } : assigneeOf(task);
}

const finishedAgent = (task: Pick<TaskSummary, "running" | "lastRun">) => (!task.running && task.lastRun?.status === "finished" ? (task.lastRun.agent ?? null) : null);

/** Who looks at the work before it is done, or null. Never the assignee. */
export function reviewerOf(task: Pick<TaskSummary, "reviewer">): TaskAssignee | null {
  return task.reviewer?.type === "user" ? task.reviewer : null;
}

/** Whether another agent started this task's agent: it is one part of a larger piece of work. */
export const isSubagentTask = (task: Pick<TaskSummary, "parent" | "helperOf">): boolean => Boolean(task.parent || task.helperOf);

/** Whether an agent is at work on it now, not waiting for anyone. */
export const isWorking = (task: Pick<TaskSummary, "running" | "lastRun">): boolean => Boolean(task.running) && !runWaiting(task);

/** Whether an agent can be started on it from its page: its file reads as a task, it isn't finished or with a person to look at, and nobody works on it. */
export const canStart = (task: Pick<TaskSummary, "status" | "running" | "error">): boolean =>
  !task.error && !task.running && task.status !== "in_review" && task.status !== "done" && task.status !== "canceled";

/**
 * What gives a task back when its agent failed or was stopped and left it in progress in its own name:
 * to do, with the person it worked for. Null when there is nothing to give back.
 */
export function backToTodo(task: Pick<TaskSummary, "status" | "running" | "lastRun" | "assignee" | "startedBy">): { status: "todo"; assignee: string } | null {
  const ended = task.lastRun?.status === "failed" || task.lastRun?.status === "stopped";
  if (task.running || !ended || task.status !== "in_progress" || task.assignee?.type !== "agent") return null;
  return { status: "todo", assignee: task.startedBy ? `user:${task.startedBy.id}` : "me" };
}

/** Whether the agent on the task waits for a person's answer. */
export function runWaiting(task: Pick<TaskSummary, "running" | "lastRun">): boolean {
  return Boolean(task.running) && task.lastRun?.status === "waiting_approval";
}

/** Whether the task is with a person to look at: in review, and no agent works on it. */
export function inReview(task: Pick<TaskSummary, "status" | "running">): boolean {
  return task.status === "in_review" && !task.running;
}

/**
 * Whether a finished piece of work waits for this person to look at it: they are its reviewer, or it
 * has none and an agent did it for them. The parts a lead gave to its subagents never do: the lead's
 * own task stands for all of them.
 */
export function awaitsReviewOf(task: TaskSummary, me: string): boolean {
  if (!inReview(task) || isSubagentTask(task)) return false;
  const reviewer = reviewerOf(task);
  if (reviewer) return reviewer.id === me;
  return task.assignee?.type === "user" && task.assignee.id === me && task.lastRun?.status === "finished";
}

/**
 * Whether this person says yes to the design a task asks for: its reviewer, or with no reviewer whoever
 * looks at the task. Before it is in review somebody still works on it.
 */
export function approvesDesign(task: TaskSummary, me: string): boolean {
  if (!inReview(task) || !designPathOf(task)) return false;
  const reviewer = reviewerOf(task);
  return !reviewer || reviewer.id === me;
}

/** Whether this person is what the task waits for. In doubt it isn't: a wrong "Waiting for you" costs more than a missing one. */
export function waitsForReader(task: TaskSummary, { me, asks }: TaskReader): boolean {
  if (task.id && asks?.has(task.id)) return true;
  // Before their questions are known, the list says it by itself.
  if (!asks && runWaiting(task) && task.startedBy?.id === me) return true;
  return awaitsReviewOf(task, me);
}

/** The one tag a card and a row have: the first that fits, or none. */
export function tagOf(task: TaskSummary, reader: TaskReader): TaskTag | null {
  if (waitsForReader(task, reader)) {
    const asked = task.id ? reader.asks?.get(task.id)?.title : undefined;
    return { tone: "amber", text: "Waiting for you", ...(asked ? { title: asked } : {}) };
  }
  if (runFailed(task)) return { tone: "red", text: "Run failed" };
  if (runWaiting(task)) {
    // Their own agent, but none of their questions is open: they just answered, and the list is a moment behind.
    if (task.startedBy?.id === reader.me) return null;
    const who = task.running!.startedFor;
    return { tone: "gray", text: `Waiting for ${shortName(who)}`, title: `Waiting for ${who}` };
  }
  const reviewer = inReview(task) ? reviewerOf(task) : null;
  return reviewer ? { tone: "gray", text: `${shortName(reviewer.name)} reviews`, title: `${reviewer.name} reviews` } : null;
}

/** When it is due, and how to draw that. What is finished is never late. Null without a date. */
export function dueOf(task: Pick<TaskSummary, "due" | "status">, now: Date): ReturnType<typeof dueDay> | null {
  if (!task.due) return null;
  if (task.status === "done" || task.status === "canceled") return { text: formatDay(task.due, now) ?? "", tone: "plain" };
  const due = dueDay(task.due, now);
  return due.text ? due : null;
}

/** "3 files": what the newest run changed, on a task waiting for review after it finished. */
export function changedFilesLabel(task: Pick<TaskSummary, "status" | "running" | "lastRun">): string | undefined {
  const run = task.lastRun;
  if (!inReview(task) || run?.status !== "finished" || run.changedFiles <= 0) return undefined;
  return plural(run.changedFiles, "file", "files");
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
