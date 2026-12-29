import { childrenOf, shareRoots, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode, isOneItemFolder } from "./display-name";
import type { EditIntent } from "./files-store";

/**
 * One line of the explorer: a node, the field for naming a new one, a teamspace's Plugins row
 * (contracts/side-panel.md), the one row that is no file: a link to the teamspace's plugins; the
 * databases mounted in a teamspace (`sources`); the place for its first files, or for somebody's
 * first ones (`drop`); or one of a teamspace's two labels (2026-12-08, as in every activity's side panel):
 * "Projects", which stands for its real Projects folder, and "Not in a project" over the rest.
 * Labels aren't rows: keys and clicks pass them by.
 */
export type ExplorerRow =
  | { type: "node"; node: TreeNode; depth: number }
  | { type: "create"; parentId: string; kind: "file" | "folder"; depth: number }
  | { type: "plugins"; root: TreeNode; depth: number }
  | { type: "sources"; root: TreeNode; depth: number }
  | { type: "drop"; root: TreeNode; depth: number }
  | { type: "heading"; heading: "projects"; root: TreeNode; folder: TreeNode; depth: number }
  | { type: "heading"; heading: "rest"; root: TreeNode; depth: number };

/** What the explorer shows besides the folders' own contents. */
export interface ExplorerRowOptions {
  /** Show the roots' contents at the top level, without the root rows (Private, whose section names it). */
  flatten?: boolean;
  /** Roots that end, when open, with their teamspace's Plugins row. */
  pluginsFor?: (root: TreeNode) => boolean;
  /** Roots that start, when open, with the databases mounted in them (a `sources` line). */
  sourcesFor?: (root: TreeNode) => boolean;
  /** Roots that say where the first files go, when open and empty (a `drop` line). */
  dropsFor?: (root: TreeNode) => boolean;
  /** Roots that say it under what is in them too: somebody new hasn't brought in any files yet. */
  firstFilesFor?: (root: TreeNode) => boolean;
  /**
   * Roots whose Projects folder shows as the "Projects" label, its projects right under it, then
   * "Not in a project" over the rest (the teamspaces; Private stays as it is).
   */
  projectLabelsFor?: (root: TreeNode) => boolean;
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
 * (contracts/design.md, "In Files"). So is a skill, a folder holding SKILL.md (contracts/skills.md). Hidden files and folders (a name starting with ".") don't show.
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

  const shown = (node: TreeNode) => childrenOf(state, node.id).filter((child) => options.showHidden || !isHiddenName(child.name));
  const creatingIn = (node: TreeNode, depth: number) => {
    if (creating && creating.parentId === node.id) rows.push({ type: "create", parentId: node.id, kind: creating.kind, depth });
  };
  const contents = (node: TreeNode, depth: number) => {
    creatingIn(node, depth);
    // Hidden files (a dot name, like the demo's .otterflo-demo marker) stay out of the tree, as in Finder.
    for (const child of shown(node)) visit(child, depth);
  };
  /** An open teamspace: "Projects" over its projects (when its Projects folder holds any), "Not in a project" over the rest. */
  const teamContents = (root: TreeNode, depth: number) => {
    const all = shown(root);
    const folder = projectsFolderIn(state, root, all);
    const projects = folder ? shown(folder) : [];
    const plugins = Boolean(options.pluginsFor?.(root));
    const sources = Boolean(options.sourcesFor?.(root));
    const drop = creating?.parentId !== root.id && Boolean((all.length === 0 && options.dropsFor?.(root)) || options.firstFilesFor?.(root));
    if (!folder || (projects.length === 0 && creating?.parentId !== folder.id)) {
      if (sources) rows.push({ type: "sources", root, depth });
      contents(root, depth);
      if (drop) rows.push({ type: "drop", root, depth });
      if (plugins) rows.push({ type: "plugins", root, depth });
      return;
    }
    rows.push({ type: "heading", heading: "projects", root, folder, depth });
    creatingIn(folder, depth);
    for (const project of projects) visit(project, depth);
    const rest = all.filter((child) => child.id !== folder.id);
    if (rest.length > 0 || plugins || sources || drop || creating?.parentId === root.id) rows.push({ type: "heading", heading: "rest", root, depth });
    if (sources) rows.push({ type: "sources", root, depth });
    creatingIn(root, depth);
    for (const child of rest) visit(child, depth);
    if (drop) rows.push({ type: "drop", root, depth });
    if (plugins) rows.push({ type: "plugins", root, depth });
  };
  const visit = (node: TreeNode, depth: number) => {
    rows.push({ type: "node", node, depth });
    if (node.kind !== "folder" || isOneItemFolder(node, state) || !expanded.has(node.id)) return;
    if (node.parentId === null && options.projectLabelsFor?.(node)) {
      teamContents(node, depth + 1);
      return;
    }
    if (node.parentId === null && options.sourcesFor?.(node)) rows.push({ type: "sources", root: node, depth: depth + 1 });
    contents(node, depth + 1);
    if (node.parentId === null && options.pluginsFor?.(node)) rows.push({ type: "plugins", root: node, depth: depth + 1 });
  };

