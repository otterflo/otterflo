// A design's files in storage (contracts/design.md, "The format", "Marked by design.json"), read
// and written as one person (and agent) with one storage token: the MCP design tools use the run's
// or key's token, REST the caller's own. Framework-free.
import { kitCandidates } from './brand-kit-place.js';
import {
  applyOps,
  ARTBOARDS_FOLDER,
  artboardIdOf,
  ASSETS_FOLDER,
  assetMediaType,
  type BrandKit,
  DEFAULT_BRAND_KIT,
  DESIGN_SUFFIX,
  type DesignManifest,
  type DesignOp,
  DesignOpError,
  emptyManifest,
  freeArtboardFileName,
  isArtboardFileName,
  isAssetName,
  isIndexName,
  isLegacyDesignName,
  isManifestName,
  kindManifest,
  MANIFEST_FILE,
  makeTemplate,
  manifestKind,
  MAX_ARTBOARD_BYTES,
  MAX_ARTBOARD_ELEMENTS,
  MAX_ARTBOARDS,
  MAX_ASSET_BYTES,
  MAX_MANIFEST_BYTES,
  parseArtboard,
  parseManifest,
  parseTokens,
  type ParsedArtboard,
  planArtboardFiles,
  type Removal,
  resolveArtboardFiles,
  rootIdOf,
  sanitizeArtboard,
  serializeManifest,
  TEMPLATES,
  TOKENS_FILE,
  VOICE_FILE,
} from '@otterflo/design';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type DesignKindId, kindNextStep, starterFilesFor, starterMediaType } from './kind-starters.js';

/** A problem with a design, with the HTTP status REST answers it with; the MCP tools answer its message. */
export class DesignError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 503,
    message: string,
  ) {
    super(message);
    this.name = 'DesignError';
  }
}

export const HTML_TYPE = 'text/html; charset=utf-8';
export const JSON_TYPE = 'application/json';
/** How many times a write reads again and applies again after someone else saved first. */
export const CONFLICT_RETRIES = 3;
/** Artboards read at once. */
const READ_CONCURRENCY = 8;
const LIST_LIMIT = 2000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A design: a folder holding design.json, or a legacy `<name>.design` folder. */
export interface DesignRef {
  node: StorageNode;
  path: string;
  /** The folder's name (a legacy design's still ends in `.design`). */
  name: string;
}

/** What a design folder holds, from one listing, with its manifest. */
export interface DesignListing {
  design: DesignRef;
  manifestNode: StorageNode | null;
  /** design.json as read with the listing (an empty one without it). */
  manifest?: DesignManifest;
  manifestVersion?: number | null;
  /** index.html at the design's top, kept by Otterflo: never an artboard. */
  indexNode?: StorageNode | null;
  artboardsFolder: StorageNode | null;
  assetsFolder: StorageNode | null;
  /** Artboard files by id: each `.html` in `artboards/`, its id from design.json's `files` (or its legacy `<id>.html` name). */
  artboards: Map<string, StorageNode>;
  /** Names in `artboards/` that aren't artboards (folders, other files): new artboard files avoid them. */
  otherNames?: string[];
  /** Asset files by name. */
  assets: Map<string, StorageNode>;
}

/** An artboard as read: sanitized, parsed, with its file's version. */
export interface LoadedArtboard {
  id: string;
  node: StorageNode;
  version: number;
  /** Sanitized and serialized. */
  html: string;
  tree: ParsedArtboard;
  /** What the sanitizer would take out of the file as stored. */
  removed: Removal[];
  /** Whether the file as stored differs from `html` (written by hand, by sync, or unsanitized). */
  unclean: boolean;
}

export interface ArtboardWrite {
  artboard: LoadedArtboard;
  created: string[];
  missing: string[];
  removed: Removal[];
  /** True when nothing changed, so nothing was saved. */
  unchanged: boolean;
}

export interface BrandKitRead {
  /** The kit folder's path. */
  folder: string;
  kit: BrandKit | null;
  tokens: StorageNode | null;
  /** Whether `brand.md` is there. */
  voice: boolean;
  /** Why the kit couldn't be read, when it couldn't. */
  problem: string | null;
}

const decoder = new TextDecoder('utf-8', { fatal: false });

/** "/General/a/Social posts" → its parent and name. */
function split(path: string): { parent: string; name: string } {
  const segments = path.split('/').filter(Boolean);
  const name = segments.pop() ?? '';
  return { parent: `/${segments.join('/')}`, name };
}

/**
 * Why the design tools that edit artboards can't work on this design, or null when they can: a
 * CAD model or a circuit board has no artboards (contracts/design.md, "Kinds"), and a kind this
 * build doesn't know is left alone.
 */
export function kindProblem(path: string, manifest: Pick<DesignManifest, 'kind'>): string | null {
  const kind = manifestKind(manifest);
  if (kind === 'ui') return null;
  if (kind === 'cad') return `${path} is a CAD model, not an HTML design: ${kindNextStep('cad', path)}`;
  if (kind === 'pcb') return `${path} is a circuit board, not an HTML design: ${kindNextStep('pcb', path)}`;
  return `${path} is a kind of design this version of Otterflo doesn't know ("${String(manifest.kind)}"): edit its files with write_file.`;
}

