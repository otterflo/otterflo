import { childrenOf, shareRoots, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "./display-name";
import type { EditIntent } from "./files-store";

/**
 * One line of the explorer: a node, the field for naming a new one, or a teamspace's Plugins row
 * (contracts/side-panel.md), the one row that is no file: a link to the teamspace's plugins.
 */
export type ExplorerRow =
  | { type: "node"; node: TreeNode; depth: number }
  | { type: "create"; parentId: string; kind: "file" | "folder"; depth: number }
  | { type: "plugins"; root: TreeNode; depth: number };

/** What the explorer shows besides the folders' own contents. */
export interface ExplorerRowOptions {
  /** Show the roots' contents at the top level, without the root rows (Private, whose section names it). */
  flatten?: boolean;
  /** Roots that end, when open, with their teamspace's Plugins row. */
  pluginsFor?: (root: TreeNode) => boolean;
  /** Show hidden files and folders (a dot name) too: the side panel's ··› Show hidden files. */
  showHidden?: boolean;
}

/**
 * Team folders in the order of the workspace's teams (General first), then any others by name.
 * The API lists teams oldest first, which is the order on the Paper boards.
 */
export function orderedRoots(state: TreeState, teamRootOrder: readonly string[]): TreeNode[] {
  const roots = shareRoots(state);
  const rank = new Map(teamRootOrder.map((rootId, index) => [rootId, index]));
  return [...roots].sort((a, b) => {
    const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

/**
 * The rows the explorer shows: team folders, and the contents of each open folder, depth
 * first. A new file or folder being named appears at the top of its folder. A design (a folder
 * holding design.json, or a legacy `.design` one) is one row: its files stay out of the tree
 * (contracts/design.md, "In Files"). Hidden files and folders (a name starting with ".") don't show.
 */
export function explorerRows(
  state: TreeState,
  roots: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  edit: EditIntent | null,
  options: ExplorerRowOptions = {},
): ExplorerRow[] {
  const rows: ExplorerRow[] = [];
  const creating = edit?.mode === "create" ? edit : null;

  const contents = (node: TreeNode, depth: number) => {
    if (creating && creating.parentId === node.id) {
      rows.push({ type: "create", parentId: node.id, kind: creating.kind, depth });
    }
    // Hidden files (a dot name, like the demo's .otterflo-demo marker) stay out of the tree, as in Finder.
    for (const child of childrenOf(state, node.id)) if (options.showHidden || !isHiddenName(child.name)) visit(child, depth);
  };
  const visit = (node: TreeNode, depth: number) => {
    rows.push({ type: "node", node, depth });
    if (node.kind !== "folder" || isDesignNode(node, state) || !expanded.has(node.id)) return;
    contents(node, depth + 1);
    if (node.parentId === null && options.pluginsFor?.(node)) rows.push({ type: "plugins", root: node, depth: depth + 1 });
  };

  for (const root of roots) {
    if (options.flatten) contents(root, 0);
    else visit(root, 0);
  }
  return rows;
}

/** A hidden file or folder's name: one starting with a dot. */
export const isHiddenName = (name: string): boolean => name.startsWith(".");

/** The row to focus after pressing ← on `id`: its folder, unless it is an open folder (then it closes). */
export function parentRowId(state: TreeState, id: string): string | null {
  return state.nodes.get(id)?.parentId ?? null;
}

/** How far Expand all folders goes, so a huge workspace stays responsive. */
export const EXPAND_ALL_LIMITS = { folders: 300, depth: 4 } as const;

/**
 * The folders Expand all folders opens, breadth first from the roots: every folder the tree
 * shows (not a design's insides, not hidden ones unless they show), down to `depth` levels and at
 * most `folders` of them. `capped` says it stopped before the end.
 */
export function foldersToExpand(
  state: TreeState,
  roots: readonly TreeNode[],
  options: { folders?: number; depth?: number; showHidden?: boolean } = {},
): { ids: string[]; capped: boolean } {
  const maxFolders = options.folders ?? EXPAND_ALL_LIMITS.folders;
  const maxDepth = options.depth ?? EXPAND_ALL_LIMITS.depth;
  const ids: string[] = [];
  let capped = false;
  let level: TreeNode[] = roots.filter((root) => root.kind === "folder");
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth >= maxDepth) {
      capped = true;
      break;
    }
    const next: TreeNode[] = [];
    for (const folder of level) {
      if (ids.length >= maxFolders) {
        capped = true;
        break;
      }
      ids.push(folder.id);
      for (const child of childrenOf(state, folder.id)) {
        if (child.kind !== "folder" || isDesignNode(child, state)) continue;
        if (!options.showHidden && isHiddenName(child.name)) continue;
        next.push(child);
      }
    }
    if (capped) break;
    level = next;
  }
  return { ids, capped };
}
