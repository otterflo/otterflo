import { parseArtboard, serializeArtboard, type ParsedArtboard } from "@otterflo/design";
import { isTaskFilePath } from "@/features/files/display-name";
import { changedLayers } from "@/features/design/activity/review-sentence";
import type { RunChanges } from "@/features/github/changes/types";
import type { Version } from "@/lib/storage/types";
import { isMade } from "./change";
import { isOwnName, ownTitle, type EntryRead } from "./entry-words";
import { amountOf, filesPicture, lookOf, pictureOf, routinePicture, wordsOfChange, type Picture, type Pictured, type PictureOptions, type Texts } from "./picture-of";
import { isSkillPage, MOST_TEXT_BYTES, titleAt, type Seen, type SeenThing, type SeenTurn, type ToSee } from "./what-to-see";

/*
 * Reads what there is to see of a change: which versions, how much of them, and what comes out.
 * The app gives it the reading (./change-reader.ts), so nothing here knows of React.
 */

export interface ChangeReader {
  /** How many bytes a version has. Null when it isn't there. */
  size(nodeId: string, version: number): Promise<number | null>;
  /** Null when it can't be read. */
  text(nodeId: string, version: number): Promise<string | null>;
  /** An image, by its file's name. Null when it can't be read, or isn't one. */
  blob(nodeId: string, version: number, name: string): Promise<Blob | null>;
  /** The picture that is drawn of a model or a circuit board. Null for a design of artboards, and without one. */
  drawnPicture(designId: string): Promise<{ nodeId: string; versions: ReadonlyArray<Pick<Version, "version" | "createdAt">> } | null>;
  /** What an artboard is drawn with beside its own file, as its design has that today: old pictures of it aren't kept together. */
  dress(artboard: { nodeId: string; path: string }, html: string): Promise<Dress>;
  /** What the turns of a run changed in repos. Null when the reader can't see that. */
  runChanges(runId: string): Promise<Pick<RunChanges, "turns"> | null>;
  /** People and agents by the name a task's file has for them. */
  names(): Promise<ReadonlyMap<string, string>>;
}

/** The variables of its brand kit, and its images by the name its file has for them. */
export interface Dress {
  css: string;
  images: ReadonlyMap<string, Blob>;
}

/** An artboard to draw. No height: it is as high as what is in it. */
export interface Board {
  html: string;
  width: number;
  height: number | null;
  name: string | null;
}

/** What is drawn from more than texts, before and after. `isNew`: there was nothing before, and not only that it can't be shown. */
export type Drawn = { isNew: boolean; more: number } & (
  | { kind: "images"; before: Blob | null; after: Blob }
  /** `oids`: the layers that changed, in one of the two or in both. Empty for a new one. */
  | ({ kind: "boards"; before: Board | null; after: Board; oids: string[] } & Dress)
);

export interface ReadChange extends Required<EntryRead> {
  /** What there is to see as text. Null as well when it is `drawn`, or when there is nothing small to see. */
  picture: Picture | null;
  drawn: Drawn | null;
}

export interface ReadOptions {
  /** The title and what changed in words. No picture is read or made. */
  only?: "words";
}

/** A bigger image is too much of a download for a glance (as on Home's cards). */
const MOST_IMAGE_BYTES = 5 * 1024 * 1024;
/** So many pieces of one line's work are read, and so many artboards. The others only count. */
const MOST_PIECES = 3;
const MOST_BOARDS = 6;
/** A line about a repo lists four files, and those are in its newest turns. */
const MOST_RUNS = 4;
/** A model's picture is drawn a moment after it was changed, when someone has it open. */
const DRAWN_WITHIN_MS = 10 * 60_000;

const nameAt = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const timeOf = (iso: string | undefined) => (iso ? Date.parse(iso) || 0 : 0);

const NOTHING: ReadChange = { picture: null, drawn: null, title: null, changed: null };

/** All there is to see of a line or of a change. */
export async function readToSee(what: ToSee, reader: ChangeReader, options: ReadOptions = {}): Promise<ReadChange> {
  if (what.kind === "thing") return readChange(what.seen, reader, options);
  if (options.only === "words") return NOTHING;
  if (what.kind === "names") return { ...NOTHING, picture: withMore(filesPicture(what.names), what.more) };
  return { ...NOTHING, picture: what.kind === "routine" ? routinePicture(what) : await repoPicture(what.turns, reader) };
}

