import { formatField, scanDelimited } from "@/features/files/delimited";
import { withNow, type Around, type Later, type Turn } from "./merge-checks";
import { tally } from "./merge-units";
import { follow, stepTo, type Found, type Line, type OwnLine } from "./sheet-line";
import { BYTE_ORDER_MARK, bodyOf, cellAt, columnsAlike, inOrder, keysOf, openSheet, says, withDeleted, type Delimiter, type Entry, type Row, type Sheet } from "./sheet-match";
import { tracesIn, type SheetTraces } from "./sheet-traces";

/*
 * Takes one change out of a CSV or TSV others went on writing in. Rows and columns are followed by
 * what is in them (./sheet-match.ts), so a sort, a new column in between or another name doesn't
 * matter:
 *
 * - a cell the change set goes back, unless someone set it again;
 * - a row or a column it added goes, unless someone wrote in it since;
 * - a row or a column it deleted comes back next to its old neighbor;
 * - everything else keeps its exact text, quotes and all.
 *
 * Null when any of that would be a guess.
 */

/** The other way around: for each place in the second list, its place in the first, or -1. */
function turned(to: readonly number[], length: number): number[] {
  const from = new Array<number>(length).fill(-1);
  to.forEach((target, index) => {
    if (target >= 0) from[target] = index;
  });
  return from;
}

/** So many pairs of rows that they can't all be compared. */
const MANY = 250_000;

/**
 * Puts entries back into the order they had before the change, when the change is what moved them.
 * What only stands there now stays behind its neighbor, and at the end when it was there. Null
 * when others moved them, too.
 */
function inOldOrder(entries: Entry[], change: readonly number[], since: readonly number[]): Entry[] | null {
  const old = entries.flatMap((entry) => entry.before ?? []);
  if (inOrder(old) || inOrder(change)) return entries;
  if (!inOrder(since)) return null;
  const groups: Entry[][] = [];
  const first: Entry[] = [];
  for (const entry of entries) {
    if (entry.before !== undefined) groups.push([entry]);
    else (groups[groups.length - 1] ?? first).push(entry);
  }
  const last = groups[groups.length - 1]?.splice(1) ?? [];
  groups.sort((a, b) => a[0]!.before! - b[0]!.before!);
  return [...first, ...groups.flat(), ...last];
}

// The whole of it -----------------------------------------------------------------------------

interface Cell {
  value: string;
  quoted: boolean;
  /** The row ended before it. */
  missing: boolean;
}

const EMPTY: Cell = { value: "", quoted: false, missing: true };
const cellOf = (row: Row, column: number): Cell => (column < row.cells.length ? { value: row.cells[column]!, quoted: row.quoted[column]!, missing: false } : EMPTY);

/** The one line end all rows have; null when they differ, undefined when there is none. */
function rowEnding(sheet: Sheet): string | null | undefined {
  const endings = new Set(sheet.rows.map((row) => row.ending).filter(Boolean));
  return endings.size > 1 ? null : [...endings][0];
}

/** What the change added and someone deleted since. */
const goneFrom = (was: readonly number[], is: readonly number[]) => was.flatMap((place, own) => (place === -1 && is[own] === -1 ? [own] : []));

/** Whether a row the change took out may be one it added, rewritten: they are half the same, or have something in common that no other row has. */
function isRewrittenRow({ before, after }: Around<Sheet>, { lost, gone, columnWas }: { lost: readonly number[]; gone: readonly number[]; columnWas: readonly number[] }): boolean {
  if (lost.length === 0 || gone.length === 0) return false;
  const { isLike } = stepTo(before, after);
  if (lost.length * gone.length > MANY || lost.some((row) => gone.some((own) => isLike(row, own)))) return true;
  return columnWas.some((column, own) => {
    if (column === -1) return false;
    const [had, has] = [tally(bodyOf(before).map((row) => cellAt(row, column))), tally(bodyOf(after).map((row) => cellAt(row, own)))];
    const only = new Set(gone.map((row) => cellAt(after.rows[row]!, own)).filter((cell) => cell !== "" && has.get(cell) === 1 && had.get(cell) === 1));
    return only.size > 0 && lost.some((row) => only.has(cellAt(before.rows[row]!, column)));
  });
}

/** A line from right after a turn on, with what was before the turn as well. */
const withBefore = (before: Sheet, line: OwnLine): OwnLine => ({
  sheets: [before, ...line.sheets],
  isNext: [true, ...line.isNext],
  ask: (place) => line.ask(place - 1),
  isOwn: [true, ...line.isOwn],
  before: line.before.map(([sheet, place]) => [sheet, place + 1]),
});

