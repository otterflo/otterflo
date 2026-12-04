// Artboard files named after their artboards (contracts/design.md, "Marked by design.json"):
// `artboards/instagram-post.html`, then `instagram-post-2.html`. The ids stay the identity, in
// design.json's `order` and `files: { <id>: "<file name>" }`, so links, bindings and comments
// don't change when a file is renamed. Files written as `<id>.html` before keep reading.
import { isArtboardId, stableId } from "./ids.js";
import { artboardIdOf, legacyArtboardFileName } from "./limits.js";
import type { DesignManifest } from "./types.js";

const HTML = /\.html$/i;
/** The longest slug a file name gets, before `-2` and `.html`. */
const MAX_SLUG = 60;

const lower = (name: string) => name.normalize("NFC").toLowerCase();

/** Whether a file in `artboards/` is an artboard: an `.html` file, with something before the ending. */
export function isArtboardFileName(name: string): boolean {
  return HTML.test(name) && name.length > 5 && !name.startsWith(".") && !name.includes("/");
}

/**
 * The slug of an artboard's name, for its file: "Instagram post" → "instagram-post". Letters and
 * digits only (accents dropped), joined by dashes, at most 60 characters; "artboard" when nothing
 * is left.
 */
export function artboardSlug(name: string | null | undefined): string {
  const plain = (name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  const trimmed = trimDashes(plain);
  if (!trimmed) return "artboard";
  if (trimmed.length <= MAX_SLUG) return trimmed;
  const cut = trimmed.slice(0, MAX_SLUG);
  const dash = cut.lastIndexOf("-");
  return trimDashes(dash > MAX_SLUG / 2 ? cut.slice(0, dash) : cut);
}

/** `text` without dashes at either end. A loop, not a regex: `/-+$/` is slow on long runs of dashes. */
function trimDashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === "-") start++;
  while (end > start && text[end - 1] === "-") end--;
  return text.slice(start, end);
}

/** `<slug>.html`, or `<slug>-<n>.html` from the second. */
export const artboardFileNameOf = (slug: string, n = 1) => (n < 2 ? `${slug}.html` : `${slug}-${n}.html`);

/** Whether `fileName` is one `slug` may have: `<slug>.html` or `<slug>-<n>.html` (n ≥ 2), in any case. */
function fitsSlug(fileName: string, slug: string): boolean {
  const name = lower(fileName);
  if (name === `${slug}.html`) return true;
  if (!name.startsWith(`${slug}-`) || !name.endsWith(".html")) return false;
  return /^[1-9][0-9]*$/.test(name.slice(slug.length + 1, -5)) && Number(name.slice(slug.length + 1, -5)) >= 2;
}

