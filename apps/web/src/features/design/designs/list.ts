import { designDisplayName } from "@otterflo/design";
import { getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";

/** A design as the Designs page lists it. */
export interface DesignEntry {
  node: TreeNode;
  /** Its name, without a legacy `.design` ending: "Social posts". */
  stem: string;
  /** The folder it's in: "/Marketing/Spring launch". */
  folderPath: string;
  updatedAt: string;
}

const listCache = new WeakMap<TreeState, DesignEntry[]>();

/** Whether a node sits inside a design (a design's own folders aren't designs of their own). */
function insideDesign(state: TreeState, node: TreeNode): boolean {
  let parentId = node.parentId;
  while (parentId) {
    const parent = getNode(state, parentId);
    if (!parent) return false;
    if (isDesignNode(parent, state)) return true;
    parentId = parent.parentId;
  }
  return false;
}

/**
 * Every design the tree holds, newest change first: folders holding design.json, and legacy
 * folders still named `*.design` (contracts/design.md, "Marked by design.json").
 */
export function listDesigns(state: TreeState): DesignEntry[] {
  const cached = listCache.get(state);
  if (cached) return cached;
  const designs: DesignEntry[] = [];
  for (const node of state.nodes.values()) {
    if (!isDesignNode(node, state) || insideDesign(state, node)) continue;
    const path = pathOf(state, node.id) ?? node.path;
    const folderPath = path.slice(0, path.lastIndexOf("/")) || "/";
    designs.push({ node, stem: designDisplayName(node.name), folderPath, updatedAt: node.updatedAt });
  }
  designs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.stem.localeCompare(b.stem));
  listCache.set(state, designs);
  return designs;
}

/** The designs whose name or folder holds `query` (case-insensitive); all of them for an empty one. */
export function filterDesigns(designs: readonly DesignEntry[], query: string): DesignEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...designs];
  return designs.filter((design) => design.stem.toLowerCase().includes(needle) || design.folderPath.toLowerCase().includes(needle));
}
