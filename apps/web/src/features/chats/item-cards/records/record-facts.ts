import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import type { Firing, Routine } from "@/features/routines/types";
import type { Project, TaskSummary } from "@/features/tasks/types";
import { formatDay } from "@/features/tasks/format";
import { rowsLabel } from "@/features/sources/table-query";
import type { DatabasePluginStatus, AccountStatus } from "@/features/plugins/types";

/*
 * The one fact at the right of each kind's record row (Paper "Chat · Record cards library", 01): a
 * task's due date or what its run is doing, a project's progress, when a file was edited, when a
 * routine runs next. Plain functions over what each kind's own screens read, so the tests need no DOM.
 */

export interface Trailing {
  text: string;
  /** Something went wrong: the destructive color. */
  tone?: "destructive";
}

/** "just now", "4 min ago", "2h ago", "yesterday", then "Nov 28": short enough for the row's right. */
export function shortAgo(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const then = new Date(iso);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (Number.isNaN(seconds)) return null;
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (then >= yesterday) return "yesterday";
  return formatDay(then.toISOString(), now);
}

/** "Edited 2h ago", "Built yesterday". */
export function changedLabel(verb: "Edited" | "Built" | "Updated", iso: string | null | undefined, now: Date = new Date()): string | null {
  const ago = shortAgo(iso, now);
  return ago ? `${verb} ${ago}` : null;
}

type TaskFacts = Pick<TaskSummary, "status" | "due" | "running" | "lastRun" | "updatedAt">;

/** A task whose newest run failed, and which still waits on work. */
export const runFailed = (task: Pick<TaskSummary, "status" | "running" | "lastRun">) =>
  !task.running && task.lastRun?.status === "failed" && task.status !== "done" && task.status !== "canceled";

/** A task: Working while an agent runs on it, Run failed, Done with its day, Canceled, else its due date or its status. */
export function taskTrailing(task: TaskFacts, now: Date = new Date()): Trailing | null {
  if (task.running) return { text: "Working" };
  if (runFailed(task)) return { text: "Run failed", tone: "destructive" };
  if (task.status === "done") {
    const day = formatDay(task.updatedAt, now);
    return { text: day ? `Done ${day}` : "Done" };
  }
  if (task.status === "canceled") return { text: "Canceled" };
  const due = formatDay(task.due, now);
  if (due) return { text: due };
  return task.status ? { text: taskStatusLabels[task.status] } : null;
}

/** A range of tasks: Run failed when one's did, Done when all are, else how many. */
export function rangeTrailing(tasks: readonly TaskFacts[], total: number): Trailing {
  if (tasks.some(runFailed)) return { text: "Run failed", tone: "destructive" };
  if (tasks.length === total && tasks.every((task) => task.status === "done" || task.status === "canceled")) return { text: "Done" };
  return { text: `${total} ${total === 1 ? "task" : "tasks"}` };
}

/** The status a range's row shows: the first task's that still waits on work, else the first's. */
export function rangeStatus(tasks: ReadonlyArray<{ status: TaskStatus | null }>): TaskStatus | null {
  const open = tasks.find((task) => task.status && task.status !== "done" && task.status !== "canceled");
  return open?.status ?? tasks[0]?.status ?? null;
}

/** "3/8 tasks", or "No tasks". */
export function projectTrailing(project: Pick<Project, "progress">): Trailing {
  const { done, total } = project.progress;
  return { text: total ? `${done}/${total} ${total === 1 ? "task" : "tasks"}` : "No tasks" };
}

/** How a project's tasks split, for its bar: done, in review, in progress, the rest to do (canceled ones left out). */
export interface ProjectSplit {
  done: number;
  review: number;
  progress: number;
  todo: number;
}

export function projectSplit(tasks: ReadonlyArray<{ status: TaskStatus | null }>): ProjectSplit {
  const split: ProjectSplit = { done: 0, review: 0, progress: 0, todo: 0 };
  for (const task of tasks) {
    if (task.status === "canceled") continue;
    if (task.status === "done") split.done += 1;
    else if (task.status === "in_review") split.review += 1;
    else if (task.status === "in_progress") split.progress += 1;
    else split.todo += 1;
  }
  return split;
}

/** "12 items", "1 item", "Empty". */
export function itemsLabel(count: number): string {
  return count === 0 ? "Empty" : `${count} ${count === 1 ? "item" : "items"}`;
}

/** A path without its leading slash, as a row's muted suffix: `Marketing/campaigns`. */
export const pathLabel = (path: string | null | undefined) => (path ? path.replace(/^\/+/, "") || null : null);

