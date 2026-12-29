import { fileKind } from "@/features/files/file-kinds";
import { frontMatterValue } from "@/features/files/item-titles";
import { isTaskFilePath } from "@/features/files/display-name";
import type { Version } from "@/lib/storage/types";
import { isArtboardPath, isMade, type Change, type Place } from "./change";
import { withoutChange, type ChangeTexts, type TextKind } from "./merge-text";

/*
 * What Undo does with one change, decided from what is in the file now. Pure: undo-run.ts reads
 * and writes. Whatever someone wrote after the change stays; where that isn't sure, the plan is
 * "overlap" and nothing is written.
 */

export type { Change, Place };

export type Author = Version["createdBy"];
export type FileVersion = Pick<Version, "version" | "contentHash" | "createdBy"> & { mediaType?: string | null };

/** The file as it is now. */
export interface FileNow {
  /** Where it is; null when it isn't there, or can't be opened by this person. */
  place: (Omit<Place, "parentId"> & { parentId: string | null; path: string }) | null;
  /** For a file that isn't there: it is known to be deleted, not moved out of sight. */
  deleted?: boolean;
  /** Its versions, newest first. A folder has none. */
  versions: readonly FileVersion[];
  /** Too big to take apart, or not a text after all: only a whole version goes back. */
  isWhole?: boolean;
  /**
   * The texts of the versions `wantedTexts` named. One that is missing couldn't be read as text.
   * Any other version's text is welcome: see `look` in the plan.
   */
  texts: ReadonlyMap<number, string>;
  /** The storage service can bring a deleted file back. */
  bringsBack: boolean;
}

export type CantUndo =
  /** Deleted, or moved where this person can't open it. */
  | "not there"
  | "deleted"
  /** Not a text, and changed since: one change can't be taken out of it. */
  | "whole file"
  /** The version before it can't be read. */
  | "unreadable"
  /** A deleted file, and a service that can't bring it back. */
  | "stays deleted"
  /** Moved, but nobody said from where. */
  | "no old place";

/** A task's status before and after the undo, when it changes. */
export interface StatusBack {
  from: string | null;
  to: string | null;
}

export type UndoPlan =
  | { kind: "put back"; version: number; status?: StatusBack }
  | { kind: "merge"; text: string; status?: StatusBack }
  | { kind: "delete"; changedBy: Author[] }
  | { kind: "bring back" }
  | { kind: "move back"; to: Place }
  | { kind: "already gone" }
  /**
   * The same piece was changed again. `look` names versions whose texts could still show that it
   * wasn't: with them in `FileNow.texts`, the plan may be another, or ask for a few more.
   */
  | { kind: "overlap"; look?: number[] }
  | { kind: "can't"; why: CantUndo };

/** Versions with nobody else in between: `from` is the one before the first, `to` the last. */
export interface Stretch {
  from: number;
  to: number;
}

const sameAuthor = (a: Author, b: Author) =>
  a.userId === b.userId && (a.agent?.id ?? null) === (b.agent?.id ?? null) && (a.runId ?? null) === (b.runId ?? null) && (a.device ?? null) === (b.device ?? null);

/** The version after a change, also when only the one before it is known. */
function endOf(change: Change, versions: readonly FileVersion[]): number | null {
  if (change.to !== null || change.from === null) return change.to;
  const later = versions.filter((version) => version.version > change.from!).sort((a, b) => a.version - b.version);
  // Without one the change saved nothing: a task moved to where it was. What a person saved then is theirs.
  return later.find((version) => version.createdBy.agent)?.version ?? null;
}

/**
 * A change as stretches of versions by the one who made it, newest first. When someone else saved
 * in the middle of a run's work, that run has two, and one undo over both would take the other
 * person's work with it.
 */
export function stretchesOf(change: Change, versions: readonly FileVersion[]): Stretch[] {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const to = endOf(change, versions);
  const author = sorted.find((version) => version.version === to)?.createdBy;
  if (!author || to === null) return [];
  const from = change.from ?? 0;
  const stretches: Stretch[] = [];
  let open: Stretch | null = null;
  sorted.forEach((version, index) => {
    if (version.version > to || version.version <= from) return;
    if (!sameAuthor(version.createdBy, author)) {
      open = null;
      return;
    }
    const previous = Math.max(from, sorted[index + 1]?.version ?? 0);
    if (open) open.from = previous;
    else stretches.push((open = { from: previous, to: version.version }));
  });
  return stretches;
}