/** A workspace path in canonical form, or a DesignError. */
export function cleanPath(input: string): string {
  const raw = input.trim();
  if (raw.includes('\0')) throw new DesignError(400, 'Paths cannot contain NUL characters.');
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') throw new DesignError(400, `Paths cannot contain "${segment}". Use full paths such as /Marketing/Launch posts.`);
    if (Buffer.byteLength(segment) > 255) throw new DesignError(400, `"${segment.slice(0, 40)}…" is longer than 255 bytes.`);
  }
  return `/${segments.join('/')}`;
}

/**
 * A new design's folder name: the name as given (contracts/design.md, "Marked by design.json":
 * design.json makes a folder a design, not its name). A `.design` ending, from before, is dropped.
 */
export function designName(name: string): string {
  const given = name.trim();
  const trimmed = isLegacyDesignName(given) ? given.slice(0, -DESIGN_SUFFIX.length).trimEnd() : given;
  if (!trimmed || trimmed.includes('/') || trimmed === '.' || trimmed === '..') throw new DesignError(400, 'Give the design a name, without "/".');
  if (Buffer.byteLength(trimmed) > 240) throw new DesignError(400, 'That name is too long.');
  return trimmed;
}

/** What `isDesignAt` needs of a storage session. */
interface Resolver {
  resolve(path: string): Promise<StorageNode | null>;
}

/** Who renames an artboard's file: by default the caller; Otterflo's upkeep renames as the author of the file's last change. */
export type Renamer = (node: StorageNode) => Promise<{ rename(nodeId: string, name: string): Promise<StorageNode> }>;

/** How DesignFiles.nameArtboardFiles names files. */
export interface NamingOptions {
  renamer?: Renamer;
  /** Rename this artboard's file alone. */
  only?: string;
  /** Rename legacy `<id>.html` files too: the one-time rename (contracts/design.md, "The one-time rename"). */
  renameLegacy?: boolean;
}

/** What reads the brand kit, when not the design's own storage session: null reads no kit. */
export type KitReader = (folder: string) => Promise<Resolver & Pick<StorageSession, 'list' | 'readContent'> | null>;

/**
 * Whether a folder is a design (contracts/design.md, "Marked by design.json"): it holds a file
 * named design.json (any case), or it is a legacy `<name>.design` folder. One lookup, by path.
 */
export async function isDesignAt(storage: Resolver, node: Pick<StorageNode, 'kind' | 'name' | 'path'>): Promise<boolean> {
  if (node.kind !== 'folder') return false;
  if (isLegacyDesignName(node.name)) return true;
  const manifest = await storage.resolve(`${node.path === '/' ? '' : node.path}/${MANIFEST_FILE}`);
  return manifest?.kind === 'file';
}

/** Whether a path is a design or inside one: the folder itself or any folder above it below the team folder. */
export async function insideDesign(storage: Resolver, path: string): Promise<boolean> {
  const segments = path.split('/').filter(Boolean);
  if (segments.some((segment) => isLegacyDesignName(segment))) return true;
  const prefixes = segments.slice(1).map((_, index) => `/${segments.slice(0, index + 2).join('/')}`);
  const found = await Promise.all(prefixes.map((prefix) => storage.resolve(`${prefix}/${MANIFEST_FILE}`).catch(() => null)));
  return found.some((node) => node?.kind === 'file');
}

/** "logo.png" taken → "logo 2.png", then "logo 3.png". */
export function nextName(name: string, attempt: number): string {
  if (attempt < 2) return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} ${attempt}${name.slice(dot)}` : `${name} ${attempt}`;
}

/** Runs `work` on each item, a few at a time, keeping their order. */
async function inBatches<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await work(items[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, items.length) }, worker));
  return out;
}

const isConflict = (error: unknown) => error instanceof StorageError && error.status === 409;

/** Storage failures in words a person or an agent can act on. */
export function explainStorage(error: unknown, path: string): never {
  if (error instanceof DesignError || error instanceof DesignOpError) throw error;
  if (error instanceof FileTooLargeError) throw new DesignError(413, `${path} is too large.`);
  if (error instanceof StorageError) {
    if (error.unavailable) throw new DesignError(503, 'The storage service is unavailable. Try again in a moment.');
    if (error.status === 403) throw new DesignError(403, `You can't change ${path}.`);
    if (error.status === 404) throw new DesignError(404, `Nothing at ${path}.`);
    if (error.status === 401) throw new DesignError(503, 'Storage access was refused. Try again.');
    if (error.status === 409) throw new DesignError(409, `${path} changed or exists already. Try again.`);
    throw new DesignError(400, `${path}: ${error.message}`);
  }
  throw error;
}

/** A design's files, as one person (and agent) with one storage token. */
export class DesignFiles {
  constructor(readonly storage: StorageSession) {}

  // --- Finding a design ------------------------------------------------------------------

