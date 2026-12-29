import type { ReactNode } from "react";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { MetaCount } from "./activity-side-panel";
import type { PanelNode } from "./panel-tree";
import type { ProjectGroup, TeamspaceGroup } from "./teamspace-groups";

/** What an empty teamspace (or a group) says inside, gray: the structure stays the same on every activity. */
export const NOTHING_YET = "Nothing yet";

export type TeamLike = Pick<Team, "id" | "name" | "color" | "icon"> & Partial<Pick<Team, "customIcon" | "isGeneral">>;

/** The labels over a teamspace's projects and over the rest. */
export const PROJECTS_LABEL = "Projects";
export const NOT_IN_A_PROJECT = "Not in a project";

/** A row's key for a teamspace and a project, the same on every activity. */
export const teamKey = (teamId: string) => `team:${teamId}`;
export const projectKey = (projectId: string) => `project:${projectId}`;

/**
 * The Teamspaces section's rows (2026-12-08): each teamspace (its square, medium; gray with a 0 and
 * "Nothing yet" inside when it holds nothing of the activity's kind), then, under a "Projects"
 * label, each project with its items, then, under "Not in a project", its other items and the
 * activity's own rows (`extra`: Tasks' board). A label shows only over something.
 */
export function teamspaceNodes<T extends TeamLike, P, I>(
  groups: readonly TeamspaceGroup<T, P, I>[],
  render: {
    item: (item: I) => PanelNode;
    project: (group: ProjectGroup<P, I>, team: T) => PanelNode;
    /** The teamspace row's meta; its item count by default. */
    teamMeta?: (group: TeamspaceGroup<T, P, I>) => ReactNode;
    /** What a click on the teamspace's name opens (Routines: its routines); left out, it opens and closes. */
    teamOpen?: (team: T) => (() => void) | undefined;
    teamSelected?: (team: T) => boolean;
    /** Rows after the teamspace's items (Tasks: its board). */
    extra?: (group: TeamspaceGroup<T, P, I>) => PanelNode[];
    /** Whether the teamspace holds something of the kind, for the gray; its count by default. */
    hasAny?: (group: TeamspaceGroup<T, P, I>) => boolean;
  },
): PanelNode[] {
  return groups.map((group) => {
    const { team } = group;
    // "Projects" and "Not in a project" are labels over the rows, not a folder (Home's tree keeps the real one).
    const children: PanelNode[] = [];
    if (group.projects.length > 0) {
      children.push({ key: `heading:projects:${team.id}`, label: PROJECTS_LABEL, icon: null, heading: true });
      children.push(...group.projects.map((project) => render.project(project, team)));
    }
    const rest = [...group.items.map(render.item), ...(render.extra?.(group) ?? [])];
    if (rest.length > 0) {
      // Only beside projects: a teamspace without any just lists its items.
      if (group.projects.length > 0) children.push({ key: `heading:rest:${team.id}`, label: NOT_IN_A_PROJECT, icon: null, heading: true });
      children.push(...rest);
    }
    const any = render.hasAny ? render.hasAny(group) : group.count > 0 || group.projects.length > 0;
    return {
      key: teamKey(team.id),
      label: team.name,
      icon: <TeamFolderSquare team={team} size={16} />,
      strong: true,
      team,
      muted: !any,
      selected: render.teamSelected?.(team),
      meta: render.teamMeta ? render.teamMeta(group) : <MetaCount value={group.count} />,
      onOpen: render.teamOpen?.(team),
      children,
      empty: NOTHING_YET,
    };
  });
}

/** Which rows start open: the teamspaces holding something, and each project with something inside. */
export function defaultOpenKeys(nodes: readonly PanelNode[]): string[] {
  const keys: string[] = [];
  for (const node of nodes) {
    if (node.muted || !node.children) continue;
    keys.push(node.key);
    for (const child of node.children) if (child.key.startsWith("project:") && child.children?.length) keys.push(child.key);
  }
  return keys;
}