/** Everyone but the change's own maker who saved the file since it was made, the latest first. */
function othersSince(change: Change, versions: readonly FileVersion[]): Author[] {
  const since = versions.filter((version) => version.version > (change.from ?? 0)).sort((a, b) => b.version - a.version);
  const makers = [since.find((version) => version.version === change.to)?.createdBy, change.from ? undefined : since[since.length - 1]?.createdBy];
  const others: Author[] = [];
  for (const { createdBy } of since) {
    if (![...makers, ...others].some((known) => known && sameAuthor(known, createdBy))) others.push(createdBy);
  }
  return others;
}

/** How many versions the plan asks for at once. */
const MOST_TO_LOOK_AT = 12;

const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

/** How the file's text is taken apart, or null when it isn't text: then only a whole version goes back. */
export function textKindOf(path: string, mediaType?: string | null): TextKind | null {
  switch (fileKind(nameOf(path), mediaType)) {
    case "markdown":
      return isTaskFilePath(path) ? "task" : "page";
    case "csv":
      return "csv";
    case "tsv":
      return "tsv";
    case "text":
      if (isArtboardPath(path)) return "artboard";
      return /\.(?:json|geojson|webmanifest|ipynb)$/i.test(path) ? "json" : "text";
    default:
      return null;
  }
}

interface Facts {
  newest: FileVersion;
  stretches: Stretch[];
  hashOf: (version: number) => string | null;
  kind: TextKind | null;
}

/** What is known without reading any text; null when a version that is needed isn't there. */
function factsOf(change: Change, now: FileNow): Facts | null {
  const newest = now.versions.reduce<FileVersion | null>((latest, version) => (latest && latest.version > version.version ? latest : version), null);
  const stretches = stretchesOf(change, now.versions);
  const byNumber = new Map(now.versions.map((version) => [version.version, version]));
  if (!newest || stretches.length === 0 || stretches.some(({ from }) => !byNumber.has(from))) return null;
  return { newest, stretches, hashOf: (version) => byNumber.get(version)?.contentHash ?? null, kind: now.isWhole ? null : textKindOf(now.place?.path ?? change.path, newest.mediaType) };
}

/** The whole answer from the versions' contents alone, when there is one. */
function byContents({ newest, stretches, hashOf }: Facts): Extract<UndoPlan, { kind: "put back" | "already gone" }> | null {
  if (stretches.length !== 1) return null;
  const { from, to } = stretches[0]!;
  const same = (a: number, b: number) => a === b || (hashOf(a) !== null && hashOf(a) === hashOf(b));
  if (same(newest.version, from)) return { kind: "already gone" };
  return same(newest.version, to) ? { kind: "put back", version: from } : null;
}

/** The versions whose texts `undoPlan` needs. */
export function wantedTexts(change: Change, now: FileNow): number[] {
  if (!now.place || change.kind === "moved" || change.kind === "deleted" || isMade(change)) return [];
  const facts = factsOf(change, now);
  if (!facts?.kind) return [];
  const settled = byContents(facts);
  if (settled) return settled.kind === "put back" && facts.kind === "task" ? [settled.version, facts.newest.version] : [];
  return [...new Set([facts.newest.version, ...facts.stretches.flatMap(({ from, to }) => [from, to])])];
}

const statusOf = (text: string) => frontMatterValue(text, "status");

/** The status a task goes back to, when the undo changes it. */
function statusBack(kind: TextKind | null, now: string | undefined, next: string | undefined): { status?: StatusBack } {
  if (kind !== "task" || now === undefined || next === undefined) return {};
  const [from, to] = [statusOf(now), statusOf(next)];
  return from === to ? {} : { status: { from, to } };
}