  /** A design by its workspace path or its folder's node id; 404 when the caller can't see one there. */
  async resolve(pathOrNodeId: string): Promise<DesignRef> {
    const byId = UUID.test(pathOrNodeId.trim());
    const path = byId ? pathOrNodeId.trim() : cleanPath(pathOrNodeId);
    const node = await (byId ? this.storage.node(path) : this.storage.resolve(path)).catch((error) => explainStorage(error, path));
    if (!node) {
      throw new DesignError(404, byId ? 'Design not found.' : `No design at ${path}. Use list_files or search_files to find it, or design_create to make one.`);
    }
    if (!(await isDesignAt(this.storage, node).catch((error) => explainStorage(error, node.path)))) {
      throw new DesignError(400, `${node.path} isn't a design: a design is a folder holding design.json.`);
    }
    return { node, path: node.path, name: node.name };
  }

  /**
   * What the design folder holds, and its manifest: each `.html` in `artboards/` is an artboard,
   * its id the one design.json's `files` records for it (else its legacy `<id>.html` name, the id
   * its root claims when design.json lost track of it in a rename, or one made from its node id).
   */
  async list(design: DesignRef): Promise<DesignListing> {
    const listing = await this.storage
      .list({ under: design.node.id, depth: 2, limit: LIST_LIMIT })
      .catch((error) => explainStorage(error, design.path));
    const out: DesignListing = { design, manifestNode: null, indexNode: null, artboardsFolder: null, assetsFolder: null, artboards: new Map(), assets: new Map() };
    const top = listing.nodes.filter((node) => node.parentId === design.node.id);
    out.manifestNode = top.find((node) => node.kind === 'file' && isManifestName(node.name)) ?? null;
    out.indexNode = top.find((node) => node.kind === 'file' && isIndexName(node.name)) ?? null;
    out.artboardsFolder = top.find((node) => node.kind === 'folder' && node.name.toLowerCase() === ARTBOARDS_FOLDER) ?? null;
    out.assetsFolder = top.find((node) => node.kind === 'folder' && node.name.toLowerCase() === ASSETS_FOLDER) ?? null;
    const files: StorageNode[] = [];
    out.otherNames = [];
    for (const node of listing.nodes) {
      if (out.artboardsFolder && node.parentId === out.artboardsFolder.id) {
        if (node.kind === 'file' && isArtboardFileName(node.name)) files.push(node);
        else out.otherNames.push(node.name);
      } else if (node.kind === 'file' && out.assetsFolder && node.parentId === out.assetsFolder.id) {
        out.assets.set(node.name, node);
      }
    }
    const { manifest, version } = await this.readManifest(out);
    out.manifest = manifest;
    out.manifestVersion = version;
    this.resolveIds(out, files, await this.rootIds(files, manifest));
    return out;
  }

  /** Fills `listing.artboards` from its files and manifest. */
  private resolveIds(listing: DesignListing, files: StorageNode[], rootIds?: Map<string, string | null>): void {
    const byNode = new Map(files.map((node) => [node.id, node]));
    const resolved = resolveArtboardFiles(
      files.map((node) => ({ nodeId: node.id, name: node.name })),
      listing.manifest ?? emptyManifest(),
      { rootIds },
    );
    listing.artboards = new Map(resolved.map((file) => [file.id, byNode.get(file.nodeId)!]));
  }

  /**
   * The ids the roots of files design.json doesn't name claim: read only for those (hand-made
   * files, or a rename design.json hasn't caught up with), never for legacy `<id>.html` files.
   */
  private async rootIds(files: StorageNode[], manifest: DesignManifest): Promise<Map<string, string | null> | undefined> {
    const named = new Set(Object.values(manifest.files ?? {}).map((name) => name.toLowerCase()));
    const strays = files.filter((node) => !named.has(node.name.toLowerCase()) && !artboardIdOf(node.name));
    if (!strays.length) return undefined;
    const claims = await inBatches(strays, async (node) => {
      const content = await this.storage.readContent(node.id, undefined, { maxBytes: MAX_ARTBOARD_BYTES }).catch(() => null);
      return [node.id, content ? rootIdOf(decoder.decode(content.bytes)) : null] as const;
    });
    return new Map(claims);
  }

  // --- The manifest ----------------------------------------------------------------------

  /** The manifest, read forgivingly (the one read with the listing, when it was); an empty one when there is no design.json. */
  async readManifest(listing: DesignListing): Promise<{ manifest: DesignManifest; node: StorageNode | null; version: number | null }> {
    const node = listing.manifestNode;
    if (listing.manifest) return { manifest: listing.manifest, node, version: listing.manifestVersion ?? node?.version ?? null };
    if (!node) return { manifest: emptyManifest(), node: null, version: null };
    const content = await this.storage
      .readContent(node.id, undefined, { maxBytes: MAX_MANIFEST_BYTES })
      .catch((error) => (error instanceof FileTooLargeError ? null : explainStorage(error, node.path)));
    if (!content) return { manifest: emptyManifest(), node, version: node.version ?? null };
    return { manifest: parseManifest(decoder.decode(content.bytes)), node, version: content.version ?? node.version ?? null };
  }

