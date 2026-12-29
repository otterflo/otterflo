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

/** Groups the list folds until opened: what nobody has to do now. */
export const FOLDED_STATUSES: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["backlog", "done", "canceled"]);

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

/**
 * Whether a task file has a column: an ID and a status, read now or kept from its last good
 * version. A broken task with both stays in its column with a "Needs fixing" chip (W72a).
 */
export function hasColumn(task: Pick<TaskSummary, "id" | "status">): task is Pick<TaskSummary, "id" | "status"> & { id: string; status: TaskStatus } {
  return Boolean(task.id && task.status);
}

/** The file doesn't read cleanly now: the board and list mark it "Needs fixing". */
export function needsFixing(task: Pick<TaskSummary, "error">): boolean {
  return Boolean(task.error);
}

/**
 * Tasks by status, each column in board order, or in the order they come in where the page has one of its
 * own (`as given`: by due date). Files with no ID or no status go in the "Needs fixing" group instead
 * (`unplacedTasks`): a task never disappears from the board.
 */
export function groupByStatus<T extends TaskSummary>(tasks: readonly T[], order: "board" | "as given" = "board"): Map<TaskStatus, T[]> {
  const groups = new Map<TaskStatus, T[]>(TASK_STATUSES.map((status) => [status, []]));
  for (const task of order === "board" ? sortTasks(tasks) : tasks) {
    if (task.status && task.id) groups.get(task.status)?.push(task);
  }
  return groups;
}

/** The "Needs fixing" group (W72a, W72b): files in a tasks folder that never read as a task, newest first. */
export function unplacedTasks<T extends TaskSummary>(tasks: readonly T[]): T[] {
  return tasks
    .filter((task) => !hasColumn(task))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A stable key for a task row: its file, or its ID on a server that doesn't send `nodeId`. */
export function taskKey(task: Pick<TaskSummary, "id" | "path" | "nodeId">): string {
  return task.nodeId ?? task.id ?? task.path;
}

/** Whether two rows are the same task file: by node when both have one, else by ID. */
export function sameTask(a: Pick<TaskSummary, "id" | "nodeId">, b: Pick<TaskSummary, "id" | "nodeId">): boolean {
  if (a.nodeId && b.nodeId) return a.nodeId === b.nodeId;
  return a.id !== null && a.id === b.id;
}

/** What a drop changes: the status when the card changed column, and the rank where a column has places. */
export interface DropPlan {
  status?: TaskStatus;
  /** Left out where a column is in another order than its own, such as by due date: the server then puts the task last in its column. */
  rank?: string;
}

/** A rank between the neighbors at `index`, skipping ranks that are missing, invalid or tied. */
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

/**
 * A drop into a column whose cards stand in an order of their own, by due date: it changes the
 * status and nothing else, since a place in there means nothing. Null when the card is in it already.
 */
export function planStatus(dragged: Pick<TaskSummary, "status">, status: TaskStatus): DropPlan | null {
  return dragged.status === status ? null : { status };
}

/** What a list shows of a task: everything but what only the task's own answer holds. */
export function toSummary(task: TaskSummary | Task): TaskSummary {
  const { description: _description, version: _version, updatedBy: _updatedBy, ...summary } = task as Task;
  return {
    ...summary,
    nodeId: task.nodeId ?? null,
    recovered: task.recovered ?? false,
    lastGoodVersion: task.lastGoodVersion ?? null,
    unreadFields: task.unreadFields ?? [],
    lastRun: task.lastRun ?? null,
    createdAt: task.createdAt ?? null,
    createdBy: task.createdBy ?? null,
  };
}

/** The list with one task changed in place, in board order again. Copies of its ID (listed with an error) stay as they are. */
export function patchTask(tasks: readonly TaskSummary[], taskId: string, patch: Partial<TaskSummary>): TaskSummary[] {
  const owners = tasks.filter((task) => task.id === taskId);
  const target = owners.length > 1 ? (owners.find((task) => !task.error) ?? owners[0]) : owners[0];
  return sortTasks(tasks.map((task) => (task === target ? { ...task, ...patch } : task)));
}

/**
 * The list with a newer copy of a task (a server answer) laid over the one it had, in board order
 * again. What the answer doesn't say stays as the list had it, so a card never loses its picture, its
 * agent or its tag for a moment after a save.
 */
export function replaceTask(tasks: readonly TaskSummary[], next: TaskSummary | Task): TaskSummary[] {
  const summary = toSummary(next);
  const said = Object.fromEntries(Object.entries(summary).filter(([field]) => next[field as keyof TaskSummary] !== undefined));
  const nodeOf = (task: TaskSummary) => task.nodeId ?? null;
  const matches = (task: TaskSummary) =>
    summary.nodeId && nodeOf(task) ? nodeOf(task) === summary.nodeId : task.id === summary.id && (!task.error || tasks.filter((item) => item.id === summary.id).length === 1);
  return sortTasks(tasks.map((task) => (matches(task) ? { ...task, ...said } : task)));
}

/** Whether a task's due date has passed (and it is still open). `today` is YYYY-MM-DD. */
export function isOverdue(task: Pick<TaskSummary, "due" | "status">, today: string): boolean {
  if (!task.due || !task.status) return false;
  if (task.status === "done" || task.status === "canceled") return false;
  return task.due < today;
}
