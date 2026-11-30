import { childrenOf, findChild, nodeAtPath, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Where a design's files are (contracts/design.md, "The format"), read from the workspace tree:
 *
 *   social-posts.design/
 *     design.json
 *     artboards/<id>.html
 *     assets/<name>
 *
 * The tree follows the storage change feed, so a new artboard written by an agent or a sync
 * client shows up here without asking.
 */

export const MANIFEST_NAME = "design.json";
export const ARTBOARDS_FOLDER = "artboards";
export const ASSETS_FOLDER = "assets";
export const DEFAULT_KIT_PATH = "/General/Company/brand";
export const TOKENS_NAME = "tokens.json";

const ARTBOARD_FILE = /^(.+)\.html$/i;

export interface ArtboardFile {
  /** The artboard's id: the file name without `.html`. */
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

export function designFiles(state: TreeState, folderId: string): DesignFiles {
  const manifest = findChild(state, folderId, MANIFEST_NAME);
  const artboardsFolder = findChild(state, folderId, ARTBOARDS_FOLDER);
  const assetsFolder = findChild(state, folderId, ASSETS_FOLDER);
  const artboards: ArtboardFile[] = [];
  if (artboardsFolder?.kind === "folder") {
    for (const child of childrenOf(state, artboardsFolder.id)) {
      const match = child.kind === "file" ? ARTBOARD_FILE.exec(child.name) : null;
      if (match) artboards.push({ id: match[1]!, node: child });
    }
  }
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