export async function readChange(given: Seen, reader: ChangeReader, { only }: ReadOptions = {}): Promise<ReadChange> {
  const isPictured = only !== "words";
  const path = given.path ?? given.changes[0]?.path ?? "";
  const seen: SeenThing = { ...given, kind: given.kind ?? "file", name: given.name ?? nameAt(path), path };
  /** Each version once, also when two pieces share it. */
  const texts = new Map<string, Promise<string | null>>();
  const textAt = (nodeId: string, version: number): Promise<string | null> => {
    const key = `${nodeId}:${version}`;
    const found = texts.get(key) ?? sized(reader.size(nodeId, version), MOST_TEXT_BYTES, () => reader.text(nodeId, version));
    texts.set(key, found);
    return found;
  };
  const textsOf = async (change: Pictured): Promise<Texts> => {
    const after = change.to === null ? null : await textAt(change.nodeId, change.to);
    // What it was says nothing without what it is.
    return { before: after === null || isMade(change) ? null : await textAt(change.nodeId, change.from!), after };
  };

  const saves = seen.changes.filter(({ kind }) => kind === "made" || kind === "changed");
  const boards = saves.filter((change) => lookOf(change) === "artboard");
  if (seen.kind === "design" || boards.length > 0) {
    const drawn = isPictured ? await drawnOf(seen, saves, boards, textsOf, reader) : null;
    return { picture: null, drawn, title: null, changed: await boardWords(seen, boards, textsOf) };
  }

  // A skill is its own page first, and what is new is seen as it was made.
  const isPage = ({ path }: Pictured) => seen.kind === "skill" && isSkillPage(path);
  const pieces = [...saves].sort((a, b) => Number(isPage(b)) - Number(isPage(a)) || Number(isMade(b)) - Number(isMade(a)));
  const titled = titleAt(seen);
  const title = titled && ownTitle(seen, await textAt(titled.nodeId, titled.version));
  if (!isPictured && title && !isOwnName(title, seen.name)) return { picture: null, drawn: null, title, changed: null };

  let picture: Picture | null = null;
  let drawn: Drawn | null = null;
  let more = 0;
  const names: PictureOptions = pieces.some(({ path }) => isTaskFilePath(path)) && isPictured ? nameIn(await reader.names()) : {};
  for (const [index, piece] of (isPictured ? pieces : []).entries()) {
    if (index >= MOST_PIECES) {
      more += pieces.length - index;
      break;
    }
    if (lookOf(piece) === "image") {
      const images: Drawn | null = await imagesOf(piece, reader);
      if (picture || drawn) more += 1;
      else drawn = images;
      continue;
    }
    const found = lookOf(piece) ? pictureOf(piece, await textsOf(piece), names) : null;
    if (picture || drawn) more += found ? amountOf(found) : 0;
    else picture = found;
  }
  if (isPictured && !picture && !drawn) {
    const placed = seen.changes.find(({ kind }) => kind === "moved");
    picture = placed ? pictureOf(placed, { before: null, after: null }) : null;
  } else if (drawn) drawn = { ...drawn, more: drawn.more + more };
  else picture = withMore(picture, more);

  const [piece] = pieces;
  return { picture, drawn, title, changed: pieces.length === 1 ? wordsOfChange(piece!, isRead(piece!) ? await textsOf(piece!) : { before: null, after: null }) : null };
}

const withMore = (picture: Picture | null, more: number): Picture | null => (picture && more > 0 ? { ...picture, more: (picture.more ?? 0) + more } : picture);

/** Whether the words for a change need its texts. */
function isRead(change: Pictured): boolean {
  const look = lookOf(change);
  return !isMade(change) && look !== null && look !== "image";
}

const nameIn = (names: ReadonlyMap<string, string>): PictureOptions => ({ nameOf: (ref) => names.get(ref) ?? null });

/** What `read` gives when it isn't too big. */
async function sized<T>(size: Promise<number | null>, most: number, read: () => Promise<T | null>): Promise<T | null> {
  const bytes = await size;
  return bytes === null || bytes > most ? null : read();
}

async function imagesOf(change: Pictured, reader: ChangeReader): Promise<Drawn | null> {
  const read = (version: number | null) => (version === null ? null : sized(reader.size(change.nodeId, version), MOST_IMAGE_BYTES, () => reader.blob(change.nodeId, version, nameAt(change.path))));
  const [before, after] = await Promise.all([isMade(change) ? null : read(change.from), read(change.to)]);
  // One of the two alone would look as if it had just been made.
  if (!after || (!before && !isMade(change))) return null;
  return { kind: "images", isNew: isMade(change), before, after, more: 0 };
}

// Repos -------------------------------------------------------------------------------------------

/** The files that turns changed, with the lines of each. What a tool writes by itself, like a lockfile, comes last. */
async function repoPicture(turns: readonly SeenTurn[], reader: ChangeReader): Promise<Picture | null> {
  const runs = new Map<string, ReturnType<ChangeReader["runChanges"]>>();
  for (const { runId } of turns) if (runs.size < MOST_RUNS && !runs.has(runId)) runs.set(runId, reader.runChanges(runId));
  const files = new Map<string, { name: string; added: number | null; removed: number | null; isGenerated: boolean }>();
  let more = 0;
  for (const { runId, turn, mountId } of turns) {
    const repo = (await runs.get(runId))?.turns.find((each) => each.turn === turn)?.repos.find((each) => each.mountId === mountId);
    for (const { path, additions, deletions, generated } of repo?.files ?? []) {
      // Changed in two turns: a line changed twice would count twice.
      const isKnown = files.has(path);
      files.set(path, { name: nameAt(path), added: isKnown ? null : additions, removed: isKnown ? null : deletions, isGenerated: generated });
    }
    more += repo?.moreFiles.count ?? 0;
  }
  const sorted = [...files.values()].sort((a, b) => Number(a.isGenerated) - Number(b.isGenerated)).map(({ name, added, removed }) => ({ name, added, removed }));
  return withMore(filesPicture(sorted), more);
}

