import { sheetPlace } from "@/features/chats/change-lines";
import type { Picture } from "./picture-of";
import { cellAt, inOrder, matchColumns, matchRows, openSheet, says, withDeleted, type Delimiter, type Entry, type Sheet } from "./sheet-match";
import { aroundChange, wordDiff } from "./word-diff";

/*
 * What changed in a sheet: its rows and columns followed by what is in them, as Undo does, so a new
 * column in the middle or a sort doesn't make every cell a change.
 */

/** Rows shown, whatever happened to them. */
const MOST_ROWS = 3;

export interface SheetDiff {
  before: Sheet;
  after: Sheet;
  /** Every column there was or is, the ones that went beside their old neighbor. */
  columns: Entry[];
  /** The rows that came (only `now`), went (only `before`) or have another cell, in order. `at`: among the rows there are now, half a row behind its old neighbor for one that went. */
  rows: Array<Entry & { cells: number[]; at: number }>;
  /** For each row there is now the row it was, or -1. */
  from: number[];
  /** Columns with another name. */
  renamed: Entry[];
  isSorted: boolean;
}

/** Null when the two have nothing in common, not even a column. */
export function sheetDiff(before: Sheet, after: Sheet): SheetDiff | null {
  const match = before.rows.length === 0 ? null : matchColumns(after, before);
  if (!match) return null;
  const there = new Set(match);
  const lost = Array.from({ length: before.width }, (_, column) => column).filter((column) => !there.has(column));
  const columns = withDeleted(match.map((column, now) => (column < 0 ? { now } : { now, before: column })), lost);
  const { to } = matchRows(after, before, match);

  const [oldHead, newHead] = [before.rows[0], after.rows[0]];
  const headed = Boolean(oldHead && newHead && to[0] === 0);
  const renamed = headed ? columns.filter((column) => column.now !== undefined && column.before !== undefined && cellAt(newHead!, column.now) !== cellAt(oldHead!, column.before)) : [];
  const found: Array<Entry & { cells: number[]; at: number }> = [];
  after.rows.forEach((row, now) => {
    const old = to[now]!;
    if (old < 0) {
      if (says(row)) found.push({ now, cells: [], at: now });
      return;
    }
    if (now === 0 && headed) return;
    const cells = columns.flatMap((column, index) => (valueOf(before.rows[old]!, column.before) === valueOf(row, column.now) ? [] : [index]));
    if (cells.length > 0) found.push({ now, before: old, cells, at: now });
  });
  // One that went stands behind its old neighbor.
  const nowOf = new Map(to.map((old, now) => [old, now]));
  let neighbor = -1;
  before.rows.forEach((row, old) => {
    const now = nowOf.get(old);
    if (now !== undefined) neighbor = now;
    else if (says(row)) found.push({ before: old, cells: [], at: neighbor + 0.5 });
  });
  const kept = (places: readonly number[]) => places.filter((place) => place >= 0);
  return { before, after, columns, rows: found.sort((a, b) => a.at - b.at), from: to, renamed, isSorted: !inOrder(kept(to)) || !inOrder(kept(match)) };
}

const valueOf = (row: { cells: string[] }, column: number | undefined) => (column === undefined ? "" : (row.cells[column] ?? ""));
const short = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);

const isNew = (row: Entry) => row.before === undefined;
const isGone = (row: Entry) => row.now === undefined;
/** The columns that came or went. */
const otherColumns = ({ columns }: SheetDiff) => columns.filter((column) => column.now === undefined || column.before === undefined);
const headOf = ({ before, after }: SheetDiff, column: Entry) => short(column.now !== undefined ? valueOf(after.rows[0] ?? { cells: [] }, column.now) : valueOf(before.rows[0] ?? { cells: [] }, column.before));

export function sheetPicture(before: string, after: string, delimiter: Delimiter): Picture | null {
  const diff = sheetDiff(openSheet(before, delimiter), openSheet(after, delimiter));
  if (!diff) return newSheetPicture(after, delimiter);
  const { columns, rows, renamed, isSorted } = diff;
  const cells = rows.reduce((sum, row) => sum + row.cells.length, 0);
  if (rows.length === 0) {
    if (renamed[0]) {
      const words = [{ text: headOf(diff, { before: renamed[0].before }), mark: "removed" as const }, { text: headOf(diff, renamed[0]), mark: "added" as const }].filter(({ text }) => text);
      return { kind: "words", parts: words, ...(renamed.length > 1 ? { more: renamed.length - 1 } : {}) };
    }
    return isSorted ? { kind: "words", parts: [{ text: `The same ${inOrder(columns.flatMap((column) => column.before ?? [])) ? "rows" : "columns"} in a new order` }] } : null;
  }

  // One cell: the name of its row, then its words.
  const only = rows[0]!;
  if (rows.length === 1 && cells === 1 && renamed.length === 0 && otherColumns(diff).length === 0) {
    const place = columns[only.cells[0]!]!;
    const [was, is] = [short(valueOf(diff.before.rows[only.before!]!, place.before)), short(valueOf(diff.after.rows[only.now!]!, place.now))];
    const name = only.cells[0] === 0 ? "" : short(valueOf(diff.after.rows[only.now!]!, columns[0]!.now)).slice(0, 80);
    const { parts, more } = aroundChange(wordDiff(was, is));
    const [first, ...rest] = parts;
    const words = name === "" || !first ? parts : first.mark ? [{ text: `${name} ` }, first, ...rest] : [{ text: `${name} ${first.text}` }, ...rest];
    return { kind: "words", parts: words, ...(more > 0 ? { more } : {}) };
  }

  // Rows. What they are called stands first, then the columns with something new in them.
  const named = Math.max(0, columns.findIndex((column) => column.now !== undefined && column.before !== undefined));
  const news = new Set(rows.flatMap((row) => row.cells));
  const places = columns.map((_, index) => index);
  const order = news.size === 0 ? places : [named, ...places.filter((index) => index !== named && news.has(index)), ...places.filter((index) => index !== named && !news.has(index))];
  const shown = rows.slice(0, MOST_ROWS).map((row) => ({
    cells: order.map((index) => {
      const was = isNew(row) ? "" : short(valueOf(diff.before.rows[row.before!]!, columns[index]!.before));
      const is = isGone(row) ? "" : short(valueOf(diff.after.rows[row.now!]!, columns[index]!.now));
      return row.cells.includes(index) ? { before: was, after: is } : isGone(row) ? was : is;
    }),
    ...(isNew(row) ? { mark: "added" as const } : isGone(row) ? { mark: "removed" as const } : {}),
  }));
  // The first row is the header, unless it is one of the rows that came or went.
  const headed = !rows.some((row) => (row.now === 0 && isNew(row)) || (row.before === 0 && isGone(row)));
  return { kind: "rows", ...(headed ? { header: order.map((index) => headOf(diff, columns[index]!)) } : {}), rows: shown, ...(rows.length > MOST_ROWS ? { more: rows.length - MOST_ROWS } : {}) };
}

