import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { groupByStatus } from "@/features/tasks/board";
import { countText, isOpenTask, leftOut } from "@/features/tasks/counts";
import { inDueOrder, isDueThisWeek } from "@/features/tasks/due-week";
import type { TaskReader } from "@/features/tasks/task-display";
import type { TaskSummary } from "@/features/tasks/types";
import { at, type Target } from "@/lib/links";

export interface TasksInShort {
  /** "11 due this week", or "14 open" while nothing is due. Null when nothing is open. */
  line: string | null;
  /** The page of tasks with the same ones and the same number. */
  target: Target;
  /** What the line counts, by status, in the order that page has them. An empty one has no number. */
  columns: Array<{ status: TaskStatus; tasks: readonly TaskSummary[]; count: string | null }>;
}

/** The columns every board has. */
const ALWAYS: readonly TaskStatus[] = ["todo", "in_progress", "in_review"];

function columnsOf(groups: ReadonlyMap<TaskStatus, readonly TaskSummary[]>, more: boolean): TasksInShort["columns"] {
  const column = (status: TaskStatus) => {
    const tasks = groups.get(status) ?? [];
    return { status, tasks, count: tasks.length > 0 ? countText(tasks.length, more) : null };
  };
  // What is counted and still in the backlog has its column too, or the numbers wouldn't add up.
  return [...(groups.get("backlog")?.length ? [column("backlog")] : []), ...ALWAYS.map(column)];
}

/** Tasks on the page Apps: what is due this week, and in a week with nothing due all that is open. */
export function tasksInShort(tasks: readonly TaskSummary[], reader: TaskReader, now: Date): TasksInShort {
  const more = leftOut(tasks).open;
  const due = tasks.filter((task) => isDueThisWeek(task, now));
  if (due.length > 0) {
    return { line: `${countText(due.length, more)} due this week`, target: at.dueTasks(), columns: columnsOf(groupByStatus(inDueOrder(due, reader), "as given"), more) };
  }
  const open = tasks.filter(isOpenTask);
  if (open.length > 0) return { line: `${countText(open.length, more)} open`, target: at.allTasks(), columns: columnsOf(groupByStatus(open), more) };
  return { line: null, target: at.tasks(), columns: [] };
}
