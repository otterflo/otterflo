import { isArtboardFileName, resolveArtboardFiles, type DesignManifest } from "@otterflo/design";
import { childrenOf, findChild, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Where a design's files are (contracts/design.md, "Marked by design.json"), read from the
 * workspace tree:
 *
 *   Social posts/
 *     design.json             what makes the folder a design: order, files, bindings
 *     index.html              every artboard side by side, kept by Otterflo: never an artboard
 *     artboards/<name>.html   one artboard per file, named after the artboard (`<id>.html` before)
 *     assets/<name>
 *
 * An artboard's id is design.json's (`files` maps ids to file names), so a file renamed after its
 * artboard keeps its id. The tree follows the storage change feed, so a new artboard written by an
 * agent or a sync client shows up here without asking.
 */

export const MANIFEST_NAME = "design.json";
export const ARTBOARDS_FOLDER = "artboards";
export const ASSETS_FOLDER = "assets";
export const DEFAULT_KIT_PATH = "/General/Company/brand";
export const TOKENS_NAME = "tokens.json";

export interface ArtboardFile {
  /** The artboard's id: design.json's for the file, else the legacy `<id>.html` name's, else one made from the file's node. */
  id: string;
  node: TreeNode;
}

export interface DesignFiles {
  manifest: TreeNode | null;
  artboardsFolder: TreeNode | null;
  assetsFolder: TreeNode | null;
  /** Unordered: `orderArtboards` puts them in the panel's order. */
  artboards: ArtboardFile[];
  assets: TreeNode[];
}

/** What tells artboard files their ids: design.json as read, and the ids files already had (by node id). */
export interface ResolveIds {
  manifest?: Pick<DesignManifest, "files"> | null;
  known?: ReadonlyMap<string, string>;
}

/** The design's artboard files, in no order: every `.html` file in artboards/. Files at the design's top (index.html) never are. */
export function artboardNodes(state: TreeState, folderId: string): TreeNode[] {
  const folder = findChild(state, folderId, ARTBOARDS_FOLDER);
  return folder?.kind === "folder" ? childrenOf(state, folder.id).filter((child) => child.kind === "file" && isArtboardFileName(child.name)) : [];
}

export function designFiles(state: TreeState, folderId: string, resolve: ResolveIds = {}): DesignFiles {
  const manifest = findChild(state, folderId, MANIFEST_NAME);
  const artboardsFolder = findChild(state, folderId, ARTBOARDS_FOLDER);
  const assetsFolder = findChild(state, folderId, ASSETS_FOLDER);
  const files = artboardNodes(state, folderId);
  const byNode = new Map(files.map((file) => [file.id, file]));
  const artboards: ArtboardFile[] = resolveArtboardFiles(
    files.map((file) => ({ nodeId: file.id, name: file.name })),
    resolve.manifest ?? {},
    { known: resolve.known },
  ).map((file) => ({ id: file.id, node: byNode.get(file.nodeId)! }));
  const assets = assetsFolder?.kind === "folder" ? childrenOf(state, assetsFolder.id).filter((child) => child.kind === "file") : [];
  return {
    manifest: manifest?.kind === "file" ? manifest : null,
    artboardsFolder: artboardsFolder?.kind === "folder" ? artboardsFolder : null,
    assetsFolder: assetsFolder?.kind === "folder" ? assetsFolder : null,
    artboards,
    assets,
  };
}

/**
 * The Artboards panel's order (contracts/design.md, "design.json"): the manifest's `order`, then
 * the artboards it doesn't list, by name. Ids with no file are skipped.
 */
export function orderArtboards<T extends { id: string }>(artboards: readonly T[], order: readonly string[], nameOf: (artboard: T) => string): T[] {
  const byId = new Map(artboards.map((artboard) => [artboard.id, artboard]));
  const listed: T[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const artboard = byId.get(id);
    if (artboard && !seen.has(id)) {
      listed.push(artboard);
      seen.add(id);
    }
  }
  const rest = artboards
    .filter((artboard) => !seen.has(artboard.id))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: "base" }) || (a.id < b.id ? -1 : 1));
  return [...listed, ...rest];
}

/** The order with an artboard in it: at the place it had, or at the end. */
export function orderWith(order: readonly string[], id: string, at = order.length): string[] {
  const others = order.filter((each) => each !== id);
  return [...others.slice(0, at), id, ...others.slice(at)];
}

/** The brand kit's folder and its tokens.json, if the tree has them. */
export function kitFiles(state: TreeState, kitPath: string): { folder: TreeNode | null; tokens: TreeNode | null } {
  const folder = nodeAtPath(state, kitPath);
  if (!folder || folder.kind !== "folder") return { folder: null, tokens: null };
  const tokens = findChild(state, folder.id, TOKENS_NAME);
  return { folder, tokens: tokens?.kind === "file" ? tokens : null };
}

/** A file inside the kit folder by its path there, such as `fonts/Fraunces-SemiBold.woff2`. */
export function kitFile(state: TreeState, kitFolderId: string, relative: string): TreeNode | null {
  let parentId = kitFolderId;
  let node: TreeNode | undefined;
  const parts = relative.split("/").filter(Boolean);
  if (parts.some((part) => part === "..")) return null;
  for (const part of parts) {
    node = findChild(state, parentId, part);
    if (!node) return null;
    parentId = node.id;
  }
  return node?.kind === "file" ? node : null;
}

/** An artboard id for a new artboard: 8 of `[a-z0-9]`, not one already used. */
export function freeArtboardId(taken: ReadonlySet<string>, newId: (length: number) => string): string {
  for (let tries = 0; tries < 50; tries += 1) {
    const id = newId(8);
    if (!taken.has(id)) return id;
  }
  return newId(8);
}

/** A free asset name: `logo.png`, then `logo 2.png` (contracts/design.md, "design_add_asset"). */
export function freeAssetName(taken: readonly string[], wanted: string): string {
  // Letters, digits, spaces, ".", "_" and "-"; never "/" or "..".
  const clean = wanted.replace(/[^A-Za-z0-9 ._-]/g, "-").replace(/\.{2,}/g, ".").replace(/^\.+/, "").slice(0, 120) || "image";
  const lower = new Set(taken.map((name) => name.toLowerCase()));
  if (!lower.has(clean.toLowerCase())) return clean;
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const extension = dot > 0 ? clean.slice(dot) : "";
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${stem} ${n}${extension}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem} ${Date.now()}${extension}`;
}
