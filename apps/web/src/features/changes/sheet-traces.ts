import { alike, broughtBack, countsIn, netOf, says, SHEET, tracesOf, type Around, type IsOut, type Later, type Reading, type Turn } from "./merge-checks";
import { tally } from "./merge-units";
import { stepTo, type Line, type Step } from "./sheet-line";
import { bodyOf, cellAt, headsOf, onceFor, type Row, type Sheet } from "./sheet-match";

/*
 * What a change left behind in a sheet (see merge-checks.ts for the questions). A row goes by its
 * first cell when that names every row, else by everything in it; a cell by its row, its column
 * and what is in it. A row or a column that got another name is still the same one.
 */

export interface SheetTraces {
  isOut: (here: Sheet, later: Later<Sheet>) => IsOut;
  isReworded: (here: Sheet, later: Later<Sheet>) => boolean;
  bringsTooMuch: (here: Sheet, result: Sheet, later: Later<Sheet>) => boolean;
  /**
   * Whether the rows and columns that the change as a whole neither added nor deleted are there as
   * often as now, and the cells it set and set back itself. One it only moved doesn't come back
   * when someone deleted it since, and one it wrote and took out again is someone's own when it is
   * there.
   */
  keepsTheRest: (here: Sheet, result: Sheet) => boolean;
}

interface Names {
  /** What something was called first, for what it is called in any of these versions. */
  first: (name: string) => string;
  /** First names that went to something else as well. */
  mixed: ReadonlySet<string>;
}

/** Follows names from version to version. The first in a list of them may be anything. */
function followNames({ sheets, isNext, ask }: Line, namesIn: (sheet: Sheet) => readonly string[], placesIn: (step: Step) => readonly number[]): Names {
  const firsts = new Map<string, string>();
  const first = (name: string) => firsts.get(name) ?? name;
  const mixed = new Set<string>();
  const setOf = memo((sheet: Sheet) => new Set(namesIn(sheet)));
  const seen = new Set(namesIn(sheets[0]!));
  for (let at = 1; at < sheets.length; at++) {
    const [had, has] = [namesIn(sheets[at - 1]!), namesIn(sheets[at]!)];
    const [old, own] = [setOf(sheets[at - 1]!), setOf(sheets[at]!)];
    if (had.some((name) => name && !own.has(name))) {
      const to = placesIn(stepTo(sheets[at - 1]!, sheets[at]!));
      let isLost = false;
      had.forEach((was, index) => {
        if (!was || own.has(was)) return;
        const name = to[index] === -1 ? undefined : has[to[index]!];
        if (name === undefined) isLost = true;
        else if (name && !old.has(name) && (!seen.has(name) || first(name) === first(was))) firsts.set(name, first(was));
        else for (const each of [was, name]) if (each) mixed.add(first(each));
      });
      if (isLost && !isNext[at - 1]) ask(at - 1);
    }
    for (const name of own) seen.add(name);
  }
  // Without another name for anything, nothing can have two.
  for (const sheet of firsts.size > 0 ? sheets : []) {
    const counts = tally([...setOf(sheet)].filter(Boolean).map(first));
    for (const [name, count] of counts) if (count > 1) mixed.add(name);
  }
  return { first, mixed };
}

/** What names each row, for all of them, in the first of these columns. */
const namesOfRows = onceFor((sheet, [column]) => ["", ...bodyOf(sheet).map((row) => cellAt(row, column ?? 0))]);
/** A sheet's columns and rows, in order: the rows by that name, or by what they say in these columns. */
const unitsByName = onceFor((sheet, [column]) => [...headsOf(sheet).map((name) => `| ${name}`), ...bodyOf(sheet).map((row) => `- ${cellAt(row, column ?? 0)}`)]);
const unitsByRow = onceFor((sheet, columns) => [...headsOf(sheet).map((name) => `| ${name}`), ...bodyOf(sheet).map((row) => `- ${JSON.stringify(columns.map((column) => cellAt(row, column)))}`)]);

/**
 * The traces of a change, whose turns come newest first. `line` has every version from before it
 * to the sheet it is looked for in; `whole` is the longer change this may be one turn of.
 */