/** A new sheet's first rows, under its header. */
export function newSheetPicture(text: string, delimiter: Delimiter): Picture | null {
  const [head, ...rows] = openSheet(text, delimiter).rows.filter(says).map((row) => row.cells.map(short));
  if (!head) return null;
  if (rows.length === 0) return { kind: "rows", rows: [{ cells: head, mark: "added" }] };
  return { kind: "rows", header: head, rows: rows.slice(0, MOST_ROWS).map((cells) => ({ cells, mark: "added" })), ...(rows.length > MOST_ROWS ? { more: rows.length - MOST_ROWS } : {}) };
}

const counted = (count: number, one: string) => `${count.toLocaleString("en-US")} ${one}${count === 1 ? "" : "s"}`;

/** Only columns came or went: no row did, and no cell of the others changed. */
function isOnlyColumns(diff: SheetDiff): boolean {
  const others = otherColumns(diff);
  return others.length > 0 && diff.renamed.length === 0 && diff.rows.every((row) => !isNew(row) && !isGone(row) && row.cells.every((index) => others.includes(diff.columns[index]!)));
}

/** Each row that came or went, each cell that changed in the others, each new name. */
const changesIn = ({ rows, renamed }: SheetDiff) => rows.reduce((sum, row) => sum + Math.max(1, row.cells.length), 0) + renamed.length;

/** A sheet that was read as its cells. */
const sheetOf = (rows: readonly (readonly string[])[]): Sheet => ({
  mark: "",
  rows: rows.map((cells) => ({ cells: [...cells], quoted: [], raw: "", ending: "" })),
  width: rows.reduce((most, cells) => Math.max(most, cells.length), 0),
});

/**
 * How many changes there are in a sheet, counted as its words count them: two rows that came are 2,
 * a new column is 1, and so is a new order. Null when the two have nothing in common.
 */
export function sheetCount(before: readonly (readonly string[])[], after: readonly (readonly string[])[]): number | null {
  const diff = sheetDiff(sheetOf(before), sheetOf(after));
  if (!diff) return null;
  if (isOnlyColumns(diff)) return otherColumns(diff).length;
  return changesIn(diff) || (diff.isSorted ? 1 : 0);
}

/** What changed in a sheet in a few words: "2 rows added", "3 changes · Reorder". Null when nothing did. */
export function sheetWords(before: string, after: string, delimiter: Delimiter): string | null {
  const diff = sheetDiff(openSheet(before, delimiter), openSheet(after, delimiter));
  if (!diff) return "New rows and columns";
  const { columns, rows, renamed, isSorted } = diff;
  if (isOnlyColumns(diff)) {
    const others = otherColumns(diff);
    const names = others.map((column) => headOf(diff, column)).filter(Boolean);
    const title = others.every((column) => column.before === undefined) ? (others.length === 1 ? "New column" : "New columns") : others.every((column) => column.now === undefined) ? (others.length === 1 ? "Column removed" : "Columns removed") : "Other columns";
    return names.length > 0 ? `${title} · ${names.slice(0, 3).join(", ")}` : title;
  }
  if (rows.length === 0) return renamed[0] ? `Column renamed · ${headOf(diff, renamed[0])}` : isSorted ? "Rows in a new order" : null;
  if (rows.every(isNew)) return `${counted(rows.length, "row")} added`;
  if (rows.every(isGone)) return `${counted(rows.length, "row")} removed`;
  const cells = rows.flatMap((row) => (row.now === undefined ? [] : row.cells.flatMap((index) => (columns[index]!.now === undefined ? [] : [`${row.now}:${columns[index]!.now}`]))));
  const place = sheetPlace(new Set(cells), diff.after.rows.map((row) => row.cells));
  const count = counted(changesIn(diff), "change");
  return place ? `${count} · ${place}` : count;
}