// Designs -----------------------------------------------------------------------------------------

/** A design is one of its artboards, the picture that is drawn of a model, or an image that was put into it. Never its code. */
async function drawnOf(seen: Seen, saves: readonly Pictured[], boards: readonly Pictured[], textsOf: (change: Pictured) => Promise<Texts>, reader: ChangeReader): Promise<Drawn | null> {
  if (boards.length > 0) return boardsOf(boards, textsOf, reader);
  const picture = seen.nodeId ? await reader.drawnPicture(seen.nodeId) : null;
  if (picture) return modelOf(seen, picture, reader);
  const image = saves.find((change) => lookOf(change) === "image");
  return image ? imagesOf(image, reader) : null;
}

function boardAt(text: string | null): { board: Board; tree: ParsedArtboard } | null {
  if (text === null || !text.includes("data-artboard")) return null;
  try {
    const tree = parseArtboard(text);
    return { tree, board: { html: serializeArtboard(tree), width: tree.width || 1200, height: tree.height || null, name: tree.name } };
  } catch {
    return null;
  }
}

/** The artboard with the most changed layers, else a new one, and how many others changed. */
async function boardsOf(boards: readonly Pictured[], textsOf: (change: Pictured) => Promise<Texts>, reader: ChangeReader): Promise<Drawn | null> {
  const made = boards.filter(isMade);
  const changed = boards.filter((change) => !isMade(change));
  let shown: { change: Pictured; before: Board | null; after: Board; oids: string[] } | null = null;
  let others = made.length + Math.max(0, changed.length - MOST_BOARDS);
  const asked = changed.slice(0, MOST_BOARDS);
  for (const [index, { before, after }] of (await Promise.all(asked.map(textsOf))).entries()) {
    const [was, is] = [boardAt(before), boardAt(after)];
    const oids = was && is ? changedLayers(was.tree, is.tree).map(({ oid }) => oid) : null;
    // One that can't be read did change; one without a changed layer looks the same.
    if (oids === null || (oids.length > 0 && shown)) others += 1;
    if (oids && oids.length > (shown?.oids.length ?? 0)) shown = { change: asked[index]!, before: was!.board, after: is!.board, oids };
  }
  // The first one that was made is the one it began with.
  for (const change of shown ? [] : [...made].reverse()) {
    const is = boardAt((await textsOf(change)).after);
    if (!is) continue;
    others -= 1;
    shown = { change, before: null, after: is.board, oids: [] };
    break;
  }
  if (!shown) return null;
  const { change, ...both } = shown;
  return { kind: "boards", isNew: both.before === null, ...both, ...(await reader.dress(change, `${both.before?.html ?? ""}${both.after.html}`)), more: others };
}

/** What changed in a design, in words: "Changes on 3 artboards". Nothing for a new one: that is said already. */
async function boardWords({ happened }: Seen, boards: readonly Pictured[], textsOf: (change: Pictured) => Promise<Texts>): Promise<string | null> {
  if (happened === "made" || boards.length === 0) return null;
  const count = new Set(boards.map(({ nodeId }) => nodeId)).size;
  if (count > 1) return `Changes on ${count} artboards`;
  return boards.length === 1 ? wordsOfChange(boards[0]!, await textsOf(boards[0]!)) : null;
}

/** A model or a circuit board, by the pictures that were drawn of it right before and right after. */
async function modelOf({ happened, startedAt, at }: Seen, { nodeId, versions }: NonNullable<Awaited<ReturnType<ChangeReader["drawnPicture"]>>>, reader: ChangeReader): Promise<Drawn | null> {
  const [start, end] = [timeOf(startedAt ?? at), timeOf(at)];
  const drawn = versions.map((version) => ({ ...version, at: timeOf(version.createdAt) })).sort((a, b) => a.at - b.at || a.version - b.version);
  const before = happened === "made" ? undefined : drawn.filter((version) => version.at < start).at(-1);
  const after = drawn.find((version) => version.at >= end && version.at <= end + DRAWN_WITHIN_MS) ?? drawn.filter((version) => version.at >= start && version.at < end).at(-1);
  if (!after) return null;
  const read = (version: number) => sized(reader.size(nodeId, version), MOST_IMAGE_BYTES, () => reader.blob(nodeId, version, "preview.png"));
  const [was, is] = await Promise.all([before ? read(before.version) : null, read(after.version)]);
  return is ? { kind: "images", isNew: happened === "made", before: was, after: is, more: 0 } : null;
}
