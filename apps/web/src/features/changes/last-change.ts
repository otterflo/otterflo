import type { SheetChanges, TextHunk } from "@/features/files/diff";
import { groupVersions } from "@/features/files/history";
import type { Author, Version } from "@/lib/storage/types";
import { lineHunks } from "./line-diff";
import { cellAt, says, type Sheet } from "./sheet-match";
import { sheetDiff } from "./picture-sheet";

/*
 * What the bar in a page, a sheet or code stands beside: what someone else changed last, or an
 * agent. That is the newest stretch of saves in the file's history, against the version before it.
 * Never the reader's own typing, and nothing on a file that is all new. What was only taken out has
 * no bar: the line that stands there now was not changed.
 */

type Rows = ReadonlyArray<readonly string[]>;

/** Reads the open file. Null for what isn't there, or not for this person. */
export interface LastChangeReader {
  versions(): Promise<readonly Version[] | null>;
  text(version: number): Promise<string | null>;
  rows(version: number): Promise<Rows | null>;
}

export interface LastChange {
  /** The person, or the agent and whom it worked for. */
  by: Author;
  at: string;
  /** The version the marks are for, and the one it was compared with. */
  version: number;
  before: number;
  /** A page, a text or code: the changed lines, counted from 1. Empty for a sheet. */
  hunks: readonly TextHunk[];
  /** A sheet: its changed cells and the rows they are in, counted from 0. */
  sheet: SheetChanges | null;
}

/** A larger file isn't read twice for a mark. */
const MOST_BYTES = 1024 * 1024;

export async function readLastChange(reader: LastChangeReader, { isSheet, me }: { isSheet: boolean; me: string }): Promise<LastChange | null> {
  const versions = await reader.versions();
  const [newest] = groupVersions(versions ?? []);
  const after = newest?.[0];
  if (!versions || !newest || !after || (after.createdBy.userId === me && !after.createdBy.agent)) return null;
  const oldest = newest[newest.length - 1]!.version;
  const before = versions.find(({ version }) => version === oldest - 1);
  if (!before || Math.max(before.size, after.size) > MOST_BYTES) return null;

  const about = { by: after.createdBy, at: after.createdAt, version: after.version, before: before.version };
  if (isSheet) {
    const [was, is] = await Promise.all([reader.rows(before.version), reader.rows(after.version)]);
    return was && is && { ...about, hunks: [], sheet: changedCells(was, is) };
  }
  const [was, is] = await Promise.all([reader.text(before.version), reader.text(after.version)]);
  return was === null || is === null ? null : { ...about, hunks: changedStretches(was, is), sheet: null };
}

const isEmpty = (line: string) => line.trim() === "";

/** The stretches of lines that are new or say something else, without the empty lines at their ends. */
export function changedStretches(before: string, after: string): TextHunk[] {
  return lineHunks(before, after).flatMap(({ after: start, added, removed }) => {
    const first = added.findIndex((line) => !isEmpty(line));
    if (first === -1) return [];
    const last = added.findLastIndex((line) => !isEmpty(line));
    return [{ start: start + first, lines: last - first + 1, added: added.length, removed: removed.length }];
  });
}

const sheetOf = (rows: Rows): Sheet => ({ mark: "", rows: rows.map((cells) => ({ cells: [...cells], quoted: [], raw: "", ending: "" })), width: rows.reduce((most, row) => Math.max(most, row.length), 0) });

/** The cells that are new or say something else. A sort changes none, and a new column only its own. */
export function changedCells(before: Rows, after: Rows): SheetChanges {
  const [was, is] = [sheetOf(before), sheetOf(after)];
  const diff = sheetDiff(was, is);
  const cells = new Set<string>();
  const add = (row: number, column: number) => cells.add(`${row}:${column}`);
  const addRow = (row: number) => is.rows[row]!.cells.forEach((cell, column) => cell !== "" && add(row, column));
  if (!diff) is.rows.forEach((row, index) => says(row) && addRow(index));
  else {
    const isHeaded = !diff.rows.some((row) => row.now === 0);
    // The names of the columns: one that is new, and one that is called something else.
    if (isHeaded && is.rows[0]) for (const { now, before: old } of diff.columns) if (now !== undefined && cellAt(is.rows[0], now) !== "" && (old === undefined || diff.renamed.some((column) => column.now === now))) add(0, now);
    for (const row of diff.rows) {
      if (row.now === undefined) continue;
      if (row.before === undefined) addRow(row.now);
      else for (const index of row.cells) if (diff.columns[index]!.now !== undefined) add(row.now, diff.columns[index]!.now!);
    }
  }

  const rows = [...new Set([...cells].map((key) => Number(key.split(":")[0])))].sort((a, b) => a - b);
  const hunks: Array<{ row: number; rows: number }> = [];
  for (const row of rows) {
    const open = hunks[hunks.length - 1];
    if (open && open.row + open.rows === row) open.rows += 1;
    else hunks.push({ row, rows: 1 });
  }
  return { cells, hunks, count: cells.size };
}
