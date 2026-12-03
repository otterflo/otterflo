import type { StorageNode, TreeResponse } from "@/lib/storage/types";
import { nameProblem, nextFreeName } from "@/lib/tree/names";
import { ancestorsOf, findChild, getNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "./display-name";

/**
 * Checks for creating, renaming and moving files and folders, before asking the storage
 * service. They follow its rules (contracts/storage-api.yaml): names unique in a folder
 * (case-insensitive), moves only inside one team folder, team folders renamed in Settings.
 * Each returns null when the change is fine, "unchanged" when there is nothing to do, or a
 * sentence for the person.
 */
export type TreeCheck = null | "unchanged" | string;

function alreadyHere(name: string): string {
  return `Something named “${name}” is already here.`;
}

export function checkCreate(state: TreeState, parentId: string, name: string): TreeCheck {
  const parent = getNode(state, parentId);
  if (!parent || parent.kind !== "folder") return "That folder is gone.";
  const problem = nameProblem(name);
  if (problem) return problem;
  if (findChild(state, parentId, name)) return alreadyHere(name);
  return null;
}

export function checkRename(state: TreeState, nodeId: string, name: string): TreeCheck {
  const node = getNode(state, nodeId);
  if (!node) return "That file is gone.";
  if (node.parentId === null) return "Rename team folders in Settings, under Teams.";
  if (name === node.name) return "unchanged";
  const problem = nameProblem(name);
  if (problem) return problem;
  const clash = findChild(state, node.parentId, name);
  // A change of case renames the node itself.
  if (clash && clash.id !== nodeId) return alreadyHere(name);
  return null;
}

export function checkMove(state: TreeState, nodeId: string, targetId: string): TreeCheck {
  const node = getNode(state, nodeId);
  const target = getNode(state, targetId);
  if (!node || !target) return "That file is gone.";
  if (node.parentId === null) return "Team folders stay at the top.";
  if (target.kind !== "folder") return "Drop it on a folder.";
  if (node.parentId === targetId) return "unchanged";
  if (targetId === nodeId || ancestorsOf(state, targetId).some((ancestor) => ancestor.id === nodeId)) {
    return "A folder can't go inside itself.";
  }
  if (target.rootId !== node.rootId) return "Moving between team folders isn't available yet.";
  if (findChild(state, targetId, node.name)) return `“${target.name}” already has something named “${node.name}”.`;
  return null;
}

/** The folder new files go into: the folder itself, or a file's folder. */
export function targetFolderId(state: TreeState, nodeId: string | null): string | null {
  if (!nodeId) return null;
  const node = getNode(state, nodeId);
  if (!node) return null;
  // A design is one item, like a file: new things go beside it, never into it.
  return node.kind === "folder" && !isDesignNode(node, state) ? node.id : node.parentId;
}

/** A free name in a folder: `report.pdf`, then `report 2.pdf`, `report 3.pdf`… */
export function freeName(state: TreeState, parentId: string, name: string, taken: ReadonlySet<string> = new Set()): string {
  const lower = new Set([...taken].map((item) => item.normalize("NFC").toLowerCase()));
  return nextFreeName(
    name,
    (candidate) => Boolean(findChild(state, parentId, candidate)) || lower.has(candidate.normalize("NFC").toLowerCase()),
  );
}

/** Names for a batch of uploads into one folder, so none clash with each other or the folder. */
export function uploadNames(state: TreeState, parentId: string, names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const free = freeName(state, parentId, name, taken);
    taken.add(free);
    return free;
  });
}

/**
 * A node the storage service just returned, as a tree delta. Applying it shows the change at
 * once; the change event that follows is applied again without harm.
 */
export function nodeDelta(state: TreeState, node: StorageNode): TreeResponse | null {
  if (!state.loaded || state.cursor === null) return null;
  return { full: false, cursor: state.cursor, nodes: [node], removed: [] };
}

export function removedDelta(state: TreeState, nodeId: string): TreeResponse | null {
  if (!state.loaded || state.cursor === null) return null;
  return { full: false, cursor: state.cursor, nodes: [], removed: [nodeId] };
}
