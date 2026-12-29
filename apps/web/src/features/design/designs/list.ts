import { designDisplayName } from "@otterflo/design";
import type { Author } from "@/lib/storage/types";
import { getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { lastDesignChange } from "../preview/preview-model";

/** A design as the Designs page lists it, or a brand kit (./brand-kits.ts). */
export interface DesignEntry {
  node: TreeNode;
  /** Its name, without a legacy `.design` ending: "Social posts". A kit's is "Acme brand kit". */
  stem: string;
  /** The folder it's in: "/Marketing/Spring launch". */
  folderPath: string;
  /** When anything in it changed last, and who changed it. */
  updatedAt: string;
  updatedBy: Author;
  isKit?: boolean;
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
    const change = lastDesignChange(state, node.id) ?? { at: node.updatedAt, by: node.updatedBy };
    designs.push({ node, stem: designDisplayName(node.name), folderPath, updatedAt: change.at, updatedBy: change.by });
  }
  designs.sort(newestFirst);
  listCache.set(state, designs);
  return designs;
}

const timeOf = (design: Pick<DesignEntry, "updatedAt">): number => Date.parse(design.updatedAt) || 0;

export const byName = (a: DesignEntry, b: DesignEntry): number => a.stem.localeCompare(b.stem, undefined, { numeric: true, sensitivity: "base" });
export const newestFirst = (a: DesignEntry, b: DesignEntry): number => timeOf(b) - timeOf(a) || byName(a, b);

/** The newest change in any of them, in milliseconds: whether a closed section has something new (features/side-panel/new-dot.ts). */
export function newestChange(designs: readonly DesignEntry[]): number | null {
  const latest = Math.max(0, ...designs.map(timeOf));
  return latest > 0 ? latest : null;
}

/** The designs whose name or folder holds `query` (case-insensitive); all of them for an empty one. */
export function filterDesigns(designs: readonly DesignEntry[], query: string): DesignEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...designs];
  return designs.filter((design) => design.stem.toLowerCase().includes(needle) || design.folderPath.toLowerCase().includes(needle));
}