  /**
   * Changes design.json: `change` gets the manifest as it is now and answers the new one. On a
   * conflict it reads again and applies again (so a write merges onto the latest), up to 3 times.
   */
  async updateManifest(design: DesignRef, change: (manifest: DesignManifest) => DesignManifest): Promise<{ manifest: DesignManifest; node: StorageNode }> {
    const path = `${design.path}/${MANIFEST_FILE}`;
    for (let attempt = 0; ; attempt++) {
      const node = await this.storage.resolve(path).catch((error) => explainStorage(error, path));
      const current = node ? await this.readManifest({ manifestNode: node } as DesignListing) : { manifest: emptyManifest(), version: null };
      const manifest = change(structuredClone(current.manifest));
      const bytes = Buffer.from(serializeManifest(manifest), 'utf8');
      if (bytes.length > MAX_MANIFEST_BYTES) throw new DesignError(413, `${MANIFEST_FILE} would be larger than ${MAX_MANIFEST_BYTES / 1024} KB.`);
      try {
        const saved = node
          ? await this.storage.saveContent(node.id, current.version ?? node.version ?? 1, bytes, JSON_TYPE)
          : await this.storage.createFile(design.node.id, MANIFEST_FILE, bytes, JSON_TYPE);
        return { manifest, node: saved.node };
      } catch (error) {
        if (isConflict(error) && attempt < CONFLICT_RETRIES) continue;
        if (isConflict(error)) throw new DesignError(409, `${MANIFEST_FILE} kept changing while it was saved. Try again.`);
        explainStorage(error, path);
      }
    }
  }

  // --- Artboards -------------------------------------------------------------------------

  /** One artboard file, read and sanitized (its id is its file name, whatever the root says). */
  async readArtboard(id: string, node: StorageNode): Promise<LoadedArtboard> {
    const content = await this.storage
      .readContent(node.id, undefined, { maxBytes: MAX_ARTBOARD_BYTES })
      .catch((error) => explainStorage(error, node.path));
    const raw = decoder.decode(content.bytes);
    const { html, removed } = sanitizeArtboard(raw, { id });
    return {
      id,
      node,
      version: content.version ?? node.version ?? 1,
      html,
      tree: parseArtboard(html, { id }),
      removed,
      unclean: html !== raw,
    };
  }

  /** Every artboard, in the Artboards panel's order: the manifest's, then the rest by name. */
  async readArtboards(listing: DesignListing, manifest: DesignManifest): Promise<LoadedArtboard[]> {
    const loaded = await inBatches([...listing.artboards.entries()], ([id, node]) => this.readArtboard(id, node));
    return orderArtboards(loaded, manifest);
  }

  /**
   * An artboard by its id, or its name (any case) when only one artboard has that name. Reads
   * only that file when given an id.
   */
  async findArtboard(listing: DesignListing, ref: string): Promise<LoadedArtboard> {
    const wanted = ref.trim();
    const byId = listing.artboards.get(wanted);
    if (byId) return this.readArtboard(wanted, byId);
    const all = await inBatches([...listing.artboards.entries()], ([id, node]) => this.readArtboard(id, node));
    const named = all.filter((artboard) => (artboard.tree.name ?? '').toLowerCase() === wanted.toLowerCase());
    if (named.length === 1) return named[0]!;
    if (named.length > 1) {
      throw new DesignError(400, `${named.length} artboards are named "${wanted}". Use the id of the one you mean: ${named.map((a) => a.id).join(', ')}.`);
    }
    throw new DesignError(404, `No artboard "${wanted}" in ${listing.design.name}. design_get_info lists its artboards.`);
  }

  /**
   * Applies operations to an artboard and saves it with the version read. On a conflict it reads
   * again and applies again, up to 3 times. `ops` may be a function of the artboard as read, so
   * operations can depend on it.
   */
  async writeArtboard(id: string, node: StorageNode, ops: DesignOp[] | ((current: LoadedArtboard) => DesignOp[])): Promise<ArtboardWrite> {
    for (let attempt = 0; ; attempt++) {
      const latest = (await this.storage.node(node.id).catch((error) => explainStorage(error, node.path))) ?? null;
      if (!latest) throw new DesignError(404, `The artboard ${id} was deleted.`);
      const current = await this.readArtboard(id, latest);
      const list = typeof ops === 'function' ? ops(current) : ops;
      const result = applyOps(current.html, list, { id });
      const bytes = Buffer.from(result.html, 'utf8');
      if (bytes.length > MAX_ARTBOARD_BYTES) throw new DesignError(413, `The artboard would be larger than 1 MiB. Make it simpler, or split it into more artboards.`);
      const tree = parseArtboard(result.html, { id });
      if (tree.elementCount > MAX_ARTBOARD_ELEMENTS) {
        throw new DesignError(413, `The artboard would hold ${tree.elementCount} elements; the most is ${MAX_ARTBOARD_ELEMENTS}.`);
      }
      const unchanged = result.html === current.html && !current.unclean;
      if (unchanged) {
        return { artboard: current, created: result.created, missing: result.missing, removed: result.removed, unchanged: true };
      }
      try {
        const saved = await this.storage.saveContent(latest.id, current.version, bytes, HTML_TYPE);
        const artboard: LoadedArtboard = { id, node: saved.node, version: saved.version.version, html: result.html, tree, removed: [], unclean: false };
        return { artboard, created: result.created, missing: result.missing, removed: result.removed, unchanged: false };
      } catch (error) {
        if (isConflict(error) && attempt < CONFLICT_RETRIES) continue;
        if (isConflict(error)) throw new DesignError(409, `The artboard ${id} kept changing while it was saved (${CONFLICT_RETRIES + 1} tries). Read it again and retry.`);
        explainStorage(error, node.path);
      }
    }
  }