  for (const root of roots) {
    if (options.flatten) contents(root, 0);
    else visit(root, 0);
  }
  return rows;
}

/**
 * The explorer's lines by team folder, for the box around each. Lines that come before any team
 * folder, which are Private's, stay together with no folder (`root` null).
 */
export function rowsByTeam(rows: readonly ExplorerRow[]): { root: TreeNode | null; rows: ExplorerRow[] }[] {
  const groups: { root: TreeNode | null; rows: ExplorerRow[] }[] = [];
  for (const row of rows) {
    const root = row.type === "node" && row.node.parentId === null ? row.node : null;
    if (root || groups.length === 0) groups.push({ root, rows: [row] });
    else groups[groups.length - 1]!.rows.push(row);
  }
  return groups;
}

/** A teamspace's Projects folder (`projects` right in its folder, any case; contracts/tasks-api.md), if it has one. */
export function projectsFolderIn(state: TreeState, root: TreeNode, children: readonly TreeNode[] = childrenOf(state, root.id)): TreeNode | undefined {
  return children.find((child) => child.kind === "folder" && child.name.toLowerCase() === "projects" && !isDesignNode(child, state));
}

/** The folder a drop on a node's row lands in: a folder's own, else the one it is in (a design counts as a file). */
export const dropFolderOfNode = (state: TreeState, node: TreeNode): string | null =>
  node.kind === "folder" && !isOneItemFolder(node, state) ? node.id : node.parentId;

/** What a place in the tree is about: its row's file or folder, else the team folder whose box it is in (its edge, its Plugins row). */
export const nodeIdAt = (place: Pick<Element, "closest">): string | null =>
  place.closest("[data-node-id]")?.getAttribute("data-node-id") ?? place.closest("[data-root-id]")?.getAttribute("data-root-id") ?? null;

/**
 * Answers a drag over a line or a box, and says whether it may land there. A folder the person can't change
 * answers too, with no: otherwise the list around it would take the drop, for another folder.
 */
export function answerDrag(event: { preventDefault(): void; stopPropagation(): void; dataTransfer: { dropEffect: string } }, effect: "move" | "copy", allowed: boolean): boolean {
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = allowed ? effect : "none";
  return allowed;
}

/** A hidden file or folder's name: one starting with a dot. */
export const isHiddenName = (name: string): boolean => name.startsWith(".");

/** How a hidden file's row is dimmed while it shows: a little less where the row has a color of its own, or its name couldn't be read there. */
export const HIDDEN_ROW = "faded hover:opacity-70 focus-visible:opacity-70 aria-selected:opacity-70 data-menu-open:opacity-70";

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
        if (child.kind !== "folder" || isOneItemFolder(child, state)) continue;
        if (!options.showHidden && isHiddenName(child.name)) continue;
        next.push(child);
      }
    }
    if (capped) break;
    level = next;
  }
  return { ids, capped };
}
