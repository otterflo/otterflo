import { formatField, scanDelimited } from "../../delimited";

/*
 * A CSV or TSV file as rows the table can edit, written back so that only what changed changes
 * (W67). Agents and spreadsheets share these files, so:
 *
 * - Every row keeps its original text. A row nobody edited is written back byte for byte, quotes,
 *   spacing and all. An edited row is written again with the file's delimiter, quoting a cell
 *   only when it must or when it was quoted before.
 * - Every row keeps the line break that followed it (CRLF, LF or CR), so a file with mixed line
 *   breaks keeps them. New rows take the file's first line break.
 * - The byte order mark, and the final line break or its absence, stay as they were.
 *
 * Rows are immutable: an edit returns a new document that shares every row it didn't touch.
 */

export type Delimiter = "," | "\t";

export interface SheetStyle {
  delimiter: Delimiter;
  /** The file's first line break: what new rows end with. */
  lineEnding: "\r\n" | "\n" | "\r";
  /** The file starts with a byte order mark. */
  bom: boolean;
  /** The file ends with a line break after its last row. */
  trailingNewline: boolean;
  /** Every cell of the file is in quotes (a "quote all" writer), so new cells are too. */
  quoteAll: boolean;
}

export interface SheetRow {
  readonly cells: readonly string[];
  /** For each cell, whether it is written in quotes. */
  readonly quoted: readonly boolean[];
  /** The row's original text, without its line break; null once the row is edited or new. */
  readonly raw: string | null;
  /** The line break that followed the row in the file, or "" (a new row, or the last row of a file without a final line break). */
  readonly ending: string;
}

export interface SheetDoc {
  readonly style: SheetStyle;
  readonly rows: readonly SheetRow[];
}

/** One cell to change, by row and column from 0. */
export interface CellEdit {
  row: number;
  column: number;
  value: string;
}

export function readSheet(text: string, delimiter: Delimiter): SheetDoc {
  const scanned = scanDelimited(text, delimiter);
  const rows: SheetRow[] = scanned.map((row) => ({
    cells: row.cells,
    quoted: row.quoted,
    raw: text.slice(row.start, row.end),
    ending: row.ending,
  }));
  const firstBreak = scanned.find((row) => row.ending !== "")?.ending;
  const last = scanned[scanned.length - 1];
  return {
    style: {
      delimiter,
      lineEnding: firstBreak === "\r\n" || firstBreak === "\r" ? firstBreak : "\n",
      bom: text.charCodeAt(0) === 0xfeff,
      trailingNewline: last ? last.ending !== "" : true,
      quoteAll: quotesEverything(rows),
    },
    rows,
  };
}

/** Every cell of the first rows that have any is quoted. */
function quotesEverything(rows: readonly SheetRow[]): boolean {
  let seen = 0;
  for (const row of rows) {
    if (row.raw === "") continue;
    if (!row.quoted.every(Boolean)) return false;
    if (++seen >= 50) break;
  }
  return seen > 0;
}

/** A row's text, without its line break. */
export function rowText(row: SheetRow, style: SheetStyle): string {
  if (row.raw !== null) return row.raw;
  // A lone empty cell is written as "" so the row isn't a blank line that readers skip.
  if (row.cells.length === 1 && row.cells[0] === "") return '""';
  return row.cells.map((cell, column) => formatField(cell, style.delimiter, row.quoted[column] ?? style.quoteAll)).join(style.delimiter);
}

export function writeSheet(doc: SheetDoc): string {
  const { rows, style } = doc;
  const parts: string[] = style.bom ? ["﻿"] : [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    parts.push(rowText(row, style));
    // Rows keep their own line break; one that had none gets the file's, except a last row in a
    // file that never ended with one.
    if (index < rows.length - 1 || style.trailingNewline) parts.push(row.ending || style.lineEnding);
  }
  return parts.join("");
}

/** A blank line has no cells: column edits leave it alone. */
function width(row: SheetRow): number {
  return row.raw === "" ? 0 : row.cells.length;
}

/** The widest row's number of cells. */
export function columnCount(doc: SheetDoc): number {
  let columns = 0;
  for (const row of doc.rows) columns = Math.max(columns, row.cells.length);
  return columns;
}

export function cellValue(doc: SheetDoc, row: number, column: number): string {
  return doc.rows[row]?.cells[column] ?? "";
}

/** An empty row as wide as the header row. */
export function blankRow(doc: SheetDoc): SheetRow {
  const columns = Math.max(1, doc.rows[0]?.cells.length ?? 0);
  return {
    cells: Array.from({ length: columns }, () => ""),
    quoted: Array.from({ length: columns }, () => doc.style.quoteAll),
    raw: null,
    ending: "",
  };
}

function withRows(doc: SheetDoc, rows: SheetRow[]): SheetDoc {
  return { style: doc.style, rows };
}

/**
 * Sets cells. A cell past the end of its row pads the row with empty cells; a row past the end
 * of the file adds rows. Rows whose cells don't change keep their text. Returns `doc` itself
 * when nothing changes.
 */