/** Where the columns and rows of a turn were before it and are now, each by its place right after it, or -1. */
interface Places {
  columnWas: readonly number[];
  rowWas: readonly number[];
  columnIs: readonly number[];
  rowIs: readonly number[];
  /** What the turn took out, by the place before it. */
  lostColumns: readonly number[];
  lostRows: readonly number[];
  /** Whether it gave a cell another content. */
  isSet: (row: number, column: number) => boolean;
  /** Those cells, as far as they are still there: where they are now, and what was in them before the turn. */
  cellsSet: () => Array<{ row: number; column: number; was: string }>;
  /** Whether something it took out is back since, or something new may be it. */
  isBack: () => boolean;
  /**
   * Whether something it touched isn't found, but may be what is new in that place: with another
   * name and other words. What it added isn't gone then, and what it set or took out can't go back.
   */
  isInDoubt: () => boolean;
}

/**
 * Of two rows that said the same, someone took out or changed one, and nothing says which: the one
 * that is left is the one the change didn't write. What is known of the two changes places.
 */
function keepTheirs(after: Sheet, now: Sheet, { columns, rows, mayBeRow }: Found, isTheirs: (row: number) => boolean): Pick<Found, "rows" | "mayBeRow"> {
  const shared = columns.flatMap((there, column) => (there < 0 ? [] : [[column, there] as const]));
  const isAsItWas = (row: number) => rows[row] !== -1 && shared.every(([column, there]) => cellAt(after.rows[row]!, column) === cellAt(now.rows[rows[row]!]!, there));
  const keys = keysOf(after, Array.from({ length: after.width }, (_, column) => column));
  const gone = new Map<string, number[]>();
  rows.forEach((_, row) => {
    if (isTheirs(row) && !isAsItWas(row)) gone.set(keys[row]!, [...(gone.get(keys[row]!) ?? []), row]);
  });
  if (gone.size === 0) return { rows, mayBeRow };
  const [places, doubts] = [[...rows], new Set(mayBeRow)];
  rows.forEach((_, row) => {
    const other = !isTheirs(row) && gone.has(keys[row]!) && isAsItWas(row) ? gone.get(keys[row]!)!.pop() : undefined;
    if (other === undefined) return;
    [places[row], places[other]] = [rows[other]!, rows[row]!];
    if (doubts.delete(other)) doubts.add(row);
  });
  return { rows: places, mayBeRow: doubts };
}

/** Finds them. The line has the versions since the turn, from the one it made. */
function placesOf({ before, after }: Around<Sheet>, line: OwnLine): Places {
  const step = stepTo(before, after);
  const [columnWas, rowWas] = [turned(step.columns, after.width), turned(step.rows, after.rows.length)];
  const found = follow(line);
  const { columns: columnIs, mayBeColumn } = found;
  const lost = (to: readonly number[]) => to.flatMap((place, own) => (place === -1 ? [own] : []));
  const [lostColumns, lostRows] = [lost(step.columns), lost(step.rows)];
  const isSet = (row: number, column: number) => rowWas[row]! >= 0 && columnWas[column]! >= 0 && cellAt(after.rows[row]!, column) !== cellAt(before.rows[rowWas[row]!]!, columnWas[column]!);
  const { rows: rowIs, mayBeRow } = keepTheirs(after, line.sheets[line.sheets.length - 1]!, found, (row) => rowWas[row]! >= 0 && !columnWas.some((_, column) => isSet(row, column)));
  const comesBack = (row: number, column: number) => cellAt(before.rows[row]!, column) !== "";
  // A column that comes back goes beside its neighbor, so that has to be known, too.
  const isInDoubt = () =>
    [...mayBeColumn].some((own) => columnWas[own] === -1 || lostColumns.length > 0 || lostRows.some((row) => comesBack(row, columnWas[own]!)) || rowWas.some((_, row) => isSet(row, own))) ||
    [...mayBeRow].some((own) => rowWas[own] === -1 || lostColumns.some((column) => comesBack(rowWas[own]!, column)) || columnWas.some((_, column) => isSet(own, column)));
  const isBack = () => {
    if (lostColumns.length + lostRows.length === 0) return false;
    const since = follow(withBefore(before, line));
    return lostColumns.some((column) => since.columns[column] !== -1 || since.mayBeColumn.has(column)) || lostRows.some((row) => says(before.rows[row]!) && (since.rows[row] !== -1 || since.mayBeRow.has(row)));
  };
  const cellsSet = () =>
    rowIs.flatMap((row, own) => (row < 0 ? [] : columnIs.flatMap((column, each) => (column >= 0 && isSet(own, each) ? [{ row, column, was: cellAt(before.rows[rowWas[own]!]!, columnWas[each]!) }] : []))));
  return { columnWas, rowWas, columnIs, rowIs, lostColumns, lostRows, isSet, cellsSet, isBack, isInDoubt };
}

