/*
 * The Teamspaces section's shape on every activity's side panel (2026-12-08): each teamspace, then
 * its Projects with each project, then the teamspace's items in no project. Each activity says
 * where its items belong (a design by its folder, a routine by its folder, an inbox item by its
 * task); this file sorts them into teamspaces and projects. Plain TypeScript, for the tests.
 */

/** Where an item belongs: a teamspace (by team id) and, in it, a project or none. */
export interface Place {
  teamId: string;
  projectId: string | null;
}

export interface ProjectGroup<P, I> {
  project: P;
  items: I[];
}

export interface TeamspaceGroup<T, P, I> {
  team: T;
  /** The teamspace's projects, in the order given; with `keepEmptyProjects` off, only those holding items. */
  projects: ProjectGroup<P, I>[];
  /** The teamspace's items in no project (or in a project the list doesn't have). */
  items: I[];
  /** Every item in the teamspace, its projects' included. */
  count: number;
}

export interface Grouped<T, P, I> {
  teams: TeamspaceGroup<T, P, I>[];
  /** Items whose place is no teamspace in the list (`place` said null, or a team the person can't see). */
  outside: I[];
}

/**
 * Sorts `items` into `teams` (every one, in their order, empty ones included: the structure is the
 * same on every activity) and, inside each, into its `projects`. A project of another team, or one
 * `place` names that the list doesn't have, puts its items at the teamspace's level.
 */
export function groupByTeamspace<T extends { id: string }, P extends { id: string; teamId: string | null }, I>(
  teams: readonly T[],
  projects: readonly P[],
  items: readonly I[],
  place: (item: I) => Place | null,
  options: { keepEmptyProjects?: boolean } = {},
): Grouped<T, P, I> {
  const groups = new Map<string, TeamspaceGroup<T, P, I>>();
  const projectGroups = new Map<string, ProjectGroup<P, I>>();
  for (const team of teams) groups.set(team.id, { team, projects: [], items: [], count: 0 });
  for (const project of projects) {
    const group = project.teamId ? groups.get(project.teamId) : undefined;
    if (!group) continue;
    const projectGroup = { project, items: [] as I[] };
    group.projects.push(projectGroup);
    projectGroups.set(project.id, projectGroup);
  }
  const outside: I[] = [];
  for (const item of items) {
    const where = place(item);
    const group = where ? groups.get(where.teamId) : undefined;
    if (!where || !group) {
      outside.push(item);
      continue;
    }
    group.count++;
    const projectGroup = where.projectId ? projectGroups.get(where.projectId) : undefined;
    if (projectGroup && projectGroup.project.teamId === where.teamId) projectGroup.items.push(item);
    else group.items.push(item);
  }
  const result = [...groups.values()];
  if (!options.keepEmptyProjects) for (const group of result) group.projects = group.projects.filter((project) => project.items.length > 0);
  return { teams: result, outside };
}

/** A project's id from an item's path: the deepest project folder holding it (`/Marketing/projects/Spring launch/…`). */
export function projectOfPath<P extends { id: string; path: string }>(path: string, projects: readonly P[]): P | null {
  let best: P | null = null;
  const lower = path.toLowerCase();
  for (const project of projects) {
    const folder = project.path.toLowerCase().replace(/\/+$/, "");
    if (!folder || !(lower === folder || lower.startsWith(`${folder}/`))) continue;
    if (!best || folder.length > best.path.length) best = project;
  }
  return best;
}
