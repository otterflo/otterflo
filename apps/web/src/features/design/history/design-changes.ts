import { artboardIdOf, isArtboardFileName, type ParsedArtboard } from "@otterflo/design";
import type { FilesEntry } from "@/features/changes/change-entries";
import { isArtboardPath, isMade } from "@/features/changes/change";
import type { Pictured } from "@/features/changes/picture-of";
import { childrenOf, type TreeState } from "@/lib/tree/tree-state";
import { changedLayers, type LayerChange } from "../activity/review-sentence";
import { MANIFEST_NAME } from "../model/design-files";

/*
 * What somebody changed in a design, in its own words: artboards by name, not files. Plain functions
 * over a line of what changed (features/changes/change-entries.ts), where a design's files are one
 * thing already and what Otterflo draws by itself is left out.
 */

/** So many folders one question to the history takes. */
const MOST_FOLDERS = 20;

/** The folders a design's files are in: its own, then the ones in it, the nearest first. */
export function designFolders(tree: TreeState, designId: string): string[] {
  const folders = [designId];
  for (let index = 0; index < folders.length && folders.length < MOST_FOLDERS; index += 1) {
    for (const child of childrenOf(tree, folders[index]!)) if (child.kind === "folder" && folders.length < MOST_FOLDERS) folders.push(child.id);
  }
  return folders;
}

export type FileKind = "artboard" | "file" | "folder" | "manifest";
export type FileHappened = "added" | "changed" | "deleted" | "renamed";

/** One file of a design in a change. */
export interface ChangedFile {
  nodeId: string;
  path: string;
  kind: FileKind;
  happened: FileHappened;
  /** An artboard's own name, anything else by its file's. */
  name: string;
  /** An artboard's own id, while the design has it. */
  artboard: string | null;
  /** What there is to see, the newest first: more than once when someone else changed it in between. Empty for a deleted file. */
  changes: Pictured[];
}

