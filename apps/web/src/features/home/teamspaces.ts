import { childrenOf, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { Team } from "@/lib/api/types";
import type { Project } from "@/features/tasks/types";

/*
 * A team folder's projects: the folders in its Projects folder, as on disk, with how far their tasks
 * are. Plain TypeScript over the tree and the API's data.
 */

/** The folder in a teamspace that holds its projects: `Projects` (older workspaces: `projects`). */
export const PROJECTS_FOLDER = /^projects$/i;

/** A dot-named file or folder: never shown. */
const hidden = (node: Pick<TreeNode, "name">) => node.name.startsWith(".");

export interface TeamProject {
  /** The project folder's node. */
  nodeId: string;
  name: string;
  path: string;
  rootId: string;
  /** From the tasks API, when it knows the folder: tasks done of all. */
  progress: { done: number; total: number } | null;
  /** The tasks API's project, for its page. */
  project: Project | null;
}

/** A teamspace's projects: the folders inside its Projects folder, by name, with the tasks API's progress. */
export function teamProjects(state: TreeState, team: Pick<Team, "id" | "rootId">, projects: readonly Project[] = []): TeamProject[] {
  const folder = childrenOf(state, team.rootId).find((node) => node.kind === "folder" && PROJECTS_FOLDER.test(node.name));
  if (!folder) return [];
  return childrenOf(state, folder.id)
    .filter((node) => node.kind === "folder" && !hidden(node))
    .map((node) => {
      const path = pathOf(state, node.id) ?? node.path;
      const project =
        projects.find((each) => each.nodeId === node.id) ??
        projects.find((each) => each.path.toLowerCase() === path.toLowerCase() && (each.teamId === null || each.teamId === team.id)) ??
        null;
      return { nodeId: node.id, name: node.name, path, rootId: team.rootId, progress: project ? project.progress : null, project };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** What is left to do in a project: "3 left", "All done", "No tasks yet". */
export function leftText(progress: { done: number; total: number } | null): string {
  if (!progress || progress.total <= 0) return "No tasks yet";
  const left = progress.total - progress.done;
  return left > 0 ? `${left.toLocaleString("en-US")} left` : "All done";
}

/** 0 to 1, for the bar. */
export function progressShare(progress: { done: number; total: number } | null): number {
  if (!progress || progress.total <= 0) return 0;
  return Math.min(1, Math.max(0, progress.done / progress.total));
}