/** The first free file name for an artboard called `name`: `instagram-post.html`, then `instagram-post-2.html`. */
export function freeArtboardFileName(name: string | null | undefined, taken: Iterable<string>): string {
  const used = new Set([...taken].map(lower));
  const slug = artboardSlug(name);
  for (let n = 1; ; n++) {
    const candidate = artboardFileNameOf(slug, n);
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * The id an artboard file gets before design.json names it: made from its node id, so it is the
 * same every time it is read, until Otterflo next writes the manifest and records it.
 */
export function derivedArtboardId(nodeId: string, taken: Set<string>): string {
  return stableId(`artboard-file:${nodeId}`, 8, taken);
}

/** The artboard id a file's root claims (`data-oid` on the `data-artboard` element), or null. */
export function rootIdOf(html: string): string | null {
  const tag = /<div\b[^>]*\bdata-artboard\b[^>]*>/i.exec(html.slice(0, 64 * 1024))?.[0];
  const id = tag ? /\bdata-oid\s*=\s*["']?([a-z0-9]{8})(?![a-z0-9])/.exec(tag)?.[1] : undefined;
  return id ?? null;
}

export interface ArtboardFileRef {
  /** The file's node id in storage. */
  nodeId: string;
  /** Its name in `artboards/`. */
  name: string;
}

export interface ResolvedArtboardFile extends ArtboardFileRef {
  /** The artboard's id. */
  id: string;
  /** Whether design.json's `files` records this file under that id. */
  recorded: boolean;
}

export interface ResolveOptions {
  /** Ids already given to files by node id (a page that has the design open keeps them across a rename). */
  known?: ReadonlyMap<string, string>;
  /** The id each file's root claims (rootIdOf), by node id: read only for files the manifest doesn't name. */
  rootIds?: ReadonlyMap<string, string | null>;
}

/**
 * Each artboard file with its id. In turn: the id design.json's `files` records for the file's
 * name; the id the file had already (`known`); the id in a legacy `<id>.html` name; the id its root
 * claims, when design.json has that id for a file that is gone (a rename not recorded yet) or
 * doesn't have it at all; else an id made from its node id. Each id goes to one file only. Answers
 * the files in the order given.
 */
export function resolveArtboardFiles(files: readonly ArtboardFileRef[], manifest: Pick<DesignManifest, "files">, options: ResolveOptions = {}): ResolvedArtboardFile[] {
  const recorded = manifest.files ?? {};
  const byName = new Map<string, string>();
  for (const [id, name] of Object.entries(recorded)) if (isArtboardId(id) && !byName.has(lower(name))) byName.set(lower(name), id);
  const present = new Set(files.map((file) => lower(file.name)));
  // Ids design.json has for a file that isn't there.
  const orphaned = new Set(Object.entries(recorded).filter(([id, name]) => isArtboardId(id) && !present.has(lower(name))).map(([id]) => id));

  const used = new Set<string>();
  const ids = new Map<string, { id: string; recorded: boolean }>();
  const give = (file: ArtboardFileRef, id: string | null | undefined, isRecorded = false): boolean => {
    if (!id || !isArtboardId(id) || used.has(id) || ids.has(file.nodeId)) return false;
    used.add(id);
    ids.set(file.nodeId, { id, recorded: isRecorded });
    return true;
  };
  const sorted = [...files].sort((a, b) => (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : a.nodeId < b.nodeId ? -1 : 1));
  for (const file of sorted) give(file, byName.get(lower(file.name)), true);
  for (const file of sorted) give(file, options.known?.get(file.nodeId));
  for (const file of sorted) {
    const legacy = artboardIdOf(file.name);
    // A legacy name whose id design.json gives another file that is there isn't that artboard.
    if (legacy && !(legacy in recorded && !orphaned.has(legacy) && lower(recorded[legacy]!) !== lower(file.name))) give(file, legacy);
  }
  for (const file of sorted) {
    const claimed = options.rootIds?.get(file.nodeId);
    if (claimed && (orphaned.has(claimed) || !(claimed in recorded))) give(file, claimed);
  }
  for (const file of sorted) if (!ids.has(file.nodeId)) give(file, derivedArtboardId(file.nodeId, new Set(used)));
  return files.map((file) => ({ ...file, ...ids.get(file.nodeId)! }));
}

export interface ArtboardNaming {
  id: string;
  /** The file's name now. */
  fileName: string;
  /** The artboard's name (its root's `data-name`). */
  name: string | null;
}

export interface ArtboardFilesPlan {
  /** Files to rename, in order. */
  renames: Array<{ id: string; from: string; to: string }>;
  /** design.json's `files` once they are renamed: every artboard's id and file name. */
  files: Record<string, string>;
}

/**
 * Which artboard files to rename so each is named after its artboard. `artboards` come in the
 * Artboards panel's order: the first "Instagram post" is `instagram-post.html`, the next
 * `instagram-post-2.html`. A file whose name already fits its artboard keeps it, so renaming one
 * artboard never renames another. A legacy `<id>.html` keeps its name until the one-time rename
 * names it (contracts/design.md, "The one-time rename"), which passes `renameLegacy`. `taken`
 * lists other names in `artboards/`.
 */
export function planArtboardFiles(artboards: readonly ArtboardNaming[], taken: Iterable<string> = [], options: { renameLegacy?: boolean } = {}): ArtboardFilesPlan {
  const current = new Set([...artboards.map((artboard) => lower(artboard.fileName)), ...[...taken].map(lower)]);
  const claimed = new Set<string>();
  const files: Record<string, string> = {};
  const later: ArtboardNaming[] = [];
  for (const artboard of artboards) {
    const name = lower(artboard.fileName);
    const legacy = artboard.fileName === legacyArtboardFileName(artboard.id);
    const keeps = (legacy && !options.renameLegacy) || fitsSlug(artboard.fileName, artboardSlug(artboard.name));
    if (keeps && !claimed.has(name)) {
      claimed.add(name);
      files[artboard.id] = artboard.fileName;
    } else {
      later.push(artboard);
    }
  }
  const renames: ArtboardFilesPlan["renames"] = [];
  for (const artboard of later) {
    // Never a name another file has now, even one about to move: each rename stands on its own.
    const to = freeArtboardFileName(artboard.name, [...current, ...claimed]);
    claimed.add(lower(to));
    files[artboard.id] = to;
    renames.push({ id: artboard.id, from: artboard.fileName, to });
  }
  const ordered: Record<string, string> = {};
  for (const artboard of artboards) ordered[artboard.id] = files[artboard.id]!;
  return { renames, files: ordered };
}
