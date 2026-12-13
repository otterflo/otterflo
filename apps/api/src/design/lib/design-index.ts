// Keeping a design's own files current (contracts/design.md, "Marked by design.json"): artboard
// files named after their artboards, design.json's `files`, and index.html, every artboard side by
// side. Otterflo does it after every change it makes or hears of (DesignIndexService), at most once
// every 2 seconds per design. Framework-free.
import { ARTBOARDS_FOLDER, ASSETS_FOLDER, brandCss, designDisplayName, designIndexHtml, INDEX_FILE, isIndexName, isLegacyDesignName, isManifestName, manifestKind } from '@otterflo/design';
import { readIcon } from '../../item-icons/lib/icon-value.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import {
  CONFLICT_RETRIES,
  type DesignFiles,
  type DesignListing,
  type DesignRef,
  explainStorage,
  HTML_TYPE,
  type KitReader,
  type LoadedArtboard,
  type Renamer,
} from './design-files.js';

/** At most one refresh of a design this often. */
export const INDEX_DEBOUNCE_MS = 2_000;
/** index.html larger than this isn't written: a design of 100 large artboards. */
export const MAX_INDEX_BYTES = 64 * 1024 * 1024;

/** What a storage change event says, as far as designs care (contracts/change-events.md). */
export interface DesignChange {
  path: string;
  nodeKind: 'file' | 'folder';
  kind: string;
}

const segmentsOf = (path: string) => path.split('/').filter(Boolean);
const join = (segments: string[]) => `/${segments.join('/')}`;

/**
 * The legacy designs among `nodes` (contracts/design.md, "The one-time rename"): folders below a
 * team folder still named `<name>.design`, not inside another one, by path.
 */
export function legacyDesignFolders<T extends { kind: string; name: string; path: string }>(nodes: readonly T[]): T[] {
  return nodes
    .filter((node) => node.kind === 'folder' && isLegacyDesignName(node.name) && segmentsOf(node.path).length >= 2)
    .filter((node) => !segmentsOf(node.path).slice(0, -1).some((segment) => isLegacyDesignName(segment)))
    .sort((a, b) => (a.path.toLowerCase() < b.path.toLowerCase() ? -1 : a.path.toLowerCase() > b.path.toLowerCase() ? 1 : 0));
}

/**
 * The design folder a change may touch, by path (it is checked when the design is read), or null:
 * a file in `artboards/` or `assets/`, design.json or index.html at a folder's top, those folders
 * themselves, and a folder renamed or moved (it may be a design, whose name index.html shows).
 */
export function designPathOfChange(change: DesignChange): string | null {
  const segments = segmentsOf(change.path);
  const name = segments.at(-1)?.toLowerCase() ?? '';
  const parent = segments.at(-2)?.toLowerCase() ?? '';
  if (change.nodeKind === 'file') {
    if ((parent === ARTBOARDS_FOLDER || parent === ASSETS_FOLDER) && segments.length >= 4) return join(segments.slice(0, -2));
    if ((isManifestName(name) || isIndexName(name)) && segments.length >= 3) return join(segments.slice(0, -1));
    return null;
  }
  if ((name === ARTBOARDS_FOLDER || name === ASSETS_FOLDER) && segments.length >= 3) return join(segments.slice(0, -1));
  if ((change.kind === 'rename' || change.kind === 'move') && segments.length >= 2) return join(segments);
  return null;
}

const URL_SAFE = (segment: string) => encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** `to` (a workspace path) relative to the folder `from`, as a URL: `../../General/Company/brand/fonts/Display.woff2`. */
export function relativeUrl(from: string, to: string): string {
  const a = segmentsOf(from);
  const b = segmentsOf(to);
  let common = 0;
  while (common < a.length && common < b.length - 1 && a[common] === b[common]) common++;
  return [...Array<string>(a.length - common).fill('..'), ...b.slice(common).map(URL_SAFE)].join('/');
}

/** The design's index.html as it should be now: its artboards in order, with the brand kit's variables and fonts. */
export async function indexPage(files: DesignFiles, listing: DesignListing, artboards: LoadedArtboard[], kitReader?: KitReader): Promise<string> {
  const kit = await files.readKit(listing.manifest ?? null, kitReader);
  const css = kit.kit ? brandCss(kit.kit, { fontUrl: (file) => relativeUrl(listing.design.path, `${kit.folder}/${file}`) }) : '';
  return designIndexHtml({
    title: designDisplayName(listing.design.name),
    css,
    artboards: artboards.map((artboard) => ({
      id: artboard.id,
      name: artboard.tree.name,
      html: artboard.html,
      width: artboard.tree.width,
      height: artboard.tree.height,
    })),
  });
}