const nameAt = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "It bounced" for it-bounced.html: an artboard's file is named after it. */
export function artboardNameOf(fileName: string): string {
  const stem = fileName.replace(/\.html?$/i, "");
  // Before files were named after their artboards they had its id.
  if (artboardIdOf(fileName) && /\d/.test(stem)) return "Artboard";
  const words = stem.replace(/[-_\s]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Artboard";
}

function kindOf(path: string, changes: readonly Pictured[]): FileKind {
  const name = nameAt(path);
  if (isArtboardPath(path) && isArtboardFileName(name)) return "artboard";
  if (name.toLowerCase() === MANIFEST_NAME) return "manifest";
  // A folder has no versions, and hardly ever an ending.
  return !name.includes(".") && changes.every(({ from, to }) => from === null && to === null) ? "folder" : "file";
}

function happenedTo(changes: readonly Pictured[]): FileHappened {
  if (changes.some(({ kind }) => kind === "deleted")) return "deleted";
  if (changes.some(isMade)) return "added";
  return changes.every(({ kind }) => kind === "moved") ? "renamed" : "changed";
}

/** The artboards the design has, in its own order, by their file's node: the id its tools take, and the name now. */
export type KnownArtboards = ReadonlyMap<string, { id: string; name: string | null }>;

const HAPPENED_ORDER: Record<FileHappened, number> = { changed: 0, renamed: 1, added: 2, deleted: 3 };
const KIND_ORDER: Record<FileKind, number> = { artboard: 0, file: 1, manifest: 2, folder: 3 };

/** The files of a change, each once: artboards first, as the design has them, then the rest by name. */
export function changedFiles(entry: Pick<FilesEntry, "things">, known: KnownArtboards): ChangedFile[] {
  const files = new Map<string, Pictured[]>();
  const add = (change: Pictured) => files.set(change.nodeId, [...(files.get(change.nodeId) ?? []), change]);
  for (const { changes, undo } of entry.things) {
    changes.forEach(add);
    // What is gone has nothing to show, so only Undo names it.
    undo.filter(({ kind }) => kind === "deleted").forEach(add);
  }
  const place = new Map([...known.keys()].map((nodeId, index) => [nodeId, index]));
  const placeOf = ({ nodeId }: ChangedFile) => place.get(nodeId) ?? place.size;
  return [...files]
    .map(([nodeId, changes]): ChangedFile => {
      const { path } = changes[0]!;
      const kind = kindOf(path, changes);
      const artboard = kind === "artboard" ? known.get(nodeId) : undefined;
      const name = kind === "artboard" ? artboard?.name?.trim() || artboardNameOf(nameAt(path)) : nameAt(path);
      const happened = happenedTo(changes);
      return { nodeId, path, kind, happened, name, artboard: artboard?.id ?? null, changes: happened === "deleted" ? [] : changes };
    })
    .sort(
      (a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        (a.kind === "artboard" ? placeOf(a) - placeOf(b) : HAPPENED_ORDER[a.happened] - HAPPENED_ORDER[b.happened]) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}

// In words ----------------------------------------------------------------------------------------

const VERBS: Record<FileHappened, string> = { added: "Added", changed: "Changed", renamed: "Renamed", deleted: "Deleted" };
/** The order a sentence about several has them in. */
const TOLD: readonly FileHappened[] = ["added", "changed", "renamed", "deleted"];

const called = ({ kind, name }: ChangedFile) => (kind === "artboard" ? `“${name}”` : kind === "folder" ? `the folder ${name}` : name);

/** "4 artboards", "1 file". */
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/**
 * What a change is called before any file of it is read: "Added “On a phone”", "Changed 3 artboards",
 * "2 artboards added, 1 changed". `isNew`: the design, or the brand kit, was made with it.
 */
export function changeTitle(files: readonly ChangedFile[], { isNew, what = "design" }: { isNew: boolean; what?: "design" | "brand kit" }): string {
  const artboards = files.filter(({ kind }) => kind === "artboard");
  if (isNew) return artboards.length > 0 ? `Made the ${what}, with ${counted(artboards.length, "artboard")}` : `Made the ${what}`;
  // The order in design.json changes with every artboard that comes or goes, and a folder comes with the first file in it.
  const others = files.filter(({ kind }) => kind === "file");
  const told = [artboards, others, files.filter(({ kind }) => kind === "manifest"), files].find((list) => list.length > 0) ?? [];
  if (told.length === 0) return `Changed the ${what}`;
  if (told.every(({ kind }) => kind === "manifest")) return "Changed the design's settings";

  const noun = told === artboards ? "artboard" : told === others ? "file" : "folder";
  const kinds = TOLD.filter((happened) => told.some((file) => file.happened === happened));
  if (kinds.length > 1) {
    return kinds
      .map((happened, index) => {
        const count = told.filter((file) => file.happened === happened).length;
        return `${index === 0 ? counted(count, noun) : count} ${happened}`;
      })
      .join(", ");
  }
  const verb = VERBS[kinds[0]!];
  if (told.length > 2) return `${verb} ${counted(told.length, noun)}`;
  return `${verb} ${told.map(called).join(" and ")}`;
}

const LAYER_VERBS: Record<LayerChange["change"], string> = { added: "Added", removed: "Removed", updated: "Updated" };

/** "Updated the headline", "Added “Send again”": a layer that changed. */
export const layerWords = ({ change, phrase }: Pick<LayerChange, "change" | "phrase">): string => `${LAYER_VERBS[change]} ${phrase}`;

/** What is new about one artboard, once both of its versions are read. */
export interface ArtboardDiff {
  layers: LayerChange[];
  /** Its old name, when it has another now. */
  renamedFrom: string | null;
}

export function diffArtboards(before: ParsedArtboard, after: ParsedArtboard): ArtboardDiff {
  const layers = changedLayers(before, after);
  const renamedFrom = before.name && after.name && before.name !== after.name ? before.name : null;
  return { layers, renamedFrom };
}

/** The title of a change to one artboard and nothing else: "Updated the headline in “It bounced”". Null when the shorter one says it all. */
export function layersTitle(name: string, { layers, renamedFrom }: ArtboardDiff, root: string): string | null {
  if (layers.length === 0) return null;
  if (renamedFrom && layers.every(({ oid }) => oid === root)) return `Renamed “${renamedFrom}” to “${name}”`;
  if (layers.length === 1) {
    const [layer] = layers;
    // The artboard itself: its color, its size.
    if (layer!.oid === root) return null;
    // A layer often has the words the artboard is named after.
    return layer!.phrase === `“${name}”` ? layerWords(layer!) : `${layerWords(layer!)} in “${name}”`;
  }
  const kinds = new Set(layers.map(({ change }) => change));
  return `${kinds.size === 1 ? LAYER_VERBS[layers[0]!.change] : "Changed"} ${layers.length} layers in “${name}”`;
}

/** The one artboard a change is about, when it is about nothing else that has a picture: what `layersTitle` can name more exactly. */
export function onlyChangedArtboard(files: readonly ChangedFile[]): Pictured | null {
  const told = files.filter(({ kind }) => kind === "artboard" || kind === "file");
  const [only] = told;
  if (told.length !== 1 || only!.kind !== "artboard" || only!.happened !== "changed") return null;
  const saves = only!.changes.filter(({ kind }) => kind === "changed");
  return saves.length === 1 && saves[0]!.from !== null && saves[0]!.to !== null ? saves[0]! : null;
}

/** What changed in design.json, for a change to nothing else. */
export function manifestWords(before: { order: readonly string[]; brandKit?: string | null }, after: { order: readonly string[]; brandKit?: string | null }): string | null {
  if ((before.brandKit ?? null) !== (after.brandKit ?? null)) return "Changed the brand kit";
  const has = new Set(after.order);
  const had = new Set(before.order);
  const [was, is] = [before.order.filter((id) => has.has(id)), after.order.filter((id) => had.has(id))];
  return was.join() !== is.join() ? "Changed the order of the artboards" : null;
}

// On the page -------------------------------------------------------------------------------------

/** Between an artboard before and the same one after. */
export const PAIR_GAP = 24;

/**
 * How large the two are drawn, and whether one stands under the other: a wide one can only be read
 * at the whole width.
 */
export function pairLayout({ width, height }: { width: number; height: number | null }, room: number): { scale: number; stacked: boolean } {
  const beside = Math.min(1, (room - PAIR_GAP) / 2 / width);
  const under = Math.min(1, room / width);
  const isWide = height !== null && width > height * 1.2;
  return isWide && beside < 0.5 ? { scale: under, stacked: true } : { scale: beside, stacked: false };
}
