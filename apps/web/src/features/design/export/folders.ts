import { childrenOf, getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { defaultSaveFolder } from "./files";

/*
 * Where Save puts exported files (W110, "Save to"): `exports` beside the design first (made on
 * the first save), then the design's own folder, then the other folders of its team folder.
 * Never inside a design (a folder holding design.json, or a legacy `.design` one).
 */

export interface SaveFolder {
  path: string;
  /** The folder's node, or null for `exports` before the first save makes it. */
  node: TreeNode | null;
}

const MAX_FOLDERS = 30;

export function saveFolderChoices(state: TreeState, designNodeId: string): SaveFolder[] {
  const design = getNode(state, designNodeId);
  if (!design?.parentId) return [];
  const designPath = pathOf(state, design.id) ?? design.path;
  const parent = getNode(state, design.parentId);
  const exportsPath = defaultSaveFolder(designPath);
  const exportsNode = childrenOf(state, design.parentId).find((child) => child.kind === "folder" && child.name.toLowerCase() === "exports") ?? null;

  const choices: SaveFolder[] = [{ path: exportsNode ? (pathOf(state, exportsNode.id) ?? exportsPath) : exportsPath, node: exportsNode }];
  if (parent) choices.push({ path: pathOf(state, parent.id) ?? parent.path, node: parent });

  const root = getNode(state, design.rootId);
  const others: SaveFolder[] = [];
  const visit = (node: TreeNode) => {
    if (others.length >= MAX_FOLDERS) return;
    for (const child of childrenOf(state, node.id)) {
      if (child.kind !== "folder" || isDesignNode(child, state)) continue;
      others.push({ path: pathOf(state, child.id) ?? child.path, node: child });
      visit(child);
    }
  };
  if (root) {
    others.push({ path: pathOf(state, root.id) ?? root.path, node: root });
    visit(root);
  }
  const seen = new Set(choices.map((choice) => choice.path.toLowerCase()));
  for (const folder of others) {
    if (seen.has(folder.path.toLowerCase())) continue;
    seen.add(folder.path.toLowerCase());
    choices.push(folder);
  }
  return choices.slice(0, MAX_FOLDERS);
}