/** What Undo does with this change. `now` holds the texts `wantedTexts` names. */
export function undoPlan(change: Change, now: FileNow): UndoPlan {
  if (change.kind === "deleted") {
    if (now.place) return { kind: "already gone" };
    return now.bringsBack ? { kind: "bring back" } : { kind: "can't", why: "stays deleted" };
  }
  if (!now.place) {
    // Making it is undone when it is gone for sure. A file that only can't be seen may still be somewhere.
    if (now.deleted) return isMade(change) ? { kind: "already gone" } : { kind: "can't", why: "deleted" };
    return { kind: "can't", why: "not there" };
  }
  if (change.kind === "moved") return moveBack(change, now.place);
  if (isMade(change)) return { kind: "delete", changedBy: othersSince(change, now.versions) };

  // No agent saved anything after what was there before.
  if (now.versions.length > 0 && endOf(change, now.versions) === null) return { kind: "already gone" };
  const facts = factsOf(change, now);
  if (!facts) return { kind: "can't", why: "unreadable" };
  const { newest, stretches, kind } = facts;
  const settled = byContents(facts);
  if (settled) return settled.kind === "put back" ? { ...settled, ...statusBack(kind, now.texts.get(newest.version), now.texts.get(settled.version)) } : settled;
  if (!kind) return { kind: "can't", why: "whole file" };

  const { textOf, change: texts, look } = textsOf(stretches, now, newest.version);
  const latest = textOf(newest.version);
  if (latest === undefined || !texts) return { kind: "can't", why: "unreadable" };
  // All of the change or nothing.
  const text = withoutChange(kind, texts, latest);
  if (text === null) return look().length > 0 ? { kind: "overlap", look: look() } : { kind: "overlap" };
  return text === latest ? { kind: "already gone" } : { kind: "merge", text, ...statusBack(kind, latest, text) };
}

/** So many of a list, spread evenly over it. */
const spread = (list: readonly number[], most: number) => (list.length <= most ? [...list] : Array.from({ length: most }, (_, index) => list[Math.round((index * (list.length - 1)) / (most - 1))]!));

/** The texts around a change and after it, as far as they are at hand, and which others would settle a doubt. */
function textsOf(stretches: readonly Stretch[], now: FileNow, newest: number): { textOf: (version: number) => string | undefined; change: ChangeTexts | null; look: () => number[] } {
  const versions = [...now.versions].sort((a, b) => a.version - b.version);
  // A version that says the same as one at hand needn't be read: an undo often puts the old text back.
  const byHash = new Map(versions.flatMap(({ version, contentHash }) => (now.texts.has(version) && contentHash ? [[contentHash, now.texts.get(version)!] as const] : [])));
  const all = new Map(versions.flatMap(({ version, contentHash }) => {
    const text = now.texts.get(version) ?? (contentHash ? byHash.get(contentHash) : undefined);
    return text === undefined ? [] : [[version, text] as const];
  }));
  const missing = new Set<number>();
  const change = stretches.flatMap(({ from, to }) => {
    const [before, after] = [all.get(from), all.get(to)];
    if (before === undefined || after === undefined) return [];
    const known = [...all].filter(([version]) => version > to && version < newest);
    const places = [to, ...known.map(([version]) => version), newest];
    const between = (place: number) => versions.flatMap(({ version }) => (version > places[place]! && version < places[place + 1]! ? [version] : []));
    return [{ before, after, later: { texts: known.map(([, text]) => text), isNext: places.slice(1).map((_, place) => between(place).length === 0), ask: (place: number) => between(place).forEach((version) => missing.add(version)) } }];
  });
  return { textOf: (version) => all.get(version), change: change.length === stretches.length ? change : null, look: () => spread([...missing].sort((a, b) => a - b), MOST_TO_LOOK_AT) };
}

/** Back to the old name and folder, each only where nobody changed it again. */
function moveBack(change: Change, place: NonNullable<FileNow["place"]>): UndoPlan {
  if (!change.before) return { kind: "can't", why: "no old place" };
  const after = change.after ?? { name: nameOf(change.path), parentId: folderOf(place.path) === folderOf(change.path) ? place.parentId : null };
  const back = <T>(was: T, became: T | null, is: T): { value: T } | null => {
    if (is === was) return { value: is };
    if (became === null) return null;
    if (is === became) return { value: was };
    return was === became ? { value: is } : null;
  };
  const name = back(change.before.name, after.name, place.name);
  const parentId = back<string | null>(change.before.parentId, after.parentId, place.parentId);
  if (!name || !parentId || parentId.value === null) return { kind: "overlap" };
  if (name.value === place.name && parentId.value === place.parentId) return { kind: "already gone" };
  return { kind: "move back", to: { parentId: parentId.value, name: name.value } };
}
