import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileRole } from "@/features/files/display-name";

/**
 * What "Add to Favorites" stars for a node: the node itself, or for a project.md its project (the
 * folder). Team folders and Private itself aren't starred: they are always in the side panel.
 */
export function favoriteTarget(node: TreeNode | null | undefined, state: TreeState | null | undefined): TreeNode | null {
  if (!node || node.parentId === null) return null;
  if (state && fileRole(node, state) === "project") {
    const folder = getNode(state, node.parentId);
    return folder && folder.parentId !== null ? folder : null;
  }
  return node;
}
