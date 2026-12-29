import { cellAt, columnNames, headsOf, keysOf, matchColumns, matchRows, rowNames, says, type Known, type Sheet } from "./sheet-match";

/*
 * Where the columns and rows of a sheet are some versions later. They are followed from one version
 * to the next, where a new name shows best. What is lost on the way may have been deleted, or it is
 * what is new there, with another name and other words: then nobody can say.
 */

/** What became of a sheet's columns and rows in the next version that is at hand. */
export interface Step {
  /** For each of them, the same one there, or -1. */
  columns: readonly number[];
  rows: readonly number[];
  /** Whether that version has a column or a row that wasn't in this one. */
  hasNew: boolean;
  /** Its rows that aren't in this one word for word: new ones and changed ones. */
  fresh: readonly number[];
  /** Asks of one that isn't there whether it may be a new one there, with another name and other words. */
  mayBeColumn: (known: Known) => (column: number) => boolean;
  mayBeRow: (known: Known) => (row: number) => boolean;
  /** Whether a row may be another one there, moved and changed. */
  isLike: (row: number, other: number) => boolean;
}

const steps = new WeakMap<Sheet, WeakMap<Sheet, Step>>();

function newStep(from: Sheet, to: Sheet): Step {
  const columns = matchColumns(from, to);
  const [taken, places] = [new Set(columns), Array.from({ length: to.width }, (_, other) => other)];
  const newColumns = places.filter((other) => !taken.has(other));
  const mayBeColumn = (known: Known) => () => newColumns.some((other) => !known.columns.has(other));
  if (!columns) {
    // Nothing in common: everything there is new.
    const lost = (length: number) => new Array<number>(length).fill(-1);
    const mayBeRow = (known: Known) => () => to.rows.some((_, other) => !known.rows.has(other));
    return { columns: lost(from.width), rows: lost(from.rows.length), hasNew: true, fresh: to.rows.map((_, other) => other), mayBeColumn, mayBeRow, isLike: () => true };
  }
  const { to: rows, fresh, mayBe, isLike } = matchRows(from, to, columns);
  const hasNew = newColumns.length > 0 || new Set(rows).size - (rows.includes(-1) ? 1 : 0) < to.rows.length;
  return { columns, rows, hasNew, fresh, mayBeColumn, mayBeRow: mayBe, isLike };
}

export function stepTo(from: Sheet, to: Sheet): Step {
  const step = steps.get(from)?.get(to) ?? newStep(from, to);
  steps.set(from, (steps.get(from) ?? new WeakMap()).set(to, step));
  return step;
}

/** What of a sheet was in one of these before: by its name, or by all of it where it has none. */
function knownFrom(before: readonly Sheet[], sheet: Sheet): Known {
  const [columns, rows] = [new Set<number>(), new Set<number>()];
  for (const old of before) {
    const pairs = (matchColumns(old, sheet) ?? []).flatMap((other, column) => (other < 0 ? [] : [[column, other] as const]));
    const nameless = new Set(pairs.flatMap(([column, other]) => (headsOf(old)[column] ? [] : [other])));
    for (let column = 0; column < sheet.width; column++) {
      const name = headsOf(sheet)[column];
      if (name ? headsOf(old).includes(name) : nameless.has(column)) columns.add(column);
    }
    for (const [name, row] of rowNames(sheet, [0])) if (rowNames(old, [0]).has(name)) rows.add(row);
    if (pairs[0]?.[0] !== 0) continue;
    const whole = new Set(keysOf(old, pairs.map(([column]) => column)));
    keysOf(sheet, pairs.map(([, other]) => other)).forEach((key, row) => {
      if (whole.has(key)) rows.add(row);
    });
  }
  return { columns, rows };
}

/** A sheet's versions, the oldest first, as many as are at hand. */
export interface Line {
  sheets: readonly Sheet[];
  /** For each but the first: whether no version is missing right before it. */
  isNext: readonly boolean[];
  /** Says that a version missing right before this one could settle a doubt. */
  ask: (place: number) => void;
}

/** The versions since a change, and what in them is its own doing. */
export interface OwnLine extends Line {
  /** For each version but the first: whether the change itself made it. */
  isOwn: readonly boolean[];
  /** What the change had before each of its turns, and the place of that turn's own version: what is back from there later is nothing new. */
  before: ReadonlyArray<readonly [sheet: Sheet, place: number]>;
}

/** Where the columns and rows of the first sheet are in the last. */
export interface Found {
  /** For each of them, the same one there, or -1. */
  columns: number[];
  rows: number[];
  /** Lost on the way, and it may still be there: someone else put something new in its place, or gave its name to something else. */
  mayBeColumn: ReadonlySet<number>;
  mayBeRow: ReadonlySet<number>;
}

/** Where columns or rows of the first sheet are in another. */
interface Track {
  /** Never changed in place. */
  places: number[];
  doubts: Set<number>;
  /** For those that were lost, where they were last. */
  last: Map<number, readonly [sheet: Sheet, place: number]>;
}

const startOf = (length: number): Track => ({ places: Array.from({ length }, (_, index) => index), doubts: new Set(), last: new Map() });