/** One turn of the change, taken out of the sheet at the end of the line, which starts right after that turn. */
function turnOut({ before, after }: Around<Sheet>, line: OwnLine, delimiter: Delimiter): string | null {
  const now = line.sheets[line.sheets.length - 1]!;
  const { columnWas, rowWas, columnIs, rowIs, lostColumns, lostRows, isSet, isBack, isInDoubt } = placesOf({ before, after }, line);
  const areStrangers = (to: readonly number[], width: number) => to.length > 0 && width > 0 && to.every((column) => column === -1);
  if (areStrangers(columnWas, before.width) || areStrangers(columnIs, now.width) || isInDoubt() || isBack()) return null;
  // A cell it set, in a row or a column that isn't there any more: touched twice.
  if (rowIs.some((place, row) => place === -1 && columnWas.some((_, column) => isSet(row, column))) || columnIs.some((place, column) => place === -1 && rowWas.some((_, row) => isSet(row, column)))) return null;
  const [columnFrom, rowFrom] = [turned(columnIs, now.width), turned(rowIs, now.rows.length)];

  let columns: Entry[] = [];
  for (let column = 0; column < now.width; column++) {
    const own = columnFrom[column]!;
    if (own === -1) columns.push({ now: column });
    else if (columnWas[own]! >= 0) columns.push({ now: column, before: columnWas[own] });
    else if (now.rows.some((row, index) => cellAt(row, column) !== (rowFrom[index]! >= 0 ? cellAt(after.rows[rowFrom[index]!]!, own) : ""))) return null;
  }
  // One that holds the same under another name: someone wrote it down again.
  if (lostColumns.some((column) => columns.some((entry) => entry.before === undefined && columnsAlike(before, column, now, entry.now!) >= 0.5))) return null;
  const orderedColumns = inOldOrder(columns, columnWas.filter((column) => column >= 0), columnIs.filter((column) => column >= 0));
  if (!orderedColumns) return null;
  columns = withDeleted(orderedColumns, lostColumns);

  /** For a column of the result, where it is in `after`; undefined for one the change didn't have. */
  const inAfter = (entry: Entry) => (entry.now === undefined ? undefined : columnFrom[entry.now]! >= 0 ? columnFrom[entry.now]! : undefined);

  let rows: Entry[] = [];
  for (let row = 0; row < now.rows.length; row++) {
    const own = rowFrom[row]!;
    if (own === -1) rows.push({ now: row });
    else if (rowWas[own]! >= 0) rows.push({ now: row, before: rowWas[own] });
    // The change added it: it goes, unless someone wrote in it.
    else if (now.rows[row]!.cells.some((cell, column) => cell !== (columnFrom[column]! >= 0 ? cellAt(after.rows[own]!, columnFrom[column]!) : ""))) return null;
  }
  // One that was moved and rewritten, and that someone deleted since, doesn't come back as it was.
  if (isRewrittenRow({ before, after }, { lost: lostRows, gone: goneFrom(rowWas, rowIs), columnWas })) return null;
  if (goneFrom(columnWas, columnIs).some((own) => lostColumns.some((column) => rowWas.some((row, at) => at > 0 && row > 0 && cellAt(before.rows[row]!, column) !== "" && cellAt(before.rows[row]!, column) === cellAt(after.rows[at]!, own))))) return null;
  const orderedRows = inOldOrder(rows, rowWas.filter((row) => row >= 0), rowIs.filter((row) => row >= 0));
  if (!orderedRows) return null;
  rows = withDeleted(orderedRows, lostRows);

  // Every row, cell by cell.
  const sameColumnsAs = (sheet: Sheet, key: keyof Entry) => columns.length === sheet.width && columns.every((entry, index) => entry[key] === index);
  const asNow = sameColumnsAs(now, "now");
  const asBefore = sameColumnsAs(before, "before");
  const lines: Array<{ text: string; ending: string; cells: string[] }> = [];
  for (const entry of rows) {
    const mine = entry.now === undefined ? null : now.rows[entry.now]!;
    const old = entry.before === undefined ? null : before.rows[entry.before]!;
    const own = entry.now !== undefined && rowFrom[entry.now]! >= 0 ? after.rows[rowFrom[entry.now]!]! : null;
    const cells: Cell[] = [];
    for (const column of columns) {
      const here = mine && column.now !== undefined ? cellOf(mine, column.now) : null;
      const then = old && column.before !== undefined ? cellOf(old, column.before) : null;
      const place = inAfter(column);
      const written = own && place !== undefined ? cellAt(own, place) : null;
      if (here && then && written !== null) {
        if (written === then.value || here.value === then.value) cells.push(here);
        else if (here.value === written) cells.push(then);
        else return null;
      } else cells.push(here ?? then ?? EMPTY);
    }
    while (cells.length > 1 && cells[cells.length - 1]!.missing) cells.pop();
    const values = cells.map((cell) => cell.value);
    const is = (row: Row | null) => row !== null && row.cells.length === values.length && row.cells.every((cell, index) => cell === values[index]);
    // The change only wrote the row another way (quotes): that goes back, too.
    const untouched = mine !== null && own !== null && mine.raw === own.raw;
    const text =
      asBefore && old && is(old) && (untouched || !mine) ? old.raw
      : asNow && mine && is(mine) ? mine.raw
      : asBefore && old && is(old) ? old.raw
      : cells.map((cell) => formatField(cell.value, delimiter, cell.quoted)).join(delimiter);
    lines.push({ text, ending: (mine ?? old)!.ending, cells: values });
  }

  const written = withEndings(lines, { before, after }, now);
  // It has to read back as what was meant.
  const read = scanDelimited(written, delimiter);
  // An old name may be in use for something else by now.
  const areTwo = (namesIn: (rows: ReadonlyArray<{ cells: string[] }>) => string[]) => {
    const isEachOne = (rows: ReadonlyArray<{ cells: string[] }>) => [...tally(namesIn(rows).filter(Boolean)).values()].every((count) => count === 1);
    return [before, after, now].every(({ rows: each }) => isEachOne(each)) && !isEachOne(read);
  };
  if (areTwo((each) => each[0]?.cells ?? []) || areTwo((each) => each.slice(1).map((row) => row.cells[0] ?? ""))) return null;
  return read.length === lines.length && read.every((row, index) => row.cells.length === lines[index]!.cells.length && row.cells.every((cell, column) => cell === lines[index]!.cells[column])) ? written : null;
}

