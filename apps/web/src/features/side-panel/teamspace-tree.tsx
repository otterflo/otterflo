import type { ReactNode } from "react";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { MetaCount } from "./activity-side-panel";
import type { PanelNode } from "./panel-tree";
import type { ProjectGroup, TeamspaceGroup } from "./teamspace-groups";

/** What an empty teamspace (or a group) says inside, gray: the structure stays the same on every activity. */
export const NOTHING_YET = "Nothing yet";

export type TeamLike = Pick<Team, "id" | "name" | "color" | "icon"> & Partial<Pick<Team, "customIcon" | "isGeneral">>;

/** A row's key for a teamspace, its Projects group and a project, the same on every activity. */
export const teamKey = (teamId: string) => `team:${teamId}`;
export const projectsKey = (teamId: string) => `projects:${teamId}`;
export const projectKey = (projectId: string) => `project:${projectId}`;

/**
 * The Teamspaces section's rows (2026-12-08): each teamspace (its square, medium; gray with a 0 and
 * "Nothing yet" inside when it holds nothing of the activity's kind), then its Projects with each
 * project, then its items in no project, then the activity's own rows (`extra`: Tasks' board).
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
    /** What a click on Projects opens (Tasks: the teamspace's projects page); left out, it opens and closes. */
    projectsOpen?: (team: T) => { onOpen: () => void; selected: boolean } | undefined;
    /** The Projects group's meta: how many projects, by default. */
    projectsMeta?: (group: TeamspaceGroup<T, P, I>) => ReactNode;
    /** Whether the teamspace holds something of the kind, for the gray; its count by default. */
    hasAny?: (group: TeamspaceGroup<T, P, I>) => boolean;
  },
): PanelNode[] {
  return groups.map((group) => {
    const { team } = group;
    const children: PanelNode[] = [];
    if (group.projects.length > 0) {
      const projectsPage = render.projectsOpen?.(team);
      children.push({
        onOpen: projectsPage?.onOpen,
        selected: projectsPage?.selected,
        key: projectsKey(team.id),
        label: "Projects",
        icon: <ProjectIcon />,
        meta: render.projectsMeta ? render.projectsMeta(group) : <MetaCount value={group.projects.length} />,
        children: group.projects.map((project) => render.project(project, team)),
      });
    }
    children.push(...group.items.map(render.item), ...(render.extra?.(group) ?? []));
    const any = render.hasAny ? render.hasAny(group) : group.count > 0 || group.projects.length > 0;
    return {
      key: teamKey(team.id),
      label: team.name,
      icon: <TeamFolderSquare team={team} size={16} />,
      strong: true,
      muted: !any,
      selected: render.teamSelected?.(team),
      meta: render.teamMeta ? render.teamMeta(group) : <MetaCount value={group.count} />,
      onOpen: render.teamOpen?.(team),
      children,
      empty: NOTHING_YET,
    };
  });
}

/** Which rows start open: the teamspaces holding something, their Projects, and each project. */
export function defaultOpenKeys(nodes: readonly PanelNode[]): string[] {
  const keys: string[] = [];
  for (const node of nodes) {
    if (node.muted || !node.children) continue;
    keys.push(node.key);
    for (const child of node.children) {
      if (!child.key.startsWith("projects:")) continue;
      keys.push(child.key);
      for (const project of child.children ?? []) if (project.children?.length) keys.push(project.key);
    }
  }
  return keys;
}