/** Follows columns and rows from one version to the next: a new name shows best right where it was given. */
export function follow({ sheets, isNext, ask, isOwn, before }: OwnLine): Found {
  const first = sheets[0]!;
  const [columns, rows] = [startOf(first.width), startOf(first.rows.length)];
  /** Where everything was in each version, and what was in doubt. The same text has it like that again. */
  const seen = new Map([[first, { columns: asItIs(columns), rows: asItIs(rows) }]]);
  const pairsWith = (sheet: Sheet) => seen.get(sheet)!.columns.places.flatMap((there, own) => (there < 0 || columns.places[own]! < 0 ? [] : [[there, columns.places[own]!] as const]));
  for (let at = 1; at < sheets.length; at++) {
    const [from, to] = [sheets[at - 1]!, sheets[at]!];
    const step = stepTo(from, to);
    const isLost = [[columns, step.columns] as const, [rows, step.rows] as const].some(([{ places }, there]) => places.some((place) => place !== -1 && there[place] === -1));
    if (isLost && !isNext[at - 1]) ask(at - 1);
    const same = seen.get(to);
    // Back to a text that was there: nothing in it is new.
    const known = isLost && !isOwn[at - 1] && !same && step.hasNew ? knownFrom(before.flatMap(([sheet, place]) => (place < at ? [sheet] : [])), to) : null;
    move(columns, from, step.columns, known && step.mayBeColumn(known));
    move(rows, from, step.rows, known && step.mayBeRow(known));
    if (same) {
      stay(columns, same.columns, step.hasNew);
      stay(rows, same.rows, step.hasNew);
    } else {
      findAgain(columns, first, (old, column) => {
        const name = headsOf(old)[column] ?? "";
        return columnNames(old, []).get(name) === column ? [columnNames(to, []).get(name) ?? -1] : [];
      });
      if (step.fresh.length > 0) findAgain(rows, first, rowFinder(to, step.fresh, pairsWith));
    }
    seen.set(to, { columns: asItIs(columns), rows: asItIs(rows) });
  }
  const last = sheets[sheets.length - 1]!;
  const [pair] = pairsWith(first);
  loseMixed(columns, columnNames(first, []), columnNames(last, []));
  loseMixed(rows, rowNames(first, pair ? [pair[0]] : []), rowNames(last, pair ? [pair[1]] : []));
  return { columns: columns.places, rows: rows.places, mayBeColumn: columns.doubts, mayBeRow: rows.doubts };
}

/** One step on. What isn't there any more may be something new there, unless the change itself made the step. */
function move(track: Track, from: Sheet, to: readonly number[], mayBe: ((place: number) => boolean) | null) {
  track.places = track.places.map((place, own) => {
    if (place === -1 || to[place] !== -1) return place === -1 ? -1 : to[place]!;
    track.last.set(own, [from, place]);
    if (mayBe?.(place)) track.doubts.add(own);
    return -1;
  });
}

/** How it is now, for when the same text is there again. */
const asItIs = ({ places, doubts }: Track): Pick<Track, "places" | "doubts"> => ({ places, doubts: new Set(doubts) });

/**
 * The text is one that was there before: everything is where it was then, or in doubt as it was. When
 * nothing in it is new after the version before it, what isn't there was deleted.
 */
function stay(track: Track, { places, doubts }: Pick<Track, "places" | "doubts">, hasNew: boolean) {
  track.places = places;
  places.forEach((place, own) => {
    if (place !== -1) track.doubts.delete(own);
    else if (hasNew && doubts.has(own)) track.doubts.add(own);
  });
}

/** Finds a row of an older version among some of a sheet: by the name only it has, or by all of it. */
function rowFinder(sheet: Sheet, fresh: readonly number[], pairsWith: (old: Sheet) => ReadonlyArray<readonly [number, number]>): (old: Sheet, row: number) => number[] {
  const byKey = new Map<string, Map<string, number[]>>();
  const freshBy = (columns: readonly number[]) => {
    const known = byKey.get(columns.join());
    if (known) return known;
    const rows = new Map<string, number[]>();
    for (const row of fresh) {
      const key = keysOf(sheet, columns)[row]!;
      if (says(sheet.rows[row]!)) rows.set(key, [...(rows.get(key) ?? []), row]);
    }
    byKey.set(columns.join(), rows);
    return rows;
  };
  return (old, row) => {
    const pairs = pairsWith(old);
    const [mine, theirs] = [pairs.map(([column]) => column), pairs.map(([, other]) => other)];
    if (mine.length === 0) return [];
    const name = cellAt(old.rows[row]!, mine[0]!);
    const namesake = rowNames(old, mine.slice(0, 1)).get(name) === row ? [rowNames(sheet, theirs.slice(0, 1)).get(name) ?? -1] : [];
    return [...namesake, ...(freshBy(theirs).get(keysOf(old, mine)[row]!) ?? [])];
  };
}

/** What was lost and written down again is the same one, as it was when it was last there or at first. */
function findAgain(track: Track, first: Sheet, find: (old: Sheet, place: number) => readonly number[]) {
  if (!track.places.includes(-1)) return;
  const taken = new Set(track.places).add(-1);
  track.places = track.places.map((place, own) => {
    if (place !== -1) return place;
    for (const [old, was] of [track.last.get(own)!, [first, own] as const]) {
      const found = find(old, was).find((each) => !taken.has(each));
      if (found === undefined) continue;
      taken.add(found);
      track.doubts.delete(own);
      return found;
    }
    return -1;
  });
}

/** What has another name by now, while something else has the one it had, is nobody's to tell. */
function loseMixed(track: Track, names: ReadonlyMap<string, number>, namesNow: ReadonlyMap<string, number>) {
  const taken = new Set(track.places);
  const places = [...track.places];
  for (const [name, own] of names) {
    const [place, other] = [places[own]!, namesNow.get(name)];
    if (place === -1 || other === undefined || other === place || taken.has(other)) continue;
    places[own] = -1;
    track.doubts.add(own);
  }
  track.places = places;
}
