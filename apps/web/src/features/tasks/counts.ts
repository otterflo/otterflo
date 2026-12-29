import { OPEN_STATUSES } from "./board";
import type { TaskStatus, TaskSummary } from "./types";

/*
 * The numbers beside a row and above a page. All of them count the one list of tasks the app has, so a
 * row in the side panel says what the page it opens shows.
 */

/** The API answers with this many tasks at most, what is open first, and doesn't say when it left some out. */
export const MOST_TASKS = 5000;

const OPEN = new Set<TaskStatus>(OPEN_STATUSES);

/** Still to be done. A file without an ID or a status isn't counted: it stands under "Needs fixing". */
export const isOpenTask = (task: Pick<TaskSummary, "id" | "status">): boolean => Boolean(task.id && task.status && OPEN.has(task.status));

/** Whether tasks are missing from the list: some that are done, or even some that are open. */
export function leftOut(tasks: readonly TaskSummary[]): { done: boolean; open: boolean } {
  const full = tasks.length >= MOST_TASKS;
  return { done: full, open: full && !tasks.some((task) => task.status === "done" || task.status === "canceled") };
}

/** "11", "1,204", and "5,000+" when there are more than the list has. */
export const countText = (count: number, more = false): string => `${count.toLocaleString("en-US")}${more ? "+" : ""}`;

/** What a page of tasks is of: everything, a team folder, what a team folder has in no project, or a project. */
export type TaskPlace = { kind: "all" } | { kind: "team"; teamId: string } | { kind: "loose"; teamId: string } | { kind: "project"; projectId: string };

/** The tasks of a place, the finished ones too. */
export function tasksIn(place: TaskPlace, tasks: readonly TaskSummary[]): readonly TaskSummary[] {
  switch (place.kind) {
    case "all":
      return tasks;
    case "team":
      return tasks.filter((task) => task.teamId === place.teamId);
    case "loose":
      return tasks.filter((task) => task.teamId === place.teamId && !task.projectId);
    case "project":
      return tasks.filter((task) => task.projectId === place.projectId);
  }
}
