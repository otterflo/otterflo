import { isBrandKitFolder } from "@/features/design/brand-kit/kit-folder";
import { isCodeTab } from "@/features/github/format";
import { isTableTab, parseTableTab, tableTabId } from "@/features/sources/table-tab";
import { isMapTab } from "@/features/workspace-map/map-tab";
import { at, idFromSlug, type Target } from "@/lib/links";
import { childrenOf, getNode, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode, isSkillNode } from "./display-name";
import { GUIDE_TAB_ID, isGuideTab, isPageTab, teamspaceOfTab, teamspaceTabId } from "./page-tabs";

/*
 * What stands in a tab of Home and its address, each from the other (contracts/web-addresses.md): a
 * file, a design, a skill, a table, a teamspace, the Guide. A chat on Chats names what is open
 * beside it by the same id (`?file=`).
 */

/**
 * The files routes' params: a file (`{name}-{id}`), a table (`{source}-{id}` and `schema.table`),
 * or a teamspace's page (`{name}-{id}`); the Guide is read from the path.
 */
export interface FilesParams {
  file?: string;
  source?: string;
  table?: string;
  teamspace?: string;
  /** The address is the Guide's, `/w/{ws}/guide` (read from the path). */
  guide?: boolean;
  /**
   * The address is a design's old preview address, `/w/{ws}/files/{name}-{id}/preview` (read from
   * the path): it opens the design here, and the address becomes the design's own.
   */
  preview?: boolean;
}

const PREVIEW_PATH = /^\/files\/[^/]+\/preview$/;

/** The params of a workbench address: the route's, with what only its path says (`rest`: past `/w/{ws}`). */
export function filesParams(routeParams: FilesParams, rest: string): FilesParams {
  const params: FilesParams = { ...routeParams };
  if (PREVIEW_PATH.test(rest)) params.preview = true;
  if (rest === "/guide") params.guide = true;
  return params;
}

/** The tab an address opens: the file's node id, the table's tab id, or a page's (./page-tabs.ts). */
export function linkedTab(params: FilesParams): string | undefined {
  if (params.file) return idFromSlug(params.file) ?? undefined;
  if (params.guide) return GUIDE_TAB_ID;
  if (params.teamspace) {
    const teamId = idFromSlug(params.teamspace);
    return teamId ? teamspaceTabId(teamId) : undefined;
  }
  const sourceId = idFromSlug(params.source);
  return sourceId && params.table ? tableTabId(sourceId, params.table) : undefined;
}

/** What an address opens: something in a tab, or a folder, which the tree beside it shows. */
export type AddressOpens = { tab: string } | { folder: string };

/** Whether an address names something: Home's own names nothing. */
export const namesSomething = (params: FilesParams): boolean => Boolean(params.file || params.source || params.teamspace || params.guide);

/**
 * What an address that names something opens. Null: nothing is there. That is one answer for what was
 * deleted, what this person can't open, what another workspace has and what never was, because the tree
 * only has what they can open. (A table and a team folder's page are tabs that say it themselves.)
 * Undefined while it isn't known: the files are loading, or whether a folder is a GitHub repo's, which
 * has a page of its own (`isRepo` is null until then).
 */
export function opensAt(params: FilesParams, tree: TreeState, isRepo: ((folder: TreeNode) => boolean) | null): AddressOpens | null | undefined {
  const id = linkedTab(params);
  if (id && (isTableTab(id) || isPageTab(id))) return { tab: id };
  if (!tree.loaded) return undefined;
  const node = id ? getNode(tree, id) : undefined;
  if (!node) return null;
  // A file or a design as itself: a file inside a design too, raw (the problem bar's link to a broken one).
  if (node.kind === "file" || isDesignNode(node, tree) || isSkillNode(node, tree) || isKit(node, tree)) return { tab: node.id };
  if (!isRepo) return undefined;
  return isRepo(node) ? { tab: node.id } : { folder: node.id };
}

const isKit = (folder: TreeNode, tree: TreeState): boolean =>
  isBrandKitFolder(
    pathOf(tree, folder.id) ?? folder.path,
    childrenOf(tree, folder.id).map((child) => child.name),
  );

/** The names a tab's address carries, the ones the reader sees now. */
export interface TabNames {
  file: (id: string) => string | undefined;
  source: (id: string) => string | undefined;
  team?: (id: string) => string | undefined;
}

/** Where a tab lives: its file, its table, its page, or the workspace's home with no tab open. */
export function tabTarget(tabId: string | null | undefined, names: TabNames): Target {
  if (!tabId) return at.home();
  // A repo's file at a branch (W114b) has no address of its own yet: the workspace's home. So has
  // a map tab kept from before the map became the Guide (it is pruned once the tree loads).
  if (isCodeTab(tabId) || isMapTab(tabId)) return at.home();
  if (isGuideTab(tabId)) return at.guide();
  const teamId = teamspaceOfTab(tabId);
  if (teamId) return at.teamspace({ id: teamId, name: names.team?.(teamId) });
  const table = parseTableTab(tabId);
  if (table) return at.table({ id: table.sourceId, name: names.source(table.sourceId) }, table.tableId);
  return at.file({ id: tabId, name: names.file(tabId) });
}

/** Whether the address in the bar is already where `target` points (a design's old preview address never is). */
export function showsTarget(params: FilesParams, target: Target): boolean {
  const want = target.params ?? {};
  if (want.file) return params.file === want.file && !params.preview;
  if (want.source) return params.source === want.source && params.table === want.table;
  if (want.teamspace) return params.teamspace === want.teamspace;
  if (target.to === at.guide().to) return Boolean(params.guide);
  return !params.file && !params.source && !params.teamspace && !params.guide;
}
