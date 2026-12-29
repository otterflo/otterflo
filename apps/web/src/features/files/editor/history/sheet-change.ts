import { cellAt, type Sheet } from "@/features/changes/sheet-match";
import { sheetDiff } from "@/features/changes/picture-sheet";
import type { Did } from "./page-change";

/*
 * One change to a sheet, as the sheet: every row and column there was or is, with what went and what
 * came, and the rows nobody touched folded. Rows and columns are followed by what is in them, as in the
 * small picture of the same change (features/changes/picture-sheet.ts).
 */

/** What a cell says, or what it said and says now. */
export type SheetCell = string | { before: string; after: string };

export interface SheetRow {
  key: string;
  /** Its number in the sheet as this version has it. Null for a row that went. */
  number: number | null;
  cells: SheetCell[];
  change?: Did;
}

/** Rows nobody changed, behind one line. */
export interface SheetFold {
  key: string;
  folded: SheetRow[];
}

export interface SheetChange {
  /** The names of the columns, when the first row has them. */
  head: SheetRow | null;
  /** What became of each column. */
  columns: (Did | null)[];
  rows: (SheetRow | SheetFold)[];
}

/** From so many rows in a row that nobody changed on, they are folded. */
const FEW = 4;

export const isFold = (row: SheetRow | SheetFold): row is SheetFold => "folded" in row;

const plain = (sheet: Sheet, index: number): SheetRow => ({
  key: `now-${index}`,
  number: index + 1,
  cells: Array.from({ length: sheet.width }, (_, column) => cellAt(sheet.rows[index]!, column)),
});

/** A sheet as it is, without anything marked. */
export function wholeSheet(sheet: Sheet): SheetChange {
  const [head = null, ...rows] = sheet.rows.map((_, index) => plain(sheet, index));
  return { head, columns: Array.from({ length: sheet.width }, () => null), rows };
}

/** What a change did to a sheet. Null when nobody would see any of it. */
export function sheetChange(before: Sheet, after: Sheet): SheetChange | null {
  const diff = sheetDiff(before, after);
  if (!diff) {
    // Another sheet altogether.
    const whole = wholeSheet(after);
    return { ...whole, rows: whole.rows.map((row) => ({ ...row, change: "added" as const })) };
  }
  if (diff.rows.length === 0 && diff.renamed.length === 0 && !diff.isSorted && diff.columns.every(({ now, before: old }) => now !== undefined && old !== undefined)) return null;

  const valueOf = (sheet: Sheet, row: number | undefined, column: number | undefined) => (row === undefined || column === undefined ? "" : cellAt(sheet.rows[row]!, column));
  const cellsOf = (now: number | undefined, old: number | undefined): SheetCell[] =>
    diff.columns.map((column) => {
      const [was, is] = [valueOf(before, old, column.before), valueOf(after, now, column.now)];
      // The color of a row or a column that came or went says it already.
      if (now === undefined || column.now === undefined) return was;
      return old === undefined || column.before === undefined || was === is ? is : { before: was, after: is };
    });

  const changed = new Map(diff.rows.flatMap((row) => (row.now === undefined ? [] : [[row.now, row]] as const)));
  const gone = diff.rows.filter((row) => row.now === undefined);
  const rows: (SheetRow & { isChanged: boolean })[] = [];
  const goneBefore = (place: number) => {
    while (gone[0] && gone[0].at < place) {
      const { before: old } = gone.shift()!;
      rows.push({ key: `was-${old}`, number: null, cells: cellsOf(undefined, old), change: "removed", isChanged: true });
    }
  };
  after.rows.forEach((_, now) => {
    goneBefore(now);
    const old = diff.from[now]!;
    rows.push({ key: `now-${now}`, number: now + 1, cells: cellsOf(now, old < 0 ? undefined : old), ...(changed.get(now) && old < 0 ? { change: "added" as const } : {}), isChanged: changed.has(now) });
  });
  goneBefore(Infinity);

  // The first row is the header, unless it is one of those that came or went.
  const head = rows[0] && !rows[0].change ? rows.shift()! : null;
  return {
    head: head && bare(head),
    columns: diff.columns.map(({ now, before: old }) => (now === undefined ? "removed" : old === undefined ? "added" : null)),
    rows: folding(rows),
  };
}

const bare = ({ isChanged: _, ...row }: SheetRow & { isChanged: boolean }): SheetRow => row;

/** The rows that changed with a neighbor at each side, and the others behind a line. */
function folding(rows: readonly (SheetRow & { isChanged: boolean })[]): (SheetRow | SheetFold)[] {
  const isNear = (index: number) => [index - 1, index, index + 1].some((near) => rows[near]?.isChanged);
  const out: (SheetRow | SheetFold)[] = [];
  for (let at = 0; at < rows.length; ) {
    let end = at;
    while (end < rows.length && !isNear(end)) end++;
    const rest = rows.slice(at, end).map(bare);
    if (rest.length >= FEW) out.push({ key: `fold-${rest[0]!.key}`, folded: rest });
    else out.push(...rest);
    if (end < rows.length) out.push(bare(rows[end]!));
    at = end + 1;
  }
  return out;
}