/** The rows as a text, with the line ends of now, or those from before when the change was what changed them. */
function withEndings(lines: ReadonlyArray<{ text: string; ending: string }>, { before, after }: Around<Sheet>, now: Sheet): string {
  const [had, wrote, has] = [rowEnding(before), rowEnding(after), rowEnding(now)];
  const one = had === null || wrote === null || has === null ? null : has !== undefined && wrote !== undefined && has !== wrote ? has : (had ?? has ?? wrote ?? "\n");
  const closed = (sheet: Sheet) => sheet.rows.length === 0 || sheet.rows[sheet.rows.length - 1]!.ending !== "";
  const close = closed(now) === closed(after) && before.rows.length > 0 ? closed(before) : closed(now);
  const spare = has ?? had ?? wrote ?? "\n";
  const body = lines.map(({ text, ending }, index) => (index === lines.length - 1 && !close ? text : text + (one ?? (ending || spare)))).join("");
  return (now.mark === after.mark ? before.mark : now.mark) + body;
}

/** The sheet as it stands now without the change, whose turns come newest first, or null when that would be a guess. */
export function sheetWithout(change: ReadonlyArray<Turn<string>>, now: string, delimiter: Delimiter): string | null {
  // A big sheet takes a while to read and to count, and the same one is asked about more than once.
  const opened = new Map<string, Sheet>();
  const open = (text: string) => {
    const sheet = opened.get(text) ?? openSheet(text, delimiter);
    opened.set(text, sheet);
    return sheet;
  };
  const sheet = open(now);
  const turns = change.map(({ before, after, later }): Turn<Sheet> => ({ before: open(before), after: open(after), later: { ...later, texts: later.texts.map(open) } }));
  const [last, oldest] = [turns[0]!.later, turns[turns.length - 1]!];
  /** Every version at hand from before the change to now. */
  const all = [oldest.before, oldest.after, ...oldest.later.texts, sheet];
  /** Where a turn's own version stands among them: the one of now may be its own. */
  const placeOf = ({ after, later }: Turn<Sheet>) => all.length - (later.texts.length === 0 && after === sheet ? 1 : 2 + later.texts.length);
  const spans = turns.map((turn) => ({ from: all.lastIndexOf(turn.before, placeOf(turn) - 1), to: placeOf(turn) }));
  /** From right after a turn to a sheet, which is the one of now or that one with some of the change taken out. */
  const lineFrom = (turn: Turn<Sheet>, here: Sheet): OwnLine => {
    const { later } = turn;
    const start = placeOf(turn);
    const since = all.slice(start);
    const sheets = here === sheet ? since : [...since, here];
    const isOwn = since.slice(1).map((_, index) => spans.some(({ from, to }) => from >= 0 && from <= start + index && start + index + 1 <= to));
    // Taking a turn out is our own doing.
    return { sheets, isNext: [...later.isNext, true].slice(0, sheets.length - 1), ask: later.ask, isOwn: [...isOwn, true], before: turns.map((each) => [each.before, Math.max(0, placeOf(each) - start)]) };
  };
  /** The same from before the turn on, for the names. There and back again, as an undo that was put back, gave nothing a new one. */
  const lineOf = (turn: Turn<Sheet>, here: Sheet): Line => {
    const { sheets, isNext, ask } = lineFrom(turn, here);
    const kept: number[] = [];
    for (let at = 0; at < sheets.length; at = sheets.lastIndexOf(sheets[at]!) + 1) kept.push(at);
    return {
      sheets: [turn.before, ...kept.map((at) => sheets[at]!)],
      isNext: [true, ...kept.slice(1).map((at) => isNext[at - 1]!)],
      ask: (place) => (place > 0 ? ask(kept[place]! - 1) : undefined),
    };
  };
  const counted = new Map<unknown, Map<Sheet, SheetTraces>>();
  const tracesFor = (own: typeof turns, here: Sheet) => {
    const known = counted.get(own) ?? new Map<Sheet, SheetTraces>();
    counted.set(own, known);
    const traces = known.get(here) ?? tracesIn(own, lineOf(own === turns ? oldest : own[0]!, here), turns);
    known.set(here, traces);
    return traces;
  };
  const isDone = (own: typeof turns, here: Sheet, later: Later<Sheet>) => ["yes", "no sign"].includes(tracesFor(own, here).isOut(here, later));
  /** Nothing of these turns is there, and nothing that may be theirs with another name. */
  const isGone = (own: typeof turns, here: Sheet, later: Later<Sheet>) => {
    if (tracesFor(own, here).isOut(here, later) !== "yes") return false;
    const first = own[own.length - 1]!;
    const old = follow(withBefore(first.before, lineFrom(first, here)));
    const [oldColumns, oldRows] = [new Set(old.columns), new Set(old.rows)];
    /** Something a turn added is there, and it isn't from before the change. */
    const isLeft = (was: readonly number[], is: readonly number[], places: ReadonlySet<number>) => is.some((place, each) => place !== -1 && was[each] === -1 && !places.has(place));
    const met = new Set<string>();
    return [...own].reverse().every((turn) => {
      const { columnWas, columnIs, rowWas, rowIs, isInDoubt, cellsSet } = placesOf(turn, lineFrom(turn, here));
      if (isInDoubt() || isLeft(columnWas, columnIs, oldColumns) || isLeft(rowWas, rowIs, oldRows)) return false;
      // A cell has what was in it before the first turn that set it.
      return cellsSet().every(({ row, column, was }) => met.has(`${row} ${column}`) || (met.add(`${row} ${column}`), cellAt(here.rows[row]!, column) === was));
    });
  };

  const each = turns.length === 1 ? [turns] : turns.map((turn) => [turn]);
  // As with a text: a row someone changed between two turns shows only when the older one is asked by itself.
  if (isGone(turns, sheet, last) && !each.some((own) => tracesFor(own, sheet).isReworded(sheet, own[0]!.later))) return now;
  let left = now;
  let here = sheet;
  for (const own of each) {
    const [turn] = own as [Turn<Sheet>];
    const later = here === sheet ? turn.later : withNow(turn.later, sheet);
    const traces = tracesFor(own, here);
    if (turns.length > 1 && isGone(own, here, later)) continue;
    const next = turnOut(turn, lineFrom(turn, here), delimiter);
    if (next === null) return null;
    const result = open(next);
    if (!isDone(own, result, withNow(later, here)) || traces.bringsTooMuch(here, result, later)) return null;
    left = next;
    here = result;
  }
  return (turns.length === 1 || isDone(turns, here, withNow(last, sheet))) && tracesFor(turns, sheet).keepsTheRest(sheet, here) ? left : null;
}
