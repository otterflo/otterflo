import { childrenOf, getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";
import { groupByTeamspace, type Grouped } from "@/features/side-panel/teamspace-groups";
import type { DesignEntry } from "./list";

/*
 * Design's side panel (2026-12-08): the designs the tree holds, by where they are. In a teamspace,
 * under the project they sit in (a folder holding project.md) or at the teamspace's level; the
 * person's own in Private; others' shared with them in Shared with you. Plain, for the tests.
 */

/** A project as the tree has it: its folder. */
export interface TreeProject {
  id: string;
  teamId: string;
  name: string;
  path: string;
}

const PROJECT_FILE = "project.md";

/** The nearest folder above `node` holding project.md, below its teamspace's folder; null when none. */
export function projectFolderOf(state: TreeState, node: TreeNode): TreeNode | null {
  for (let at = node.parentId ? getNode(state, node.parentId) : undefined; at && at.parentId !== null; at = at.parentId ? getNode(state, at.parentId) : undefined) {
    if (childrenOf(state, at.id).some((child) => child.kind === "file" && child.name.toLowerCase() === PROJECT_FILE)) return at;
  }
  return null;
}

export interface DesignPanelGroups<T> {
  teams: Grouped<T, TreeProject, DesignEntry>["teams"];
  /** In the person's Private. */
  private: DesignEntry[];
  /** In someone else's Private, shared with the person. */
  shared: DesignEntry[];
}

/**
 * The designs by place. `teams` are the teamspaces the panel lists, each with its folder
 * (`rootId`); a design in a team folder the list doesn't have is left out (the person can't see
 * that teamspace in the panel). Only projects holding a design are listed.
 */
export function designPanelGroups<T extends { id: string; rootId: string }>(state: TreeState, teams: readonly T[], designs: readonly DesignEntry[]): DesignPanelGroups<T> {
  const teamByRoot = new Map(teams.map((team) => [team.rootId, team]));
  const projects = new Map<string, TreeProject>();
  const places = new Map<string, { teamId: string; projectId: string | null }>();
  const inTeams: DesignEntry[] = [];
  const own: DesignEntry[] = [];
  const shared: DesignEntry[] = [];
  const myRoot = childrenOf(state, null).find((root) => isMyFilesRoot(root))?.id ?? null;
  for (const design of designs) {
    const rootId = design.node.rootId;
    const team = teamByRoot.get(rootId);
    if (team) {
      const folder = projectFolderOf(state, design.node);
      if (folder && !projects.has(folder.id)) projects.set(folder.id, { id: folder.id, teamId: team.id, name: folder.name, path: pathOf(state, folder.id) ?? folder.path });
      places.set(design.node.id, { teamId: team.id, projectId: folder?.id ?? null });
      inTeams.push(design);
    } else if (rootId === myRoot) own.push(design);
    else if (isMyFilesRoot({ id: rootId, parentId: null })) shared.push(design);
  }
  const byName = (a: DesignEntry, b: DesignEntry) => a.stem.localeCompare(b.stem, undefined, { numeric: true, sensitivity: "base" });
  const sortedProjects = [...projects.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const grouped = groupByTeamspace(teams, sortedProjects, [...inTeams].sort(byName), (design) => places.get(design.node.id) ?? null);
  return { teams: grouped.teams, private: own.sort(byName), shared: shared.sort(byName) };
}
