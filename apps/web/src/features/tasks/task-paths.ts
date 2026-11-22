/*
 * Where the task screens live. Task IDs are readable (`/tasks/MKT-12`); teams and projects go
 * by id.
 */

export const taskPaths = {
  myTasks: () => "/tasks",
  team: (teamId: string) => `/tasks/teams/${encodeURIComponent(teamId)}`,
  teamProjects: (teamId: string) => `/tasks/teams/${encodeURIComponent(teamId)}/projects`,
  project: (projectId: string) => `/tasks/projects/${encodeURIComponent(projectId)}`,
  task: (taskId: string) => `/tasks/${encodeURIComponent(taskId)}`,
};

export type TasksLocation =
  | { view: "my-tasks" }
  | { view: "team"; teamId: string }
  | { view: "team-projects"; teamId: string }
  | { view: "project"; projectId: string }
  | { view: "task"; taskId: string }
  | { view: "elsewhere" };

/** Which task screen a path shows. */
export function parseTasksPath(pathname: string): TasksLocation {
  const parts = pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] !== "tasks") return { view: "elsewhere" };
  if (parts.length === 1) return { view: "my-tasks" };
  if (parts[1] === "teams" && parts[2]) return parts[3] === "projects" ? { view: "team-projects", teamId: parts[2] } : { view: "team", teamId: parts[2] };
  if (parts[1] === "projects" && parts[2]) return { view: "project", projectId: parts[2] };
  if (parts.length === 2 && parts[1]) return { view: "task", taskId: parts[1] };
  return { view: "elsewhere" };
}
