import { groupByTeamspace, type Grouped } from "@/features/side-panel/teamspace-groups";
import { OPEN_STATUSES } from "./board";
import type { Project, TaskSummary } from "./types";

/*
 * Tasks' side panel (2026-12-08): each teamspace with its projects (each opens its board) and its
 * own Tasks board, with the counts the panel showed before: a project's done of all, a board's open
 * tasks. Its rows are boards and projects, never single tasks. Plain, for the tests.
 */

const OPEN = new Set<string>(OPEN_STATUSES);

/** A project still going: not completed, canceled or unreadable. Only these list. */
export const isActiveProject = (project: Pick<Project, "status" | "error">): boolean =>
  project.status !== "completed" && project.status !== "canceled" && !project.error;

export interface TasksPanelGroups<T> {
  teams: Grouped<T, Project, TaskSummary>["teams"];
  /** Open tasks in each teamspace that are in no project: its Tasks board's count. */
  openOnBoard: ReadonlyMap<string, number>;
}

/** Projects and open tasks by teamspace. Every active project shows, holding tasks or not. */
export function tasksPanelGroups<T extends { id: string }>(teams: readonly T[], projects: readonly Project[], tasks: readonly TaskSummary[]): TasksPanelGroups<T> {
  const active = projects.filter(isActiveProject).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const known = new Set(active.map((project) => project.id));
  const open = tasks.filter((task) => task.status && OPEN.has(task.status));
  const grouped = groupByTeamspace(
    teams,
    active,
    open,
    (task) => (task.teamId ? { teamId: task.teamId, projectId: task.projectId && known.has(task.projectId) ? task.projectId : null } : null),
    { keepEmptyProjects: true },
  );
  const openOnBoard = new Map(grouped.teams.map((group) => [group.team.id, group.items.length]));
  return { teams: grouped.teams, openOnBoard };
}

/** "Your projects": the active ones the person leads, by name (every project is under its teamspace too). */
export function yourProjects(projects: readonly Project[], userId: string): Project[] {
  return projects.filter((project) => isActiveProject(project) && project.lead?.id === userId).sort((a, b) => a.name.localeCompare(b.name));
}