export function setCells(doc: SheetDoc, edits: readonly CellEdit[]): SheetDoc {
  const byRow = new Map<number, CellEdit[]>();
  for (const edit of edits) {
    if (edit.row < 0 || edit.column < 0) continue;
    const list = byRow.get(edit.row);
    if (list) list.push(edit);
    else byRow.set(edit.row, [edit]);
  }
  let rows: SheetRow[] | null = null;
  // Grow the file first if an edit puts a value past its end.
  let lastRow = -1;
  for (const edit of edits) if (edit.value !== "" && edit.column >= 0) lastRow = Math.max(lastRow, edit.row);
  if (lastRow >= doc.rows.length) {
    rows = [...doc.rows];
    while (rows.length <= lastRow) rows.push(blankRow(doc));
  }
  for (const [index, list] of byRow) {
    const current = (rows ?? doc.rows)[index];
    if (!current) continue;
    const cells = [...current.cells];
    const quoted = [...current.quoted];
    let changed = false;
    for (const { column, value } of list) {
      if (column >= cells.length || current.raw === "") {
        if (value === "") continue;
        // A blank line becomes a row with cells; a short row grows to reach the column.
        if (current.raw === "" && cells.length === 1) quoted[0] = doc.style.quoteAll;
        while (cells.length <= column) {
          cells.push("");
          quoted.push(doc.style.quoteAll);
        }
      }
      if (cells[column] === value) continue;
      cells[column] = value;
      changed = true;
    }
    if (!changed) continue;
    rows ??= [...doc.rows];
    rows[index] = { cells, quoted, raw: null, ending: current.ending };
  }
  return rows ? withRows(doc, rows) : doc;
}

/** Inserts empty rows before `at`. */
export function insertRows(doc: SheetDoc, at: number, count = 1): SheetDoc {
  if (count <= 0) return doc;
  const rows = [...doc.rows];
  rows.splice(Math.max(0, Math.min(at, rows.length)), 0, ...Array.from({ length: count }, () => blankRow(doc)));
  return withRows(doc, rows);
}

/** A copy of a row right below it, written exactly as the original. */
export function duplicateRow(doc: SheetDoc, index: number): SheetDoc {
  const row = doc.rows[index];
  if (!row) return doc;
  const rows = [...doc.rows];
  rows.splice(index + 1, 0, { ...row });
  return withRows(doc, rows);
}

export function deleteRows(doc: SheetDoc, indexes: readonly number[]): SheetDoc {
  const gone = new Set(indexes.filter((index) => index >= 0 && index < doc.rows.length));
  if (gone.size === 0) return doc;
  return withRows(
    doc,
    doc.rows.filter((_, index) => !gone.has(index)),
  );
}

/** The rows in a new order (`order[i]` is the old index of the new row i). Rows keep their text. */
export function reorderRows(doc: SheetDoc, order: readonly number[]): SheetDoc {
  if (order.every((from, index) => from === index)) return doc;
  return withRows(
    doc,
    order.map((from) => doc.rows[from]!),
  );
}

/**
 * Inserts an empty column before `at`. Rows with cells at or after `at` shift right; shorter rows
 * have nothing there and stay as they are. The header row always gets the new cell, so the
 * column shows.
 */
export function insertColumn(doc: SheetDoc, at: number): SheetDoc {
  if (at < 0) return doc;
  const rows = doc.rows.map((row, index) => {
    const cells = width(row);
    if (cells > at) {
      return {
        cells: [...row.cells.slice(0, at), "", ...row.cells.slice(at)],
        quoted: [...row.quoted.slice(0, at), doc.style.quoteAll, ...row.quoted.slice(at)],
        raw: null,
        ending: row.ending,
      };
    }
    if (index === 0) {
      const padded = cells === 0 ? [] : [...row.cells];
      const quoted = cells === 0 ? [] : [...row.quoted];
      while (padded.length <= at) {
        padded.push("");
        quoted.push(doc.style.quoteAll);
      }
      return { cells: padded, quoted, raw: null, ending: row.ending };
    }
    return row;
  });
  return withRows(doc, rows);
}

/** Removes a column. Rows too short to have a cell there stay as they are. */
export function deleteColumn(doc: SheetDoc, at: number): SheetDoc {
  if (at < 0) return doc;
  let changed = false;
  const rows = doc.rows.map((row) => {
    if (width(row) <= at) return row;
    changed = true;
    if (row.cells.length === 1) return { cells: [""], quoted: [false], raw: "", ending: row.ending };
    return {
      cells: row.cells.filter((_, column) => column !== at),
      quoted: row.quoted.filter((_, column) => column !== at),
      raw: null,
      ending: row.ending,
    };
  });
  return changed ? withRows(doc, rows) : doc;
}

export type SortDirection = "asc" | "desc";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const NUMBER = /^[-+]?(\d[\d,]*\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function asNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!NUMBER.test(trimmed)) return null;
  const number = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(number) ? number : null;
}

/** Compares two cells for sorting: numbers as numbers, text in the reader's language. */
export function compareCells(a: string, b: string): number {
  const x = asNumber(a);
  const y = asNumber(b);
  if (x !== null && y !== null) return x - y;
  if (x !== null) return -1;
  if (y !== null) return 1;
  return collator.compare(a, b);
}

/**
 * The order of rows sorted by a column, the header row first: `order[i]` is the index of the row
 * that goes at i. Empty cells go last either way, and equal cells keep their order.
 */
export function sortedOrder(doc: SheetDoc, column: number, direction: SortDirection): number[] {
  if (doc.rows.length === 0) return [];
  const body = doc.rows.map((_, index) => index).slice(1);
  const sign = direction === "asc" ? 1 : -1;
  body.sort((a, b) => {
    const x = cellValue(doc, a, column).trim();
    const y = cellValue(doc, b, column).trim();
    if (x === "" || y === "") return x === y ? a - b : x === "" ? 1 : -1;
    return sign * compareCells(x, y) || a - b;
  });
  return [0, ...body];
}
