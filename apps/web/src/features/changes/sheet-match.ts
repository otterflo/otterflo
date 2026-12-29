import { scanDelimited, type DelimitedRow } from "@/features/files/delimited";
import { matchUnits, tally } from "./merge-units";

/*
 * Which columns and rows of two sheets are the same: by what is in them, not by where they stand
 * or what they are called, so a sort, a new column in the middle or another name doesn't matter.
 */

export type Delimiter = "," | "\t";

export interface Row {
  cells: string[];
  quoted: boolean[];
  /** The row as it is written, without its line end. */
  raw: string;
  ending: string;
}

export interface Sheet {
  mark: string;
  rows: Row[];
  width: number;
}

export const BYTE_ORDER_MARK = "\uFEFF";

export function openSheet(text: string, delimiter: Delimiter): Sheet {
  const rows = scanDelimited(text, delimiter).map(({ cells, quoted, start, end, ending }: DelimitedRow) => ({ cells, quoted, raw: text.slice(start, end), ending }));
  return { mark: text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : "", rows, width: rows.reduce((most, row) => Math.max(most, row.cells.length), 0) };
}

export const cellAt = (row: Row, column: number) => row.cells[column] ?? "";
export const headsOf = (sheet: Sheet) => sheet.rows[0]?.cells ?? [];
/** The rows below the header. */
export const bodyOf = (sheet: Sheet) => sheet.rows.slice(1);
export const says = (row: Row) => row.cells.some((cell) => /[\p{L}\p{N}]/u.test(cell));

/** Worked out once for a sheet and some of its columns: a big one is asked about again and again. */
export function onceFor<T>(work: (sheet: Sheet, columns: readonly number[]) => T): (sheet: Sheet, columns: readonly number[]) => T {
  const done = new WeakMap<Sheet, Map<string, T>>();
  return (sheet, columns) => {
    const own = done.get(sheet) ?? new Map<string, T>();
    done.set(sheet, own);
    const key = columns.join();
    if (!own.has(key)) own.set(key, work(sheet, columns));
    return own.get(key)!;
  };
}

/** What each row says in these columns, as one text. */
export const keysOf = onceFor((sheet, columns) => sheet.rows.map((row) => JSON.stringify(columns.map((column) => cellAt(row, column)))));
/** The names only one has, with its place. */
const onlyOnes = (names: readonly string[]): ReadonlyMap<string, number> => {
  const counts = tally(names);
  return new Map(names.flatMap((name, place) => (name && counts.get(name) === 1 ? [[name, place] as const] : [])));
};
export const columnNames = onceFor((sheet) => onlyOnes(headsOf(sheet)));
/** The same for the rows, by what is in the first of these columns. */
export const rowNames = onceFor((sheet, [column]) => onlyOnes(column === undefined ? [] : sheet.rows.map((row) => cellAt(row, column))));

export const inOrder = (places: readonly number[]) => places.every((place, index) => index === 0 || place > places[index - 1]!);

// Columns -------------------------------------------------------------------------------------

/** How much of two columns is the same, whatever the order of the rows: 0 to 1. Rows that only one of the sheets has don't count. */
export function columnsAlike(a: Sheet, column: number, b: Sheet, other: number): number {
  const mine = tally(bodyOf(a).map((row) => cellAt(row, column)).filter(Boolean));
  const theirs = tally(bodyOf(b).map((row) => cellAt(row, other)).filter(Boolean));
  const [size, otherSize] = [mine, theirs].map((counts) => [...counts.values()].reduce((sum, count) => sum + count, 0)) as [number, number];
  // Two empty ones are the same column only when neither has a name.
  if (size === 0 && otherSize === 0) return a.rows[0] && b.rows[0] && (cellAt(a.rows[0], column) || cellAt(b.rows[0], other)) ? 0 : 1;
  let shared = 0;
  for (const [value, count] of mine) shared += Math.min(count, theirs.get(value) ?? 0);
  return shared / Math.max(1, Math.min(size, otherSize));
}

/** The columns of the second sheet that stand where a column of the first would, and are no other one's. */
function freeBeside(to: readonly number[], taken: ReadonlySet<number>, column: number, width: number): number[] {
  let [previous, next] = [column - 1, column + 1];
  while (previous >= 0 && to[previous] === -1) previous--;
  while (next < to.length && to[next] === -1) next++;
  const found = new Set<number>();
  for (let other = previous < 0 ? 0 : to[previous]! + 1; other < width && !taken.has(other); other++) found.add(other);
  for (let other = next < to.length ? to[next]! - 1 : width - 1; other >= 0 && !taken.has(other); other--) found.add(other);
  return [...found];
}