  /** The `artboards/` folder, made when missing. */
  private async artboardsFolder(listing: DesignListing): Promise<StorageNode> {
    if (listing.artboardsFolder) return listing.artboardsFolder;
    listing.artboardsFolder = await this.subfolder(listing.design, ARTBOARDS_FOLDER);
    return listing.artboardsFolder;
  }

  private async subfolder(design: DesignRef, name: string): Promise<StorageNode> {
    const path = `${design.path}/${name}`;
    try {
      return await this.storage.createFolder(design.node.id, name);
    } catch (error) {
      if (isConflict(error)) {
        const raced = await this.storage.resolve(path).catch(() => null);
        if (raced?.kind === 'folder') return raced;
      }
      explainStorage(error, path);
    }
  }

  /** Names in `artboards/` now: artboard files and anything else there. */
  private namesIn(listing: DesignListing): string[] {
    return [...[...listing.artboards.values()].map((node) => node.name), ...(listing.otherNames ?? [])];
  }

  /**
   * A new artboard file, with sanitized HTML whose root has its id, named after the artboard
   * (`instagram-post.html`, then `instagram-post-2.html`). Record `fileName` in design.json's
   * `files` with the artboard's place in `order`.
   */
  async createArtboard(listing: DesignListing, id: string, html: string): Promise<{ artboard: LoadedArtboard; removed: Removal[]; fileName: string }> {
    if (listing.artboards.size >= MAX_ARTBOARDS) throw new DesignError(413, `A design holds at most ${MAX_ARTBOARDS} artboards.`);
    const { html: clean, removed } = sanitizeArtboard(html, { id, ids: 'fresh' });
    const tree = parseArtboard(clean, { id });
    if (tree.elementCount > MAX_ARTBOARD_ELEMENTS) throw new DesignError(413, `An artboard holds at most ${MAX_ARTBOARD_ELEMENTS} elements.`);
    const bytes = Buffer.from(clean, 'utf8');
    if (bytes.length > MAX_ARTBOARD_BYTES) throw new DesignError(413, 'An artboard is at most 1 MiB.');
    const folder = await this.artboardsFolder(listing);
    const taken = this.namesIn(listing);
    for (let attempt = 0; ; attempt++) {
      const fileName = freeArtboardFileName(tree.name, taken);
      try {
        const created = await this.storage.createFile(folder.id, fileName, bytes, HTML_TYPE);
        listing.artboards.set(id, created.node);
        return { artboard: { id, node: created.node, version: created.version.version, html: clean, tree, removed: [], unclean: false }, removed, fileName };
      } catch (error) {
        // Someone made a file of that name a moment ago: the next number.
        if (isConflict(error) && attempt < 20) {
          taken.push(fileName);
          continue;
        }
        explainStorage(error, `${listing.design.path}/${ARTBOARDS_FOLDER}/${fileName}`);
      }
    }
  }

  /** Deletes (softly) an artboard's file. */
  async deleteArtboard(listing: DesignListing, id: string): Promise<StorageNode> {
    const node = listing.artboards.get(id);
    if (!node) throw new DesignError(404, `No artboard ${id}.`);
    await this.storage.remove(node.id).catch((error) => explainStorage(error, node.path));
    listing.artboards.delete(id);
    return node;
  }

  /**
   * Makes design.json when the design has none (a legacy `.design` folder from before may not), so
   * the folder stays a design whatever its name. Needs to list and write, not to read. Answers the
   * file made, or null when there was one already.
   */
  async ensureManifest(design: DesignRef): Promise<StorageNode | null> {
    try {
      return (await this.storage.createFile(design.node.id, MANIFEST_FILE, Buffer.from(serializeManifest(emptyManifest()), 'utf8'), JSON_TYPE)).node;
    } catch (error) {
      if (isConflict(error)) return null;
      explainStorage(error, `${design.path}/${MANIFEST_FILE}`);
    }
  }

