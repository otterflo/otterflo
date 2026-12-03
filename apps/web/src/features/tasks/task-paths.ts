import { idFromSlug, workspaceRelativePath } from "@/lib/links";

/*
 * Which task screen an address shows (contracts/web-addresses.md): `/w/{ws}/tasks` (My tasks),
 * a team's board and projects (`/tasks/teams/{name}-{id}`), a project (`/projects/{name}-{id}`)
 * and a task by its readable ID (`/tasks/MKT-12/draft-launch-emails`). Links come from
 * `at` in lib/links.ts.
 */

export type TasksLocation =
  | { view: "my-tasks" }
  | { view: "all-tasks" }
  | { view: "all-projects" }
  | { view: "team"; teamId: string }
  | { view: "team-projects"; teamId: string }
  | { view: "project"; projectId: string }
  | { view: "task"; taskId: string }
  | { view: "elsewhere" };

/** Which task screen a path shows. Teams and projects come back as their ids. */
export function parseTasksPath(pathname: string): TasksLocation {
  if (!pathname.startsWith("/w/")) return { view: "elsewhere" };
  const parts = workspaceRelativePath(pathname)
    .split("/")
    .filter(Boolean)
    .map((part) => safeDecode(part));
  if (parts[0] === "projects" && parts.length === 2) {
    const projectId = idFromSlug(parts[1]);
    return projectId ? { view: "project", projectId } : { view: "elsewhere" };
  }
  if (parts[0] !== "tasks") return { view: "elsewhere" };
  if (parts.length === 1) return { view: "my-tasks" };
  // Across the workspace: `/tasks/all` and `/tasks/projects` (no task ID is "all" or "projects").
  if (parts.length === 2 && parts[1] === "all") return { view: "all-tasks" };
  if (parts.length === 2 && parts[1] === "projects") return { view: "all-projects" };
  if (parts[1] === "teams") {
    const teamId = idFromSlug(parts[2]);
    if (!teamId || parts.length > 4 || (parts[3] !== undefined && parts[3] !== "projects")) return { view: "elsewhere" };
    return parts[3] === "projects" ? { view: "team-projects", teamId } : { view: "team", teamId };
  }
  // `/tasks/MKT-12`, with or without its title.
  if (parts.length <= 3 && parts[1]) return { view: "task", taskId: parts[1] };
  return { view: "elsewhere" };
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// Search params ----------------------------------------------------------------------------

/** A team's tasks as a board or a list (W13, W14). */
export type TaskView = "board" | "list";

/** `/w/{ws}/tasks/teams/{name}-{id}?view=list`. */
export interface TeamTasksSearch {
  view?: TaskView;
}

export function validateTeamTasksSearch(search: Record<string, unknown>): TeamTasksSearch {
  return { view: search.view === "list" || search.view === "board" ? search.view : undefined };
}

export type ProjectTab = "overview" | "tasks" | "files";

/** `/w/{ws}/projects/{name}-{id}?tab=files&file=<node id>`. */
export interface ProjectSearch {
  tab?: ProjectTab;
  file?: string;
}

export function validateProjectSearch(search: Record<string, unknown>): ProjectSearch {
  const tab = search.tab === "overview" || search.tab === "tasks" || search.tab === "files" ? search.tab : undefined;
  return { tab, file: typeof search.file === "string" && search.file ? search.file : undefined };
}
