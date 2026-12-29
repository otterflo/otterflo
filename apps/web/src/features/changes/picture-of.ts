import type { ChangePictureContent } from "@otterflo/ui/components/change-picture";
import { artboardChange, changeLine, pageChange, textChange } from "@/features/chats/change-lines";
import { isTaskFilePath } from "@/features/files/display-name";
import { fileKind } from "@/features/files/file-kinds";
import { documentTitle } from "@/features/home/words";
import { extensionOf } from "@/lib/files/media-types";
import { isArtboardPath, isMade, type Change } from "./change";
import { newSheetPicture, sheetPicture, sheetWords } from "./picture-sheet";
import { linesPicture, newPagePicture, newTaskPicture, pagePicture, taskPicture, textPicture } from "./picture-text";

/*
 * What a change looks like, small: the content for the shared picture (`ChangePicture`), from the
 * text before the change and the text after it. A few words, at most five lines or rows, and how
 * much more there is. Plain data and no loading: ./use-change-picture.tsx reads the files, and
 * draws the kinds that aren't text.
 */

/** What `ChangePicture` draws, and how much more there is: `<ChangePicture {...picture} />`. */
export type Picture = ChangePictureContent & { more?: number };

/** A change someone looks at. */
export interface Pictured extends Change {
  mediaType?: string | null;
}

/** The file's text before the change and after it. Null: it wasn't there, or can't be read. */
export interface Texts {
  before: string | null;
  after: string | null;
}

export interface PictureOptions {
  /** The name of a person or an agent a task's file names (`user:<id>`, `agent:<id>`). Null when it isn't known. */
  nameOf?: (ref: string) => string | null;
}

/** How a change is looked at. `names`, `image` and `artboard` need more than two texts, or less. */
export type Look = "names" | "page" | "task" | "csv" | "tsv" | "lines" | "image" | "artboard";

const nameAt = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Null: there is nothing small to see, as for a deleted file, a PDF or a big spreadsheet. */
export function lookOf(change: Pictured): Look | null {
  if (change.kind === "moved") return "names";
  if (change.kind === "deleted") return null;
  if (isArtboardPath(change.path)) return "artboard";
  if (isTaskFilePath(change.path)) return "task";
  const kind = fileKind(nameAt(change.path), change.mediaType);
  if (kind === "markdown") return "page";
  if (kind === "text") return "lines";
  return kind === "csv" || kind === "tsv" || kind === "image" ? kind : null;
}

/** Text that reads like a letter, not like code. */
const PROSE = new Set(["", "txt", "text"]);

const delimiterOf = (look: "csv" | "tsv") => (look === "tsv" ? "\t" : ",");

/** The picture of a change, from its texts. Null when there is nothing to see, or it can't be known. */
export function pictureOf(change: Pictured, { before, after }: Texts, { nameOf = () => null }: PictureOptions = {}): Picture | null {
  const look = lookOf(change);
  if (look === "names") return namesPicture(change);
  if (look === null || look === "image" || look === "artboard" || after === null) return null;
  if (before === null) {
    if (!isMade(change)) return null;
    if (look === "page") return newPagePicture(after);
    if (look === "task") return newTaskPicture(after);
    return look === "lines" ? linesPicture("", after, isCode(change)) : newSheetPicture(after, delimiterOf(look));
  }
  if (look === "page") return pagePicture(before, after);
  if (look === "task") return taskPicture(before, after, nameOf);
  return look === "lines" ? linesPicture(before, after, isCode(change)) : sheetPicture(before, after, delimiterOf(look));
}

const isCode = ({ path }: Change) => !PROSE.has(extensionOf(nameAt(path)));

/** The old name struck out and the new one; the folders when only those differ, and both when both do. */
function namesPicture({ path, before }: Pictured): Picture | null {
  if (!before) return null;
  const placeOf = (at: string) => at.split("/").filter(Boolean);
  const [old, now] = [before.path ? placeOf(before.path) : [before.name], placeOf(path)];
  const [name, folder] = [now[now.length - 1] ?? "", now.slice(0, -1).join(" / ")];
  const was = old.slice(0, -1).join(" / ");
  const isMoved = before.path !== undefined && was !== folder;
  if (!isMoved && before.name === name) return null;
  const [from, to] = !isMoved ? [before.name, name] : before.name === name ? [was, folder] : [old.join(" / "), now.join(" / ")];
  return { kind: "words", parts: [{ text: from, mark: "removed" }, { text: to, mark: "added" }] };
}

/** So many files are listed. */
const MOST_FILES = 4;

/** Several files, as a repo's change or a run's has them: their names, with their lines where they were counted. */
export function filesPicture(files: readonly (string | { name: string; added?: number | null; removed?: number | null })[]): Picture | null {
  if (files.length === 0) return null;
  return { kind: "files", names: files.slice(0, MOST_FILES), ...(files.length > MOST_FILES ? { more: files.length - MOST_FILES } : {}) };
}

/** What a routine is told to do, line by line; else its name or its description. Its other settings are words, not a picture. */
export function routinePicture({ before, after }: { before: object | null; after: object | null }): Picture | null {
  for (const field of ["instruction", "name", "description"]) {
    const [was, is] = [before, after].map((side) => (side as Record<string, unknown> | null)?.[field]);
    if (typeof was !== "string" || typeof is !== "string" || was === is) continue;
    const picture = textPicture(was, is);
    if (picture) return picture;
  }
  return null;
}

/** How many things a picture shows or counts, by the rule its own `more` follows: an old and a new line together are one, except in code. */
export function amountOf(picture: Picture): number {
  const shown = () => {
    if (picture.kind === "files") return picture.names.length;
    if (picture.kind === "rows") return picture.rows.filter(({ cells, mark }) => mark || cells.some((cell) => typeof cell !== "string")).length;
    if (picture.kind !== "lines") return 1;
    const { lines, code } = picture;
    return lines.filter(({ mark }, index) => mark && (code || mark === "removed" || lines[index - 1]?.mark !== "removed")).length;
  };
  return shown() + (picture.more ?? 0);
}

/** What kind of file is new. */
const NEW = { page: "New page", task: "New task", csv: "New sheet", tsv: "New sheet", lines: "New file", image: "New picture" } as const;

/**
 * What changed, in a few words, for a line whose title is the file's own name already: "2 rows
 * added", "3 changes · Pricing", "New version" for a file nobody reads as text. Null when it can't
 * be known.
 */
export function wordsOfChange(change: Pictured, { before, after }: Texts): string | null {
  const look = lookOf(change);
  if (look === "names" || change.kind === "deleted") return null;
  if (isMade(change) && look !== "artboard") return look ? NEW[look] : fileKind(nameAt(change.path), change.mediaType) === "xlsx" ? "New sheet" : "New file";
  if (look === null || look === "image") return "New version";
  if (after === null || (before === null && !isMade(change))) return null;
  if (look === "artboard") {
    const summary = artboardChange(before, after);
    return changeLine("artboard", summary, summary.where);
  }
  if (look === "csv" || look === "tsv") return sheetWords(before!, after, delimiterOf(look));
  if (look === "lines") return changeLine("text", textChange(before, after));
  return changeLine("page", pageChange(before, after, documentTitle(nameAt(change.path), after)));
}