  /**
   * Names each artboard's file after its artboard and records every file in design.json's `files`
   * (contracts/design.md, "Marked by design.json"): a file is renamed when its artboard is, a
   * hand-made file gets its id recorded, and a legacy `<id>.html` keeps its name. Writes only what
   * changed; with `only`, renames that artboard's file alone. Answers the files renamed and
   * design.json's node when it was written.
   */
  async nameArtboardFiles(
    listing: DesignListing,
    artboards: LoadedArtboard[],
    options: NamingOptions = {},
  ): Promise<{ renamed: StorageNode[]; manifestNode: StorageNode | null }> {
    const { renamer, only, renameLegacy } = options;
    const plan = planArtboardFiles(
      artboards.map((artboard) => ({ id: artboard.id, fileName: artboard.node.name, name: artboard.tree.name })),
      listing.otherNames ?? [],
      { renameLegacy },
    );
    const renamed: StorageNode[] = [];
    for (const rename of plan.renames) {
      const node = listing.artboards.get(rename.id);
      if (!node) continue;
      if (only && rename.id !== only) {
        plan.files[rename.id] = node.name;
        continue;
      }
      try {
        const moved = await (renamer ? await renamer(node) : this.storage).rename(node.id, rename.to);
        listing.artboards.set(rename.id, moved);
        renamed.push(moved);
      } catch (error) {
        // Taken a moment ago, or the file is gone: the next change tries again.
        if (error instanceof StorageError && (error.status === 409 || error.status === 404)) {
          plan.files[rename.id] = node.name;
          continue;
        }
        explainStorage(error, node.path);
      }
    }
    const recorded = listing.manifest?.files ?? {};
    // A legacy design whose files are all `<id>.html` needs no `files` until the one-time rename.
    const stale = Object.entries(plan.files).some(([id, name]) => recorded[id] !== name && !(recorded[id] === undefined && artboardIdOf(name) === id));
    if (!stale) return { renamed, manifestNode: null };
    const saved = await this.updateManifest(listing.design, (current) => ({ ...current, files: { ...current.files, ...plan.files } }));
    listing.manifest = saved.manifest;
    listing.manifestNode = saved.node;
    listing.manifestVersion = saved.node.version ?? null;
    return { renamed, manifestNode: saved.node };
  }

  // --- Assets ----------------------------------------------------------------------------

  /** Adds an image to `assets/`; a name in use gets " 2" (then " 3"…). Answers the name it got. */
  async addAsset(listing: DesignListing, name: string, bytes: Buffer): Promise<{ name: string; node: StorageNode }> {
    if (!isAssetName(name)) {
      throw new DesignError(400, 'Asset names are 1 to 128 letters, digits, spaces, ".", "_" and "-", without "/" or "..".');
    }
    const mediaType = assetMediaType(name);
    if (!mediaType) throw new DesignError(400, 'Assets are PNG, JPEG, GIF, WebP or SVG: name the file with one of those extensions.');
    if (bytes.length > MAX_ASSET_BYTES) throw new DesignError(413, 'An asset is at most 20 MiB.');
    if (!bytes.length) throw new DesignError(400, 'The asset is empty.');
    if (!listing.assetsFolder) listing.assetsFolder = await this.subfolder(listing.design, ASSETS_FOLDER);
    const folder = listing.assetsFolder;
    const taken = new Set([...listing.assets.keys()].map((n) => n.toLowerCase()));
    for (let attempt = 1; attempt < 100; attempt++) {
      const candidate = nextName(name, attempt);
      if (taken.has(candidate.toLowerCase()) || !isAssetName(candidate)) continue;
      try {
        const created = await this.storage.createFile(folder.id, candidate, bytes, mediaType);
        listing.assets.set(candidate, created.node);
        return { name: candidate, node: created.node };
      } catch (error) {
        if (isConflict(error)) {
          taken.add(candidate.toLowerCase());
          continue;
        }
        explainStorage(error, `${listing.design.path}/${ASSETS_FOLDER}/${candidate}`);
      }
    }
    throw new DesignError(409, `Too many assets are named like ${name}. Pick another name.`);
  }

  /** An asset's bytes. */
  async readAsset(listing: DesignListing, name: string): Promise<{ bytes: Buffer; mediaType: string | null; node: StorageNode }> {
    const node = listing.assets.get(name);
    if (!node) throw new DesignError(404, `No asset "${name}" in ${listing.design.name}.`);
    const content = await this.storage.readContent(node.id, undefined, { maxBytes: MAX_ASSET_BYTES }).catch((error) => explainStorage(error, node.path));
    return { bytes: content.bytes, mediaType: content.mediaType ?? assetMediaType(name), node };
  }

  /** A workspace file's bytes (an image to copy in as an asset), at most `maxBytes`. */
  async readFile(path: string, maxBytes = MAX_ASSET_BYTES): Promise<{ bytes: Buffer; node: StorageNode }> {
    const clean = cleanPath(path);
    const node = await this.storage.resolve(clean).catch((error) => explainStorage(error, clean));
    if (!node) throw new DesignError(404, `No file at ${clean}.`);
    if (node.kind !== 'file') throw new DesignError(400, `${node.path} is a folder.`);
    const content = await this.storage
      .readContent(node.id, undefined, { maxBytes })
      .catch((error) => (error instanceof FileTooLargeError ? explainStorage(new DesignError(413, `${node.path} is larger than ${maxBytes / 1024 / 1024} MiB.`), clean) : explainStorage(error, clean)));
    return { bytes: content.bytes, node };
  }

  // --- The brand kit ---------------------------------------------------------------------

  /** The kit folder a manifest names, or the default. */
  static kitFolder(manifest: DesignManifest | null): string {
    return typeof manifest?.brandKit === 'string' && manifest.brandKit.startsWith('/') ? manifest.brandKit : DEFAULT_BRAND_KIT;
  }

