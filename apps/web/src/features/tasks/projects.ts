import type { Project, ProjectStatus, TaskSummary } from "./types";
import { isOpenTask } from "./counts";

export const projectStatusLabels: Record<ProjectStatus, string> = {
  backlog: "Backlog",
  planned: "Planned",
  in_progress: "In progress",
  paused: "Paused",
  completed: "Completed",
  canceled: "Canceled",
};

const finished = ({ status }: Pick<Project, "status">) => status === "completed" || status === "canceled";

/** By name, with the finished ones last. One whose project.md can't be read isn't finished. */
export const inOrder = (projects: readonly Project[]): Project[] => [...projects].sort((a, b) => Number(finished(a)) - Number(finished(b)) || a.name.localeCompare(b.name));

/** The person's own projects first: those they lead, and those with a task of theirs that isn't done. */
export function yoursFirst(projects: readonly Project[], tasks: readonly TaskSummary[], me: string): { yours: Project[]; others: Project[] } {
  const withTasks = new Set(tasks.flatMap((task) => (task.projectId && task.assignee?.type === "user" && task.assignee.id === me && isOpenTask(task) ? [task.projectId] : [])));
  const own = (project: Project) => project.lead?.id === me || withTasks.has(project.id);
  const ordered = inOrder(projects);
  return { yours: ordered.filter(own), others: ordered.filter((project) => !own(project)) };
}