/** Writes index.html when its text differs. Answers the node written, or null when nothing changed. */
export async function writeIndex(files: DesignFiles, listing: DesignListing, html: string): Promise<StorageNode | null> {
  const bytes = Buffer.from(html, 'utf8');
  if (bytes.length > MAX_INDEX_BYTES) return null;
  const path = `${listing.design.path}/${INDEX_FILE}`;
  let node = listing.indexNode ?? null;
  for (let attempt = 0; ; attempt++) {
    try {
      if (!node) return (await files.storage.createFile(listing.design.node.id, INDEX_FILE, bytes, HTML_TYPE)).node;
      const current = await files.storage.readContent(node.id, undefined, { maxBytes: MAX_INDEX_BYTES }).catch(() => null);
      if (current && current.bytes.equals(bytes)) return null;
      return (await files.storage.saveContent(node.id, current?.version ?? node.version ?? 1, bytes, HTML_TYPE)).node;
    } catch (error) {
      // Written by someone else a moment ago (another API instance): read it again and compare.
      if (error instanceof StorageError && error.status === 409 && attempt < CONFLICT_RETRIES) {
        node = await files.storage.resolve(path).catch(() => null);
        continue;
      }
      explainStorage(error, path);
    }
  }
}

export interface Refreshed {
  design: DesignRef;
  /** Artboard files renamed after their artboards. */
  renamed: StorageNode[];
  /** design.json, when its `files` was written. */
  manifest: StorageNode | null;
  /** index.html, when it was written. */
  index: StorageNode | null;
  /** design.json's `icon` (contracts/icons-and-design-links.md), or null. */
  icon: string | null;
}

export interface RefreshOptions {
  /** Who renames artboard files (default: `files`' own session). */
  renamer?: Renamer;
  /** Rename legacy `<id>.html` files too: the one-time rename. */
  renameLegacy?: boolean;
  /** Who reads the brand kit for index.html (default: `files`' own session). */
  kitReader?: KitReader;
}

/**
 * Brings a design's own files up to date: artboard files named after their artboards (renamed by
 * `renamer`, so a rename keeps the author of the artboard's last change), design.json's `files`,
 * and index.html, each with `files`' session. Writes only what changed. Throws DesignError when
 * `ref` isn't a design.
 */
export async function refreshDesign(files: DesignFiles, ref: string, options: RefreshOptions = {}): Promise<Refreshed> {
  const design = await files.resolve(ref);
  const listing = await files.list(design);
  // A CAD model or a circuit board has no artboards and no index.html (contracts/design.md, "Kinds"): nothing of Otterflo's to keep.
  if (manifestKind(listing.manifest) !== 'ui') return { design, renamed: [], manifest: null, index: null, icon: readIcon(listing.manifest?.icon) };
  const artboards = await files.readArtboards(listing, listing.manifest!);
  const named = await files.nameArtboardFiles(listing, artboards, { renamer: options.renamer, renameLegacy: options.renameLegacy });
  const index = await writeIndex(files, listing, await indexPage(files, listing, artboards, options.kitReader));
  return { design, renamed: named.renamed, manifest: named.manifestNode, index, icon: readIcon(listing.manifest?.icon) };
}

/** Grants Otterflo's own tokens, one team folder each (SystemStorageService). */
export interface SystemTokens {
  teamFolder(workspaceId: string, rootId: string): Promise<{ rootId: string; isGeneral: boolean } | null>;
  teamFolderNamed(workspaceId: string, name: string): Promise<{ rootId: string; isGeneral: boolean } | null>;
  forTeamFolder(workspaceId: string, rootId: string, actions: Array<'list' | 'read' | 'write'>): Promise<StorageSession | null>;
}

/**
 * The brand kit, read by Otterflo for a design's own files (index.html): only a kit in the
 * design's own team folder or in General, which every member reads, so index.html never shows
 * what the design's readers can't see. A token that lists and reads that one team folder.
 */
export function systemKitReader(system: SystemTokens, workspaceId: string, designRootId: string): KitReader {
  return async (folder) => {
    const team = await system.teamFolderNamed(workspaceId, folder.split('/').filter(Boolean)[0] ?? '');
    if (!team || (team.rootId !== designRootId && !team.isGeneral)) return null;
    return system.forTeamFolder(workspaceId, team.rootId, ['list', 'read']);
  };
}