  /**
   * The brand kit: its tokens.json and whether brand.md is there. A kit the caller can't reach (a
   * task run kept to another team's folder) or without tokens.json reads as no kit, with why.
   * `reader` reads it instead of the caller (Otterflo's own files: DesignIndexService).
   */
  async readKit(manifest: DesignManifest | null, reader?: KitReader): Promise<BrandKitRead> {
    const folder = DesignFiles.kitFolder(manifest);
    const out: BrandKitRead = { folder, kit: null, tokens: null, voice: false, problem: null };
    const storage = reader ? await reader(folder) : this.storage;
    if (!storage) return { ...out, problem: `The brand kit at ${folder} isn't read for this design's own files.` };
    let listing;
    try {
      const node = await storage.resolve(folder);
      if (!node || node.kind !== 'folder') return { ...out, problem: `No brand kit folder at ${folder} that you can see.` };
      listing = await storage.list({ under: node.id, depth: 1, limit: 500 });
    } catch (error) {
      if (error instanceof StorageError && !error.unavailable) return { ...out, problem: `The brand kit at ${folder} can't be read here.` };
      explainStorage(error, folder);
    }
    out.voice = listing.nodes.some((node) => node.kind === 'file' && node.name === VOICE_FILE);
    const tokens = listing.nodes.find((node) => node.kind === 'file' && node.name === TOKENS_FILE) ?? null;
    if (!tokens) return { ...out, problem: `${folder} has no ${TOKENS_FILE} yet.` };
    out.tokens = tokens;
    const content = await storage.readContent(tokens.id, undefined, { maxBytes: MAX_MANIFEST_BYTES }).catch(() => null);
    out.kit = content ? parseTokens(decoder.decode(content.bytes)) : null;
    if (!out.kit) out.problem = `${folder}/${TOKENS_FILE} isn't readable JSON.`;
    return out;
  }

  /** A file inside the kit folder (a font, a logo), at most `maxBytes`. */
  async readKitFile(folder: string, file: string, maxBytes = MAX_ASSET_BYTES): Promise<Buffer | null> {
    const path = cleanPath(`${folder}/${file}`);
    if (!path.startsWith(`${cleanPath(folder)}/`)) return null;
    try {
      const node = await this.storage.resolve(path);
      if (!node || node.kind !== 'file') return null;
      return (await this.storage.readContent(node.id, undefined, { maxBytes })).bytes;
    } catch {
      return null;
    }
  }

  // --- Making a design -------------------------------------------------------------------

  /**
   * Makes the folder `<name>` in `folder` with its manifest (which makes it a design) and the
   * template's artboards, named after them (none without a template). `createFolders` makes
   * missing folders below the team folder, as write_file does; otherwise the folder must exist. A
   * name in use, by a design or by any other folder or file, is 409.
   */
  async createDesign(input: { folder: string; name: string; template?: string | null; kind?: 'ui' | DesignKindId; createFolders?: boolean }): Promise<{
    design: DesignRef;
    kind: 'ui' | DesignKindId;
    artboards: LoadedArtboard[];
    manifestNode: StorageNode;
    /** The brand kit (null for a CAD model or a circuit board, which don't use one). */
    kit: BrandKitRead | null;
    /** A CAD model's or circuit board's starter files, besides design.json. */
    files: Array<{ name: string; node: StorageNode }>;
  }> {
    const name = designName(input.name);
    const kind = input.kind ?? 'ui';
    if (kind !== 'ui' && kind !== 'cad' && kind !== 'pcb') throw new DesignError(400, `No kind "${String(kind)}". Kinds: ui, cad, pcb.`);
    if (kind !== 'ui' && input.template) {
      throw new DesignError(400, `Templates are for HTML designs. A ${kind === 'cad' ? 'CAD model' : 'circuit board'} starts from its own files: leave template out.`);
    }
    if (input.template && !TEMPLATES.some((t) => t.id === input.template)) {
      throw new DesignError(400, `No template "${input.template}". Templates: ${TEMPLATES.map((t) => t.id).join(', ')}.`);
    }
    const folderPath = cleanPath(input.folder);
    if (folderPath === '/') throw new DesignError(400, 'Make the design inside a team folder, for example /Marketing.');
    const parent = await this.folder(folderPath, input.createFolders ?? false);
    const path = `${parent.path}/${name}`;
    const existing = await this.storage.resolve(path).catch((error) => explainStorage(error, path));
    if (existing) {
      const what = existing.kind === 'file' ? 'a file' : (await isDesignAt(this.storage, existing).catch(() => false)) ? 'a design' : 'a folder';
      throw new DesignError(409, `${existing.path} already exists (${what}). Pick another name.`);
    }

    if (kind !== 'ui') return this.createKindDesign(parent, path, name, kind);

    // The kit of where it's made: a `brand` kit in its project or teamspace, else the workspace's own.
    const kitFolder = await this.nearestKit(parent.path);
    const kitChoice = kitFolder && kitFolder !== DEFAULT_BRAND_KIT ? { brandKit: kitFolder } : {};
    const kit = await this.readKit(kitFolder ? { ...emptyManifest(), brandKit: kitFolder } : null);
    let node: StorageNode;
    try {
      node = await this.storage.createFolder(parent.id, name);
    } catch (error) {
      if (isConflict(error)) throw new DesignError(409, `${path} already exists. Pick another name.`);
      explainStorage(error, path);
    }
    const design: DesignRef = { node, path: node.path, name: node.name };
    const listing: DesignListing = { design, manifestNode: null, artboardsFolder: null, assetsFolder: null, artboards: new Map(), assets: new Map(), otherNames: [] };

    // The manifest first: it is what makes the folder a design, for anyone listing it meanwhile.
    const template = { ...(input.template ? { template: input.template } : {}), ...kitChoice };
    const first = await this.storage
      .createFile(node.id, MANIFEST_FILE, Buffer.from(serializeManifest({ ...emptyManifest(), ...template }), 'utf8'), JSON_TYPE)
      .catch((error) => explainStorage(error, `${path}/${MANIFEST_FILE}`));
    const made = input.template ? makeTemplate(input.template, kit.kit) : { artboards: [], assets: [] };
    // The kit's logo first, so the artboards that show it find it.
    for (const asset of made.assets) {
      const bytes = await this.readKitFile(kit.folder, asset.kitFile);
      if (bytes) await this.addAsset(listing, asset.name, bytes).catch(() => undefined);
    }
    const artboards: LoadedArtboard[] = [];
    const files: Record<string, string> = {};
    for (const artboard of made.artboards) {
      const created = await this.createArtboard(listing, artboard.id, artboard.html);
      artboards.push(created.artboard);
      files[artboard.id] = created.fileName;
    }
    if (!artboards.length) return { design, kind, artboards, manifestNode: first.node, kit, files: [] };
    const manifest: DesignManifest = { ...emptyManifest(), order: artboards.map((a) => a.id), files, ...template };
    const saved = await this.storage
      .saveContent(first.node.id, first.version.version, Buffer.from(serializeManifest(manifest), 'utf8'), JSON_TYPE)
      .catch((error) => explainStorage(error, `${path}/${MANIFEST_FILE}`));
    return { design, kind, artboards, manifestNode: saved.node, kit, files: [] };
  }