export function tracesIn(change: ReadonlyArray<Turn<Sheet>>, line: Line, whole: ReadonlyArray<Turn<Sheet>>): SheetTraces {
  const now = line.sheets[line.sheets.length - 1]!;
  const sides = change.flatMap(({ before, after }) => [after, before]);
  const all = [...sides, now];

  // Columns.
  const columnNames = followNames(line, headsOf, (step) => step.columns);
  /** The columns whose name only they have, with their places. */
  const columnsOf = memo((sheet: Sheet) => {
    const names = tally(headsOf(sheet));
    return new Map(headsOf(sheet).flatMap((name, place) => (name !== "" && names.get(name) === 1 ? [[columnNames.first(name), place] as const] : [])));
  });
  const shared = [...columnsOf(now).keys()].filter((name) => all.every((sheet) => columnsOf(sheet).has(name)));

  // Rows.
  const corner = columnNames.first(headsOf(now)[0] ?? "");
  const cornerIn = (sheet: Sheet) => columnsOf(sheet).get(corner) ?? 0;
  const nameOf = (sheet: Sheet, row: Row) => cellAt(row, cornerIn(sheet));
  const isNamed = all.every((sheet) => {
    const names = bodyOf(sheet).map((row) => cellAt(row, 0));
    return columnsOf(sheet).get(corner) === 0 && names.every(Boolean) && new Set(names).size === names.length;
  });
  const rowNames = isNamed ? followNames(withColumn(line, (sheet) => columnsOf(sheet).has(corner)), (sheet) => namesOfRows(sheet, [cornerIn(sheet)]), (step) => step.rows) : null;
  const firstName = (sheet: Sheet, row: Row) => rowNames!.first(nameOf(sheet, row));
  const byName = memo((sheet: Sheet) => new Map(bodyOf(sheet).map((row) => [firstName(sheet, row), row] as const)));

  const places = (sheet: Sheet) => (isNamed ? unitsByName(sheet, [cornerIn(sheet)]) : unitsByRow(sheet, shared.map((name) => columnsOf(sheet).get(name) ?? -1)));

  /** What a column or a named row held when it was first there, or as the change left it. */
  const held = new Map<string, string>();
  const heldBy = (unit: string): string => {
    const known = held.get(unit);
    if (known !== undefined) return known;
    const name = unit.slice(2);
    const cellsIn = (sheet: Sheet): string[] | undefined => {
      if (!unit.startsWith("|")) return rowsByName(sheet).get(name)?.cells.filter((_, place) => place !== cornerIn(sheet));
      const place = headsOf(sheet).indexOf(name);
      return place < 0 ? undefined : bodyOf(sheet).map((row) => cellAt(row, place));
    };
    let cells: string[] | undefined;
    for (const sheet of [...sides, ...line.sheets]) if ((cells = cellsIn(sheet))) break;
    held.set(unit, (cells ?? []).join(" "));
    return held.get(unit)!;
  };
  const rowsByName = memo((sheet: Sheet) => new Map(bodyOf(sheet).map((row) => [nameOf(sheet, row), row] as const)));
  /** With another name it is still the same one when it holds the same, or as little. */
  const holdsAlike = (unit: string, other: string) => {
    if (unit[0] !== other[0] || (!isNamed && !unit.startsWith("|"))) return false;
    const [mine, theirs] = [heldBy(unit), heldBy(other)];
    return says(mine) || says(theirs) ? alike(mine, theirs) : true;
  };
  const reading: Reading = { ...SHEET, alike: (unit, other) => unit[0] === other[0] && (alike(unit, other) || holdsAlike(unit, other)) };

  // The cells with another content before and after, by the first names. The others count the same on both sides.
  const set = new Map<string, Set<string>>();
  let isMixed = false;
  if (isNamed) {
    const last = change[0]!.after;
    // A row or a column that someone else deleted took its cells along: they say nothing about the change.
    const isLostRow = (name: string) => byName(last).has(name) && !byName(now).has(name);
    const isLostColumn = (name: string) => columnsOf(last).has(name) && !columnsOf(now).has(name);
    for (const { before, after } of change) {
      const [was, is, wasColumns, isColumns] = [byName(before), byName(after), columnsOf(before), columnsOf(after)];
      const names = [...new Set([...wasColumns.keys(), ...isColumns.keys()])];
      for (const name of new Set([...was.keys(), ...is.keys()])) {
        const [old, own] = [was.get(name), is.get(name)];
        const other = names.filter((column) => !old || !own || !wasColumns.has(column) || !isColumns.has(column) || cellAt(old, wasColumns.get(column)!) !== cellAt(own, isColumns.get(column)!));
        if (other.length > 0 && (rowNames!.mixed.has(name) || other.some((column) => columnNames.mixed.has(column)))) isMixed = true;
        const kept = isLostRow(name) ? [] : other.filter((column) => !isLostColumn(column));
        if (kept.length > 0) set.set(name, new Set([...(set.get(name) ?? []), ...kept]));
      }
    }
  }
  /** The cells the change set, with what is in them. */
  const cells = memo((sheet: Sheet) =>
    set.size === 0 ? [] : bodyOf(sheet).flatMap((row) => {
      const name = firstName(sheet, row);
      return [...(set.get(name) ?? [])].flatMap((column) => (columnsOf(sheet).has(column) ? [`${name}\0${column}\0${cellAt(row, columnsOf(sheet).get(column)!)}`] : []));
    }),
  );

  const inUnits = (turns: ReadonlyArray<Around<Sheet>>, unitsOf: (sheet: Sheet) => string[]) => turns.map(({ before, after }) => ({ before: unitsOf(before), after: unitsOf(after) }));
  const traces = tracesOf(inUnits(change, places), reading, { cells: inUnits(change, cells), back: whole === change ? [] : broughtBack(inUnits(whole, places)) });
  const inPlaces = (later: Later<Sheet>) => ({ ...later, texts: later.texts.map(places) });

  const isKept = (here: Sheet, result: Sheet, unitsOf: (sheet: Sheet) => string[], isAnyKnown: boolean) => {
    const counts = inUnits(change, unitsOf).map(({ before, after }) => ({ before: countsIn(before), after: countsIn(after) }));
    const net = netOf(counts);
    const [has, left] = [countsIn(unitsOf(here)), countsIn(unitsOf(result))];
    const tells = (unit: string) => !net.has(unit) && (isAnyKnown || counts.some(({ before, after }) => before.has(unit) || after.has(unit)));
    return [...new Set([...has.keys(), ...left.keys()])].every((unit) => !tells(unit) || (left.get(unit) ?? 0) === (has.get(unit) ?? 0));
  };

  return {
    isOut: (here, later) => {
      const answer = traces.isOut(places(here), inPlaces(later), cells(here));
      return answer === "yes" && isMixed ? "in doubt" : answer;
    },
    isReworded: (here, later) => traces.isReworded(places(here), inPlaces(later)),
    bringsTooMuch: (here, result, later) => traces.bringsTooMuch(places(here), places(result), inPlaces(later)),
    // Without names a row that others changed looks like a new one: only those the change knew can tell.
    keepsTheRest: (here, result) => isKept(here, result, places, isNamed) && isKept(here, result, cells, false),
  };
}

/** Worked out once for each. */
function memo<Of, T>(work: (of: Of) => T): (of: Of) => T {
  const done = new Map<Of, T>();
  return (of) => {
    if (!done.has(of)) done.set(of, work(of));
    return done.get(of)!;
  };
}

/** Only the versions that have a column. */
function withColumn({ sheets, isNext, ask }: Line, has: (sheet: Sheet) => boolean): Line {
  const kept = sheets.flatMap((sheet, at) => (has(sheet) ? [at] : []));
  return {
    sheets: kept.map((at) => sheets[at]!),
    isNext: kept.slice(1).map((at, index) => at === kept[index]! + 1 && isNext[at - 1]!),
    ask: (place) => ask(kept[place + 1]! - 1),
  };
}
