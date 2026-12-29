import { lineHunks } from "@/features/changes/line-diff";
import { lookOf, wordsOfChange, type Picture, type Pictured, type Texts } from "@/features/changes/picture-of";
import { openSheet, type Delimiter, type Sheet } from "@/features/changes/sheet-match";
import { sheetDiff, sheetPicture } from "@/features/changes/picture-sheet";
import { pagePicture, taskPicture, wordsMoved } from "@/features/changes/picture-text";
import type { LineWords } from "@/features/changes/thing-history";
import { wordDiff, wordsOf } from "@/features/changes/word-diff";
import { changeLine, pageChange } from "@/features/chats/change-lines";
import { descriptionOf, splitTaskText } from "@/features/tasks/task-text";

/*
 * What a line of a file's History says, once the two versions are read: the versions themselves carry
 * no words.
 */

export interface VersionWords {
  /** "3 changes · Pricing", "Moved to Done". Null when it can't be told. */
  title: string | null;
  /** The words that changed when they are few, else how many. */
  words: LineWords[];
  /** What the change put there, for a question about it. */
  came: string;
}

/** A chip with more letters than this says less than a count, and so do two that don't fit in a line. */
const SHORT = 28;
const LINE = 40;

const count = (number: number, one: string) => `${number.toLocaleString("en-US")} ${number === 1 ? one : `${one}s`}`;

/** What a change did, in words. `nameOf`: the people and agents a task's file names. */
export function versionWords(change: Pictured, texts: Texts, nameOf: (ref: string) => string | null): VersionWords {
  const { before, after } = texts;
  // A new file, one nobody reads as text, or one that can't be read.
  if (before === null || after === null) return { title: wordsOfChange(change, texts), words: [], came: "" };
  return { ...said(change, { before, after }, nameOf), came: wordsMoved(before, after).came.join("\n") };
}

function said(change: Pictured, { before, after }: { before: string; after: string }, nameOf: (ref: string) => string | null): Omit<VersionWords, "came"> {
  const title = wordsOfChange(change, { before, after });
  switch (lookOf(change)) {
    case "page":
      return { title, words: pageWords(before, after) };
    case "task":
      return taskWords(before, after, nameOf);
    case "lines":
      return { title, words: linesWords(before, after) };
    case "csv":
    case "tsv":
      return { title, words: sheetWords(before, after, lookOf(change) === "tsv" ? "\t" : ",", title) };
    default:
      return { title, words: [] };
  }
}

/** The changed words of a picture that is one line, when there are few of them. */
function fewWords(picture: Picture | null): LineWords[] | null {
  if (picture?.kind !== "words" || !("parts" in picture) || picture.more) return null;
  return few(picture.parts.filter(({ mark }) => mark));
}

/** What ends or joins sentences, at either end of a piece: ", for seven customers" is "for seven customers". */
const LOOSE = /^[\s,.;:!?…—–)\]}]+|[\s,.;:…—–([{]+$/gu;

/** The same for a line of text: each piece starts and ends at a word, unless the marks are all that changed. */
const fewInText = (picture: Picture | null): LineWords[] | null => fewWords(picture)?.map(({ text, mark }) => ({ text: text.replace(LOOSE, "") || text, mark })) ?? null;

function few(words: readonly LineWords[]): LineWords[] | null {
  const said = words.map(({ text, mark }) => ({ text: text.trim(), mark }));
  const isFew = said.length > 0 && said.length <= 2 && said.every(({ text }) => text && text.length <= SHORT) && said.reduce((sum, { text }) => sum + text.length, 0) <= LINE;
  return isFew ? said : null;
}

const wordCount = (pieces: readonly string[]) => pieces.reduce((sum, text) => sum + wordsOf(text).filter((word) => /[\p{L}\p{N}]/u.test(word.text)).length, 0);

function counted(went: number, came: number, one: string): LineWords[] {
  return [...(went > 0 ? [{ text: count(went, one), mark: "removed" as const }] : []), ...(came > 0 ? [{ text: count(came, one), mark: "added" as const }] : [])];
}

function pageWords(before: string, after: string): LineWords[] {
  const picture = fewInText(pagePicture(before, after));
  if (picture) return picture;
  const { went, came, moved } = wordsMoved(before, after);
  const words = counted(wordCount(went), wordCount(came), "word");
  return words.length === 0 && moved > 0 ? [{ text: `${count(moved, "line")} moved` }] : words;
}

function linesWords(before: string, after: string): LineWords[] {
  const places = lineHunks(before, after);
  const [only] = places;
  if (only && places.length === 1 && only.removed.length === 1 && only.added.length === 1) {
    const line = fewInText({ kind: "words", parts: wordDiff(only.removed[0]!, only.added[0]!) });
    if (line) return line;
  }
  const sum = (side: "removed" | "added") => places.reduce((all, place) => all + place[side].length, 0);
  return counted(sum("removed"), sum("added"), "line");
}

/** The value of a cell, what the rows are called that came or went, or how many did. */
function sheetWords(before: string, after: string, delimiter: Delimiter, title: string | null): LineWords[] {
  const cell = fewWords(sheetPicture(before, after, delimiter));
  if (cell) return cell;
  const [was, is] = [openSheet(before, delimiter), openSheet(after, delimiter)];
  const rows = sheetDiff(was, is)?.rows ?? [];
  const nameOf = (row: Sheet["rows"][number] | undefined) => row?.cells.find((value) => value.trim()) ?? "";
  const names = rows.flatMap(({ now, before: old }): LineWords[] =>
    now === undefined ? [{ text: nameOf(was.rows[old!]), mark: "removed" }] : old === undefined ? [{ text: nameOf(is.rows[now]), mark: "added" }] : [],
  );
  if (names.length === rows.length && few(names)) return few(names)!;
  // "2 rows added" has said it.
  if (/^\d+ rows? /.test(title ?? "")) return [];
  return counted(names.filter(({ mark }) => mark === "removed").length, names.filter(({ mark }) => mark === "added").length, "row");
}

/** What was set about a task says more than how much of its file changed. */
function taskWords(before: string, after: string, nameOf: (ref: string) => string | null): Omit<VersionWords, "came"> {
  const [was, is] = [splitTaskText(before), splitTaskText(after)];
  const fields = taskPicture(was.head, is.head, nameOf);
  const [text, newText] = [descriptionOf(was.body), descriptionOf(is.body)];
  const words = text === newText ? [] : pageWords(text, newText);
  if (fields?.kind === "words" && "parts" in fields) {
    const more = (fields.more ?? 0) > 0 ? ` and ${fields.more} more` : "";
    return { title: `${fieldsSaid(fields.parts)}${more}`, words };
  }
  return { title: text === newText ? null : changeLine("page", pageChange(text, newText)), words };
}

/** "Moved to Done · Assigned to Sam Taylor". What is only gone says so: "Due December 3 taken off". */
function fieldsSaid(parts: readonly LineWords[]): string {
  const fields: LineWords[][] = [[]];
  for (const part of parts) {
    const [first, ...rest] = part.mark ? [part.text] : part.text.split(" · ");
    fields[fields.length - 1]!.push({ ...part, text: first! });
    for (const text of rest) fields.push([{ text }]);
  }
  return fields
    .map((field) => {
      const isGone = field.some(({ mark }) => mark === "removed") && !field.some(({ mark }) => mark === "added");
      const said = field.filter(({ mark }) => isGone || mark !== "removed").map(({ text }) => text.trim());
      return `${said.filter(Boolean).join(" ")}${isGone ? " taken off" : ""}`;
    })
    .join(" · ");
}