  /**
   * A CAD model or a circuit board (contracts/design.md, "Kinds"): the folder, its design.json
   * (`{ "kind": "cad", "units": "mm" }`, first, as it marks the folder), then the kind's starter
   * files. Written as files only: nothing here runs them.
   */
  private async createKindDesign(parent: StorageNode, path: string, name: string, kind: DesignKindId) {
    let node: StorageNode;
    try {
      node = await this.storage.createFolder(parent.id, name);
    } catch (error) {
      if (isConflict(error)) throw new DesignError(409, `${path} already exists. Pick another name.`);
      explainStorage(error, path);
    }
    const design: DesignRef = { node, path: node.path, name: node.name };
    const first = await this.storage
      .createFile(node.id, MANIFEST_FILE, Buffer.from(serializeManifest(kindManifest(kind)), 'utf8'), JSON_TYPE)
      .catch((error) => explainStorage(error, `${path}/${MANIFEST_FILE}`));
    const files: Array<{ name: string; node: StorageNode }> = [];
    for (const [file, text] of starterFilesFor(kind, name)) {
      const made = await this.storage.createFile(node.id, file, Buffer.from(text, 'utf8'), starterMediaType(file)).catch((error) => explainStorage(error, `${path}/${file}`));
      files.push({ name: file, node: made.node });
    }
    return { design, kind, artboards: [] as LoadedArtboard[], manifestNode: first.node, kit: null, files };
  }

  /** The nearest brand kit above `folderPath` (./brand-kit-place.ts), or null for the workspace's own. */
  private async nearestKit(folderPath: string): Promise<string | null> {
    for (const candidate of kitCandidates(folderPath)) {
      const tokens = await this.storage.resolve(`${candidate}/${TOKENS_FILE}`).catch(() => null);
      if (tokens?.kind === 'file') return candidate;
    }
    return null;
  }

  /** The folder at `path`; with `create`, missing folders below the team folder are made. */
  private async folder(path: string, create: boolean): Promise<StorageNode> {
    const node = await this.storage.resolve(path).catch((error) => explainStorage(error, path));
    if (node) {
      if (node.kind !== 'folder') throw new DesignError(400, `${node.path} is a file, not a folder.`);
      if (await insideDesign(this.storage, node.path).catch(() => false)) throw new DesignError(400, `${node.path} is a design or inside one: make the new one beside it.`);
      return node;
    }
    const { parent, name } = split(path);
    if (!create || parent === '/') throw new DesignError(404, `No folder at ${path} that you can see.`);
    const above = await this.folder(parent, create);
    try {
      return await this.storage.createFolder(above.id, name);
    } catch (error) {
      if (isConflict(error)) {
        const raced = await this.storage.resolve(path).catch(() => null);
        if (raced?.kind === 'folder') return raced;
      }
      explainStorage(error, path);
    }
  }
}

/** Artboards in the Artboards panel's order: those `order` lists first, then the rest by name, then id. */
export function orderArtboards<T extends { id: string; tree: { name: string | null } }>(artboards: T[], manifest: DesignManifest): T[] {
  const position = new Map(manifest.order.map((id, index) => [id, index]));
  return [...artboards].sort((a, b) => {
    const pa = position.get(a.id);
    const pb = position.get(b.id);
    if (pa !== undefined || pb !== undefined) return (pa ?? Infinity) - (pb ?? Infinity);
    const byName = (a.tree.name ?? '').localeCompare(b.tree.name ?? '', 'en', { sensitivity: 'base' });
    return byName || a.id.localeCompare(b.id);
  });
}
