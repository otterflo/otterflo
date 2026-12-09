import { groupByTeamspace, type Grouped } from "@/features/side-panel/teamspace-groups";
import type { Routine } from "./types";

/*
 * Routines' side panel (2026-12-08): each teamspace's routines, those working for a project under
 * the project, the rest at the teamspace's level. A routine with lanes sits in its own folder's
 * teamspace. Plain, for the tests.
 */

/** A project a routine works for, as the routine names it. */
export interface RoutineProject {
  id: string;
  teamId: string;
  name: string;
  path: string;
}

/** The routines by teamspace and project, by name; only projects with a routine show. */
export function routinesPanelGroups<T extends { id: string }>(teams: readonly T[], routines: readonly Routine[]): Grouped<T, RoutineProject, Routine> {
  const projects = new Map<string, RoutineProject>();
  for (const routine of routines) {
    const { folder } = routine;
    if (folder.projectId && !projects.has(folder.projectId)) projects.set(folder.projectId, { id: folder.projectId, teamId: folder.teamId, name: folder.name, path: folder.path });
  }
  const byName = <X extends { name: string }>(a: X, b: X) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  return groupByTeamspace(teams, [...projects.values()].sort(byName), [...routines].sort(byName), (routine) => ({
    teamId: routine.folder.teamId,
    projectId: routine.folder.projectId,
  }));
}