/** For each column of `a`, the same column in `b`, or -1. Null when they have nothing in common. */
export function matchColumns(a: Sheet, b: Sheet): number[] | null {
  const heads = [a, b].map((sheet) => Array.from({ length: sheet.width }, (_, column) => (sheet.rows[0] ? cellAt(sheet.rows[0], column) : "")));
  const [mine, theirs] = heads as [string[], string[]];
  if (mine.length === theirs.length && mine.every((name, column) => name === theirs[column])) return mine.map((_, column) => column);

  const to = new Array<number>(a.width).fill(-1);
  const taken = new Set<number>();
  const pair = (column: number, other: number) => {
    to[column] = other;
    taken.add(other);
  };
  const [counts, others] = [tally(mine), tally(theirs)];
  mine.forEach((name, column) => {
    if (name && counts.get(name) === 1 && others.get(name) === 1) pair(column, theirs.indexOf(name));
  });
  // A column with another name, or without one, is the same when it stands between the same columns and holds the same.
  for (let column = 0; column < a.width; column++) {
    if (to[column] !== -1) continue;
    const [best] = freeBeside(to, taken, column, b.width).map((other) => ({ other, share: columnsAlike(a, column, b, other) })).sort((x, y) => y.share - x.share || x.other - y.other);
    if (best && best.share >= 0.5) pair(column, best.other);
  }
  return a.width > 0 && b.width > 0 && taken.size === 0 ? null : to;
}

// Rows ----------------------------------------------------------------------------------------

/** Which columns and rows of a sheet are nothing new: they were there before, name and all, and came back. */
export interface Known {
  columns: ReadonlySet<number>;
  rows: ReadonlySet<number>;
}

export interface RowMatch {
  /** For each row of `a`, the same row in `b`, or -1. */
  to: number[];
  /** The rows of `b` that no row of `a` says word for word: new ones and changed ones. */
  fresh: number[];
  /** Asks of a row that has none whether it may be there after all: something new stands in its place, or holds a part of it. */
  mayBe: (known: Known) => (row: number) => boolean;
  /** Whether a row of `a` may be a row of `b`, moved and changed: it has its name, or half of what is in it. */
  isLike: (row: number, other: number) => boolean;
}

/** How far down a changed row is looked for. */
const REACH = 50;

