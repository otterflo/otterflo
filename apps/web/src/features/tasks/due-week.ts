import { compareTasks } from "./board";
import { isOpenTask } from "./counts";
import { todayIso } from "./format";
import { waitsForReader, type TaskReader } from "./task-display";
import type { TaskSummary } from "./types";

/*
 * What is due this week: up to Sunday, by the calendar of whoever is looking. What is late is in it
 * too, or it would be forgotten. All of it is worked out here, from the list of tasks the app has
 * anyway, so the number in the side panel and the page can't differ. A date is a day, never a moment:
 * "2026-12-27" is compared as it is written, so no time zone can move it.
 */

/** The day `days` after the one `now` is in. Counted in days, not hours: a day can have 23 or 25. */
const dayFrom = (now: Date, days: number) => todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** The Sunday that ends the week. On a Sunday that is today. */
export const weekEnd = (now: Date): string => dayFrom(now, (7 - now.getDay()) % 7);

/** The Monday the week began on. */
export const weekStart = (now: Date): string => dayFrom(now, -((now.getDay() + 6) % 7));

type Due = Pick<TaskSummary, "id" | "due" | "status">;

/** Open, and due by Sunday or late already. */
export const isDueThisWeek = (task: Due, now: Date): boolean => Boolean(task.due && isOpenTask(task) && task.due.slice(0, 10) <= weekEnd(now));

/** Done, with a date in this week: what the week's Done row counts. */
export function isDoneThisWeek(task: Due, now: Date): boolean {
  const due = task.due?.slice(0, 10);
  return Boolean(task.id && due && task.status === "done" && due >= weekStart(now) && due <= weekEnd(now));
}

/** In the order to do them: by day, then what waits for the person reading, then as their own board has them. */
export function inDueOrder<T extends TaskSummary>(tasks: readonly T[], reader: TaskReader): T[] {
  const waits = new Map(tasks.map((task) => [task, waitsForReader(task, reader)]));
  return [...tasks].sort((a, b) => {
    const [one, other] = [a.due?.slice(0, 10) ?? "9999", b.due?.slice(0, 10) ?? "9999"];
    if (one !== other) return one < other ? -1 : 1;
    return Number(waits.get(b)) - Number(waits.get(a)) || compareTasks(a, b);
  });
}