/** The folder a node is in, from its path: `/Marketing/campaigns/Launch plan.md` → `Marketing/campaigns`. */
export function parentLabel(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.split("/").filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join("/") : null;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A routine: Paused, else when it runs next ("Next Mon" within a week, "Next Dec 15" after), else nothing. */
export function routineTrailing(routine: Pick<Routine, "state" | "nextRunAt">, now: Date = new Date()): Trailing | null {
  if (routine.state === "paused") return { text: "Paused" };
  if (!routine.nextRunAt) return null;
  const next = new Date(routine.nextRunAt);
  if (Number.isNaN(next.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.floor((new Date(next.getFullYear(), next.getMonth(), next.getDate()).getTime() - today.getTime()) / 86_400_000);
  if (days <= 0) return { text: "Next today" };
  if (days === 1) return { text: "Tomorrow" };
  if (days < 7) return { text: `Next ${WEEKDAYS[next.getDay()]}` };
  return { text: `Next ${formatDay(next.toISOString(), now) ?? ""}`.trim() };
}

/** A status dot's color: fine, worth a look, or wrong. */
export type DotTone = "success" | "warning" | "destructive" | "muted";

/** A database: its check's answer, and its dot. */
export function databaseStatus(status: DatabasePluginStatus): { trailing: Trailing; dot: DotTone } {
  switch (status) {
    case "ready":
      return { trailing: { text: "Connected" }, dot: "success" };
    case "warning":
      return { trailing: { text: "Connected" }, dot: "warning" };
    case "untested":
      return { trailing: { text: "Not checked" }, dot: "muted" };
    case "refused":
      return { trailing: { text: "Refused", tone: "destructive" }, dot: "destructive" };
    case "unreachable":
      return { trailing: { text: "Unreachable", tone: "destructive" }, dot: "destructive" };
  }
}

/** An app account: connected, to reconnect, or gone; and its dot. */
export function accountStatus(status: AccountStatus | string): { trailing: Trailing; dot: DotTone } {
  if (status === "connected") return { trailing: { text: "Connected" }, dot: "success" };
  if (status === "needs_reconnect") return { trailing: { text: "Reconnect", tone: "destructive" }, dot: "destructive" };
  return { trailing: { text: "Disconnected" }, dot: "muted" };
}

/** A table: its estimated rows, when the schema has them. */
export function tableTrailing(rows: number | undefined): Trailing | null {
  const label = rowsLabel(rows);
  return label ? { text: label } : null;
}

/** "3 people", for a chat shared with others; nothing for one person's own. */
export function peopleLabel(count: number): string | null {
  return count > 1 ? `${count} people` : null;
}

/**
 * A failed run's box: its error's first line as the title and the rest as the detail when it has
 * several, else "The run failed" over the error; when it ended after a dot.
 */
export function failureLines(error: string | null | undefined, endedAt: string | null | undefined, now: Date = new Date()): { title: string; detail: string | null } {
  const lines = (error ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const ago = shortAgo(endedAt, now);
  const title = lines.length > 1 ? lines[0]! : "The run failed";
  const rest = lines.length > 1 ? lines.slice(1).join(" ") : (lines[0] ?? "");
  const detail = [rest.length > 240 ? `${rest.slice(0, 239)}…` : rest, ago].filter(Boolean).join(" · ");
  return { title, detail: detail || null };
}

/** A routine's last runs, oldest first: firings that started a run (or failed to), skipped ones left out. */
export function lastRuns(firings: readonly Pick<Firing, "id" | "status" | "run" | "receivedAt">[], max = 6): Array<{ id: string; ok: boolean; at: string }> {
  return firings
    .filter((firing) => firing.status === "started" || firing.status === "failed_to_start")
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .slice(0, max)
    .reverse()
    .map((firing) => ({ id: firing.id, at: firing.receivedAt, ok: firing.status !== "failed_to_start" && firing.run?.status !== "failed" }));
}

/** "Last 6 runs · 1 failed Nov 24 · next Dec 15", the parts there are. */
export function runsLine(runs: ReadonlyArray<{ ok: boolean; at: string }>, nextRunAt: string | null | undefined, now: Date = new Date()): string {
  const failed = runs.filter((run) => !run.ok);
  const latestFailure = failed.length ? formatDay(failed[failed.length - 1]!.at, now) : null;
  const next = formatDay(nextRunAt, now);
  return [
    runs.length ? `Last ${runs.length} ${runs.length === 1 ? "run" : "runs"}` : "No runs yet",
    failed.length ? `${failed.length} failed${latestFailure ? `, last ${latestFailure}` : ""}` : null,
    next ? `next ${next}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
