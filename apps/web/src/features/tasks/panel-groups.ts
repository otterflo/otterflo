import { isOpenTask } from "./counts";
import { NO_PROJECT, type TasksLocation } from "./task-paths";
import type { Project, TaskSummary } from "./types";

/*
 * Tasks' side panel: each team folder with its open tasks, its projects and what is in no project, and
 * which of these rows is the page in view. A row leads to a page that shows as many tasks as it says:
 * both count the same list. Plain, for the tests.
 */

/** Not finished and not given up. One whose project.md can't be read is in it too: someone has to look at it. */
export const isActiveProject = (project: Pick<Project, "status">): boolean => project.status !== "completed" && project.status !== "canceled";

const byName = (a: Pick<Project, "name">, b: Pick<Project, "name">) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** A team folder in the panel. */
export interface PanelFolder<T> {
  team: T;
  /** Every open task in it: what its board shows. */
  open: number;
  /** Its projects that are going on, by name, each with its open tasks. */
  projects: { project: Project; open: number }[];
  /** Its open tasks in no project, or null without a row for them: it has none, or no project to tell them from. */
  loose: number | null;
}

/** The team folders, in their order, with what is open in each. */
export function panelFolders<T extends { id: string }>(teams: readonly T[], projects: readonly Project[], tasks: readonly TaskSummary[]): PanelFolder<T>[] {
  const ofTeam = new Map<string, number>();
  const ofProject = new Map<string, number>();
  const inNone = new Map<string, number>();
  const add = (counts: Map<string, number>, id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const task of tasks) {
    if (!task.teamId || !isOpenTask(task)) continue;
    add(ofTeam, task.teamId);
    if (task.projectId) add(ofProject, task.projectId);
    else add(inNone, task.teamId);
  }
  const active = projects.filter(isActiveProject).sort(byName);
  return teams.map((team) => {
    const own = active.filter((project) => project.teamId === team.id).map((project) => ({ project, open: ofProject.get(project.id) ?? 0 }));
    const loose = inNone.get(team.id) ?? 0;
    return { team, open: ofTeam.get(team.id) ?? 0, projects: own, loose: own.length > 0 && loose > 0 ? loose : null };
  });
}

/** "Yours": the active projects the person leads, by name. */
export function yourProjects(projects: readonly Project[], userId: string): Project[] {
  return projects.filter((project) => isActiveProject(project) && project.lead?.id === userId).sort(byName);
}

/** What the page in view is of: a team folder, and in it a project or the tasks in none. */
export interface PanelSelection {
  teamId: string | null;
  projectId: string | null;
  loose: boolean;
}

const NOTHING: PanelSelection = { teamId: null, projectId: null, loose: false };

/**
 * What the page in view is of. `project` is the address's `?project=`, `viewedTask` the task in view, null
 * until it is known.
 */
export function panelSelection(
  location: TasksLocation,
  project: string | undefined,
  projects: readonly Pick<Project, "id" | "teamId">[],
  viewedTask: Pick<TaskSummary, "teamId" | "projectId"> | null | undefined,
): PanelSelection {
  switch (location.view) {
    case "team":
      return { teamId: location.teamId, projectId: null, loose: project === NO_PROJECT };
    case "team-projects":
      return { teamId: location.teamId, projectId: null, loose: false };
    case "project":
      return { teamId: projects.find((each) => each.id === location.projectId)?.teamId ?? null, projectId: location.projectId, loose: false };
    case "task":
      return viewedTask ? { teamId: viewedTask.teamId, projectId: viewedTask.projectId, loose: !viewedTask.projectId } : NOTHING;
    default:
      return NOTHING;
  }
}

/** The folder whose own row or box is marked: the one in view, unless a row in it that shows says it better. */
export function markedFolder(selection: PanelSelection, folders: readonly PanelFolder<{ id: string }>[], open: ReadonlySet<string>): string | null {
  const folder = folders.find((each) => each.team.id === selection.teamId);
  if (!folder) return null;
  const row = selection.projectId ? folder.projects.some((each) => each.project.id === selection.projectId) : selection.loose && folder.loose !== null;
  return row && open.has(folder.team.id) ? null : folder.team.id;
}
