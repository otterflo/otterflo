import { childrenOf, getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { isMyFilesRoot } from "@/features/files/my-files";
import { defaultSaveFolder } from "./files";

/*
 * Where Save puts exported files (W110, "Save to"): `exports` beside the design first (made on
 * the first save), then the design's own folder, then the other folders of its team folder.
 * Never inside a design (a folder holding design.json, or a legacy `.design` one).
 *
 * A design somebody shared with this person has no team folder here: the folders of their own
 * Private come after the design's folder, or alone when that isn't shared, or only to view.
 */

export interface SaveFolder {
  path: string;
  /** The folder's node, or null for `exports` before the first save makes it in `parent`. */
  node: TreeNode | null;
  parent?: TreeNode;
}

const MAX_FOLDERS = 30;

/** `canSaveIn` says of a folder whether this person can put files in it: who can only read here has no choice at all. */
export function saveFolderChoices(state: TreeState, designNodeId: string, canSaveIn: (folder: TreeNode) => boolean = () => true): SaveFolder[] {
  const design = getNode(state, designNodeId);
  if (!design?.parentId) return [];
  const root = getNode(state, design.rootId) ?? childrenOf(state, null).find(isMyFilesRoot);
  const folder = getNode(state, design.parentId);
  const parent = folder && (folder.rootId === root?.id || canSaveIn(folder)) ? folder : root;
  if (!parent) return [];
  const parentPath = pathOf(state, parent.id) ?? parent.path;
  const exportsPath = defaultSaveFolder(`${parentPath}/${design.name}`);
  const exportsNode = childrenOf(state, parent.id).find((child) => child.kind === "folder" && child.name.toLowerCase() === "exports") ?? null;

  const choices: SaveFolder[] = [
    exportsNode ? { path: pathOf(state, exportsNode.id) ?? exportsPath, node: exportsNode } : { path: exportsPath, node: null, parent },
    { path: parentPath, node: parent },
  ];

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
  // `exports` that isn't there yet is made in the design's own folder.
  return choices.filter(({ node }) => canSaveIn(node ?? parent ?? design)).slice(0, MAX_FOLDERS);
}
