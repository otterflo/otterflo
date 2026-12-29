import { ancestorsOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";

/** Which side panel tree: the team folders, or the person's Private files. */
export type FolderScope = "teams" | "private";

/** The root a node is under, when that root belongs to `scope`; null otherwise (or when the tree doesn't know it). */
function rootIn(state: TreeState, id: string, scope: FolderScope): TreeNode | null {
  const node = state.nodes.get(id);
  if (!node) return null;
  const root = node.parentId === null ? node : ancestorsOf(state, id)[0];
  if (!root || root.parentId !== null) return null;
  return isMyFilesRoot(root) === (scope === "private") ? root : null;
}

/**
 * Home's section a file or folder is listed in. One that somebody shared from their Private has a root this
 * person can't see, so the tree doesn't have it.
 */
export function sectionOf(state: TreeState, nodeId: string): "teamspaces" | "private" | "shared" {
  if (rootIn(state, nodeId, "private")) return "private";
  return rootIn(state, nodeId, "teams") ? "teamspaces" : "shared";
}

/**
 * The open folders in one tree, its roots included: what a section's "Collapse all folders" closes
 * (the founder, 2026-12-13). Team Folders' leaves Private as it is, and Private's leaves the team
 * folders. Ids the tree doesn't know (yet, or any more) are left alone.
 */
export function openFoldersIn(state: TreeState, expanded: Iterable<string>, scope: FolderScope): string[] {
  const open: string[] = [];
  for (const id of expanded) if (rootIn(state, id, scope)) open.push(id);
  return open;
}

/**
 * Where a section's New file and New folder make the new item, as a code editor's explorer does:
 * in the selected folder, or beside the selected file, when the selection is in this tree;
 * otherwise in `fallbackId` (General for Team Folders, Private's own root). Returns the folder and
 * its root, or null with nowhere to go.
 */
export function newItemFolder(
  state: TreeState,
  selectedId: string | null,
  fallbackId: string | null,
  scope: FolderScope,
): { folderId: string; rootId: string } | null {
  const selected = selectedId ? state.nodes.get(selectedId) : undefined;
  const root = selected ? rootIn(state, selected.id, scope) : null;
  if (selected && root) {
    const folderId = selected.kind === "folder" ? selected.id : selected.parentId;
    if (folderId) return { folderId, rootId: root.id };
  }
  return fallbackId && state.nodes.has(fallbackId) ? { folderId: fallbackId, rootId: fallbackId } : null;
}