export function matchRows(a: Sheet, b: Sheet, columns: readonly number[]): RowMatch {
  const shared = columns.flatMap((other, column) => (other < 0 ? [] : [[column, other] as const]));
  const [own, there] = [shared.map(([column]) => column), shared.map(([, other]) => other)];
  const [mine, theirs] = [keysOf(a, own), keysOf(b, there)];
  const to = new Array<number>(a.rows.length).fill(-1);
  const taken = new Set<number>();
  const pair = (row: number, other: number) => {
    to[row] = other;
    taken.add(other);
  };
  const pairs = matchUnits(mine, theirs);
  for (const [row, other] of pairs) pair(row, other);

  // Moved, as a sort does it: the same row. Of several like it any will do.
  const loose = new Map<string, number[]>();
  theirs.forEach((key, other) => {
    if (!taken.has(other)) loose.set(key, [...(loose.get(key) ?? []), other]);
  });
  mine.forEach((key, row) => {
    const other = to[row] === -1 ? loose.get(key)?.shift() : undefined;
    if (other !== undefined) pair(row, other);
  });

  const fresh = theirs.flatMap((_, other) => (taken.has(other) ? [] : [other]));

  // Changed: at the same place with the name (its first cell) that only this row has, or with most
  // of it the same; anywhere else with the name and at least half of it.
  const [myNames, theirNames] = [rowNames(a, own.slice(0, 1)), rowNames(b, there.slice(0, 1))];
  const nameOf = (row: number) => (shared[0] ? cellAt(a.rows[row]!, shared[0][0]) : "");
  const namesake = (row: number) => (myNames.get(nameOf(row)) === row ? theirNames.get(nameOf(row)) : undefined);
  const named = (row: number, other: number) => namesake(row) === other;
  /** How much of two rows is the same: 0 to 1. */
  const alike = (row: number, other: number) => {
    let same = 0;
    let filled = 0;
    for (const [column, there] of shared) {
      const [x, y] = [cellAt(a.rows[row]!, column), cellAt(b.rows[other]!, there)];
      if (!x && !y) continue;
      filled++;
      if (x === y) same++;
    }
    return filled === 0 ? 0 : same / filled;
  };
  /** The rows between the same neighbors as a row of `a`, on both sides: from, up to. */
  const edges = [[-1, -1] as const, ...pairs, [a.rows.length, b.rows.length] as const];
  const gapOf = (row: number) => {
    let low = 0;
    let high = edges.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (edges[middle]![0] < row) low = middle;
      else high = middle;
    }
    return { mine: [edges[low]![0] + 1, edges[high]![0]] as const, theirs: [edges[low]![1] + 1, edges[high]![1]] as const };
  };
  /** The rows in a gap that have no partner yet, as far as they are looked at. */
  const open = ([from, end]: readonly [number, number], isTaken: (index: number) => boolean) =>
    Array.from({ length: Math.max(0, Math.min(end - from, REACH)) }, (_, index) => from + index).filter((index) => !isTaken(index));
  const pairChanged = (isEnough: (share: number, gap: ReturnType<typeof gapOf>, free: readonly number[]) => boolean) =>
    a.rows.forEach((_, row) => {
      if (to[row] !== -1) return;
      const gap = gapOf(row);
      const free = open(gap.theirs, (other) => taken.has(other));
      const [best] = free.map((other) => ({ other, share: named(row, other) ? 2 : alike(row, other) })).sort((x, y) => y.share - x.share || x.other - y.other);
      if (best && isEnough(best.share, gap, free)) return pair(row, best.other);
      const other = namesake(row);
      if (other !== undefined && !taken.has(other) && alike(row, other) >= 0.5) pair(row, other);
    });
  pairChanged((share) => share > 0.5);
  // Half of it is enough where one row took the place of one.
  const isShort = ([from, end]: readonly [number, number]) => end - from <= REACH;
  pairChanged((share, gap, free) => share >= 0.5 && free.length === 1 && isShort(gap.theirs) && isShort(gap.mine) && open(gap.mine, (other) => to[other] !== -1).length === 1);
  if (to[0] === -1 && b.rows.length > 0 && !taken.has(0)) pair(0, 0);

  const mayBe = (known: Known) => {
    const isNew = b.rows.map((_, other) => !taken.has(other) && !known.rows.has(other));
    const newUpTo = [0];
    for (const each of isNew) newUpTo.push(newUpTo[newUpTo.length - 1]! + (each ? 1 : 0));
    /** Nothing but its name. */
    const isBare = (row: Row, side: 0 | 1) => shared.slice(1).every((pair) => !cellAt(row, pair[side]));
    let index: { isAnyBare: boolean; rows: Map<string, number[]>; counts: ReadonlyArray<Map<string, number>> } | undefined;
    /** The new rows by what they have in a column, the first of them, and how often `a` has it there. */
    const byCell = () => {
      const rows = new Map<string, number[]>();
      let isAnyBare = false;
      for (const [other, row] of b.rows.entries()) {
        if (!isNew[other]) continue;
        isAnyBare ||= isBare(row, 1);
        shared.forEach(([, there], pair) => {
          const key = `${pair}\0${cellAt(row, there)}`;
          const found = rows.get(key) ?? [];
          if (found.length < REACH) rows.set(key, [...found, other]);
        });
      }
      return { isAnyBare, rows, counts: shared.map(([column]) => tally(a.rows.map((row) => cellAt(row, column)))) };
    };
    /** Whether the row beside this one has a new one beside it on that side. */
    const isBeside = (neighbor: number, side: 1 | -1) => (to[neighbor] ?? -1) !== -1 && Boolean(isNew[to[neighbor]! + side]);
    return (row: number) => {
      if (newUpTo[b.rows.length] === 0) return false;
      const [from, end] = gapOf(row).theirs;
      if (newUpTo[end]! > newUpTo[from]! || isBeside(row - 1, 1) || isBeside(row + 1, -1)) return true;
      const { isAnyBare, rows, counts } = (index ??= byCell());
      if (isAnyBare && isBare(a.rows[row]!, 0)) return true;
      // Rewritten and sorted to another place, it still holds half of the same, or something only it had.
      return shared.some(([column], pair) => {
        const cell = cellAt(a.rows[row]!, column);
        return cell !== "" && (rows.get(`${pair}\0${cell}`) ?? []).some((other) => alike(row, other) >= 0.5 || counts[pair]!.get(cell) === 1);
      });
    };
  };
  return { to, fresh, mayBe, isLike: (row, other) => named(row, other) || alike(row, other) >= 0.5 };
}

// Two sheets in one ---------------------------------------------------------------------------

/** A row or a column of the result, with where it is in each of the texts that have it. */
export interface Entry {
  now?: number;
  before?: number;
}

/** Puts what the change deleted back, each right after the one that stood before it. Both lists of places go up. */
export function withDeleted(entries: readonly Entry[], deleted: readonly number[]): Entry[] {
  if (deleted.length === 0) return [...entries];
  const there = entries.flatMap((entry) => entry.before ?? []).sort((a, b) => a - b);
  const after = new Map<number, Entry[]>();
  let next = 0;
  for (const place of deleted) {
    while (next < there.length && there[next]! < place) next++;
    const neighbor = next === 0 ? -1 : there[next - 1]!;
    after.set(neighbor, [...(after.get(neighbor) ?? []), { before: place }]);
  }
  return [...(after.get(-1) ?? []), ...entries.flatMap((entry) => (entry.before === undefined ? [entry] : [entry, ...(after.get(entry.before) ?? [])]))];
}
