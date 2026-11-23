import { TASK_STATUSES, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { compareRanks, isRank, rankBetween } from "./rank";
import type { Task, TaskSummary } from "./types";

/*
 * Board and list ordering, and where a dragged card goes (W13, W14). Plain functions, so the
 * drag and drop math is tested on its own (board.test.ts).
 */

/** Board columns, in order (W13). Canceled tasks stay off the board. */
export const BOARD_STATUSES: readonly TaskStatus[] = ["backlog", "todo", "in_progress", "in_review", "done"];

/** List groups in order of attention (W14): what waits for a person first, finished work last. */
export const LIST_STATUSES: readonly TaskStatus[] = ["in_review", "in_progress", "todo", "backlog", "done", "canceled"];

/** Groups the list folds until opened. */
export const FOLDED_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["done", "canceled"]);

/** Statuses of work that is still open. */
export const OPEN_STATUSES: readonly TaskStatus[] = ["backlog", "todo", "in_progress", "in_review"];

const STATUS_INDEX = new Map<TaskStatus, number>(TASK_STATUSES.map((status, index) => [status, index]));

/** The number in a task ID: `MKT-12` → 12. Tasks without one sort last. */
export function taskNumber(id: string | null | undefined): number {
  const match = id ? /-(\d+)$/.exec(id) : null;
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** The API's order: status column, then rank by character codes, then task number, then path. */
export function compareTasks(a: TaskSummary, b: TaskSummary): number {
  const statusA = a.status ? (STATUS_INDEX.get(a.status) ?? TASK_STATUSES.length) : TASK_STATUSES.length;
  const statusB = b.status ? (STATUS_INDEX.get(b.status) ?? TASK_STATUSES.length) : TASK_STATUSES.length;
  return (
    statusA - statusB ||
    compareRanks(a.rank, b.rank) ||
    taskNumber(a.id) - taskNumber(b.id) ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

export function sortTasks<T extends TaskSummary>(tasks: readonly T[]): T[] {
  return [...tasks].sort(compareTasks);
}

/** Tasks by status, each column in board order. Files that aren't valid tasks are left out. */
export function groupByStatus<T extends TaskSummary>(tasks: readonly T[]): Map<TaskStatus, T[]> {
  const groups = new Map<TaskStatus, T[]>(TASK_STATUSES.map((status) => [status, []]));
  for (const task of sortTasks(tasks)) {
    if (task.status && task.id) groups.get(task.status)?.push(task);
  }
  return groups;
}

/** What a drop changes: the rank, and the status when the card changed column. */
export interface DropPlan {
  status?: TaskStatus;
  rank: string;
}

/** A rank between the neighbours at `index`, skipping ranks that are missing, invalid or tied. */
function rankAt(others: readonly TaskSummary[], index: number): string {
  let before: string | null = null;
  for (let i = index - 1; i >= 0; i--) {
    const rank = others[i]?.rank;
    if (isRank(rank)) {
      before = rank;
      break;
    }
  }
  // The first rank after the gap that sorts after `before`. Missing ranks sort last, so a card
  // dropped among them goes right after the last ranked one.
  let after: string | null = null;
  for (let i = index; i < others.length; i++) {
    const rank = others[i]?.rank;
    if (isRank(rank) && (before === null || rank > before)) {
      after = rank;
      break;
    }
  }
  try {
    return rankBetween(before, after);
  } catch {
    return rankBetween(before, null);
  }
}

/**
 * Where a card dropped into `column` goes. `column` is the target column's tasks in board order
 * (it may include the dragged card); `index` is the drop position among the column's other
 * cards. Null when the card lands where it was.
 */
export function planDrop(
  column: readonly TaskSummary[],
  dragged: TaskSummary,
  status: TaskStatus,
  index: number,
): DropPlan | null {
  const others = column.filter((task) => task.id !== dragged.id);
  const at = Math.max(0, Math.min(index, others.length));
  const sameColumn = dragged.status === status;
  if (sameColumn) {
    const position = column.findIndex((task) => task.id === dragged.id);
    if (position === at) return null;
  }
  const rank = rankAt(others, at);
  return sameColumn ? { rank } : { status, rank };
}

/** The list fields of a task. */
export function toSummary(task: TaskSummary): TaskSummary {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    assignee: task.assignee,
    labels: task.labels,
    due: task.due,
    rank: task.rank,
    teamId: task.teamId,
    projectId: task.projectId,
    path: task.path,
    updatedAt: task.updatedAt,
    error: task.error,
    running: task.running,
    lastRun: task.lastRun ?? null,
  };
}

/** The list with one task changed in place, in board order again. */
export function patchTask(tasks: readonly TaskSummary[], taskId: string, patch: Partial<TaskSummary>): TaskSummary[] {
  return sortTasks(tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task)));
}

/**
 * The list with a task replaced by a newer copy (a server answer), in board order again. An
 * answer without `lastRun` (an older server) keeps the one the list had.
 */
export function replaceTask(tasks: readonly TaskSummary[], next: TaskSummary | Task): TaskSummary[] {
  const summary = toSummary(next);
  const carriesRun = (next as Partial<TaskSummary>).lastRun !== undefined;
  return sortTasks(tasks.map((task) => (task.id === summary.id ? (carriesRun ? summary : { ...summary, lastRun: task.lastRun ?? null }) : task)));
}

/** Whether a task's due date has passed (and it is still open). `today` is YYYY-MM-DD. */
export function isOverdue(task: Pick<TaskSummary, "due" | "status">, today: string): boolean {
  if (!task.due || !task.status) return false;
  if (task.status === "done" || task.status === "canceled") return false;
  return task.due < today;
}
