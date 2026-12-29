import { isArtboardId, isElementId, parseArtboard, type ParsedNode } from "@otterflo/design";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { lineEndingOf, parsePage, type MarkdownKit } from "@/features/files/editor/page/markdown-model";
import { splitTaskText } from "@/features/tasks/task-text";
import { broughtBack, CODE, LAYERS, PROSE, tracesOf, withNow, type Reading, type Turn } from "./merge-checks";
import { sheetWithout } from "./merge-sheet";
import { joinPieces, linePieces, mergeUnits, tally, type MergeOptions, type Pieces } from "./merge-units";

/*
 * Takes one change out of a text others went on writing in: the text as it stands now, without
 * what the change did, and with everything else exactly as it is. Null when that would be a guess:
 * the same piece was changed again, something would stand there twice, or the file wouldn't read as
 * what it is any more. The text itself comes back when the change isn't in it any more.
 */

/** How a text is taken apart: pages by block, tables by row and cell, the rest line by line. */
export type TextKind = "page" | "task" | "text" | "json" | "artboard" | "csv" | "tsv";

/** A change as the texts around it, and around each of its turns when others wrote in between: the newest first. */
export type ChangeTexts = ReadonlyArray<Turn<string>>;

/** The text of now without the change, or null when nobody but a person can say what it should be. */
export function withoutChange(kind: TextKind, change: ChangeTexts, now: string): string | null {
  switch (kind) {
    case "csv":
      return sheetWithout(change, now, ",");
    case "tsv":
      return sheetWithout(change, now, "\t");
    case "page":
      return inOneEnding(change, now, startsWithRule(change, now) ? proseWithout : isLong(change, now) ? taskWithout : pageWithout);
    case "task":
      return inOneEnding(change, now, taskWithout);
    case "json":
      return inOneEnding(change, now, jsonWithout);
    case "artboard":
      return inOneEnding(change, now, artboardWithout);
    case "text":
      return inOneEnding(change, now, textWithout);
  }
}

/** The same change in one part of the texts. */
const partOf = <Whole, Part>(change: ReadonlyArray<Turn<Whole>>, part: (whole: Whole) => Part): Array<Turn<Part>> =>
  change.map(({ before, after, later }) => ({ before: part(before), after: part(after), later: { ...later, texts: later.texts.map(part) } }));

// Line endings --------------------------------------------------------------------------------

type Ending = "\n" | "\r\n";
type Merge = (change: ChangeTexts, now: string, eol: Ending) => string | null;

/** The line ending a text uses everywhere; null when it mixes them, undefined when it has one line. */
function endingOf(text: string): Ending | null | undefined {
  const breaks = new Set(text.match(/\r\n|\n|\r/g) ?? []);
  if (breaks.size === 0) return undefined;
  const [only] = breaks;
  return breaks.size === 1 && only !== "\r" ? (only as Ending) : null;
}

/**
 * Compares the texts as if all had the same line ends, and then gives the result the right ones:
 * those of now when someone changed them since, else those from before the change. Texts that mix
 * them are taken as they are.
 */
function inOneEnding(change: ChangeTexts, now: string, merge: Merge): string | null {
  const endings = change.map(({ before, after }) => ({ before: endingOf(before), after: endingOf(after) }));
  let ending = endingOf(now);
  if (ending === null || endings.some(({ before, after }) => before === null || after === null)) return merge(change, now, lineEndingOf(now));
  const plain = (text: string) => text.replace(/\r\n/g, "\n");
  const merged = merge(partOf(change, plain), plain(now), "\n");
  if (merged === null) return null;
  for (const { before, after } of endings) if (ending === undefined || after === undefined || ending === after) ending = before ?? ending ?? after;
  return ending === "\r\n" ? merged.replace(/\n/g, ending) : merged;
}

// Lines ---------------------------------------------------------------------------------------

/** The units of now without the change, one turn at a time and the newest first; null when that would be a guess. */
function takeOut(change: ReadonlyArray<Turn<Pieces>>, now: Pieces, reading: Reading, between: MergeOptions["between"]): Pieces | null {
  const turns = partOf(change, (pieces): readonly string[] => pieces.units);
  const whole = tracesOf(turns, reading);
  const last = turns[0]!.later;
  const back = broughtBack(turns);
  const each = turns.length === 1 ? [whole] : turns.map((turn) => tracesOf([turn], reading, { back }));
  const isOut = whole.isOut(now.units, last);
  if (isOut === "not known") return null;
  // What someone made of an older turn's words before the next one shows only when that turn is asked by itself.
  if (isOut === "yes" && !each.some((traces, index) => traces.isReworded(now.units, turns[index]!.later))) return now;
  let left = now;
  for (const [index, { before, after }] of change.entries()) {
    // Without a newer turn it is another text than the one the file has.
    const later = left === now ? turns[index]!.later : withNow(turns[index]!.later, now.units);
    const traces = each[index]!;
    const isTurnOut = traces.isOut(left.units, later);
    if (isTurnOut === "not known") return null;
    if (isTurnOut === "yes") continue;
    const merged = mergeUnits(after, before, left, { between });
    if (!merged || !traces.leavesTheRest(left.units, merged.units, later)) return null;
    const isLeft = traces.isOut(merged.units, withNow(later, left.units));
    if (isLeft !== "yes" && isLeft !== "no sign") return null;
    // Brackets and blank lines look alike everywhere. These were the right ones when there is nothing left to take out.
    if (isLeft === "no sign") {
      const again = mergeUnits(after, before, merged, { between });
      if (!again || joinPieces(again) !== joinPieces(merged)) return null;
    }
    left = merged;
  }
  if (change.length === 1 || joinPieces(left) === joinPieces(now)) return left;
  // Each turn is out, and nothing else happened. Together they have to say the same.
  return whole.leavesTheRest(now.units, left.units, last) && whole.isOut(left.units, withNow(last, now.units)) === "yes" ? left : null;
}

function linesWithout(change: ChangeTexts, now: string, reading: Reading, between: MergeOptions["between"]): string | null {
  const left = takeOut(partOf(change, linePieces), linePieces(now), reading, between);
  return left && joinPieces(left);
}

const textWithout: Merge = (change, now, eol) => linesWithout(change, now, CODE, () => eol);

/** A list's item or a table's row: two of them can stand right under each other. */
const ITEM_OR_ROW = /^(?: {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)| {0,3}\|)/;
/** Right under a paragraph this makes a heading of it. */
const RULE = /^ {0,3}(?:-+|=+)[ \t]*$/;

/** The text of a page or a task line by line. A list keeps a blank line around it, and so does a rule. */
const proseWithout: Merge = (change, now, eol) =>
  linesWithout(change, now, PROSE, (previous, next) => (RULE.test(next) || (/^\S/.test(next) && ITEM_OR_ROW.test(previous) !== ITEM_OR_ROW.test(next)) ? eol + eol : eol));

// Front matter --------------------------------------------------------------------------------

const KEY = /^([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:/;

function keysOf(head: string): string[] {
  return head.split(/\r\n|\n|\r/).flatMap((line) => KEY.exec(line)?.[1]?.toLowerCase() ?? []);
}

/** The lines on top of a page or a task, taken back line by line; no key may be in them twice. */
const headWithout: Merge = (change, now, eol) => {
  const head = linesWithout(change, now, PROSE, () => eol);
  if (head === null || head === now) return head;
  const known = [now, ...change.map(({ before }) => before)].map((text) => tally(keysOf(text)));
  return [...tally(keysOf(head))].every(([key, count]) => count <= Math.max(1, ...known.map((keys) => keys.get(key) ?? 0))) ? head : null;
};

// Pages ---------------------------------------------------------------------------------------

let kit: MarkdownKit | null = null;

interface OpenPage {
  head: string;
  body: Pieces;
}

/** The last pages opened: the same ones are looked at again when a save has to be repeated. */
const opened = new Map<string, OpenPage>();

function openPage(text: string): OpenPage {
  const known = opened.get(text);
  if (known) return known;
  if (opened.size >= 32) opened.delete(opened.keys().next().value!);
  const page = takeApart(text);
  opened.set(text, page);
  return page;
}

/** A page as its blocks, with a list's items and a table's rows each on their own. */
function takeApart(text: string): OpenPage {
  const source = parsePage(text, (kit ??= createPageKit()));
  const units: string[] = [];
  const gaps: string[] = [];
  source.blocks.forEach((block, index) => {
    if (index > 0) gaps.push(source.gaps[index - 1]!);
    const parts = block.rows ? rowsOf(block.raw) : itemsOf(block.raw);
    const whole = joinPieces(parts) === block.raw;
    units.push(...(whole ? parts.units : [block.raw]));
    if (whole) gaps.push(...parts.gaps);
  });
  return { head: source.head, body: { leading: source.leading, units, gaps, trailing: source.trailing } };
}

function rowsOf(raw: string): Pieces {
  const units = raw.split("\n");
  return { leading: "", units, gaps: units.slice(1).map(() => "\n"), trailing: "" };
}

const ITEM = /^( {0,3})(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

/** A list as its items, each with what is under it. Any other block is one unit. */
function itemsOf(raw: string): Pieces {
  const units: string[] = [];
  const gaps: string[] = [];
  let item: string[] = [];
  /** Where the text of the current item starts: a mark further in belongs to a list inside it. */
  let inside = 0;
  const close = (isLast: boolean) => {
    let end = item.length;
    while (!isLast && end > 1 && item[end - 1]!.trim() === "") end--;
    units.push(item.slice(0, end).join("\n"));
    if (!isLast) gaps.push(["", ...item.slice(end), ""].join("\n"));
  };
  for (const [index, line] of raw.split("\n").entries()) {
    const mark = ITEM.exec(line);
    if (index > 0 && inside > 0 && mark && mark[1]!.length < inside) {
      close(false);
      item = [];
    }
    if (mark && item.length === 0) inside = mark[0].length;
    item.push(line);
  }
  close(true);
  return { leading: "", units, gaps, trailing: "" };
}

const RULE_ON_TOP = /^\uFEFF?---[ \t]*(?:\r?\n(?!---|\.\.\.|[a-z_][\w-]*[ \t]*:)|$)/i;
/**
 * A page that starts with a rule: all of it up to the next rule is read as front matter then, and a
 * paragraph would be in one part before someone put that rule there and in the other after it.
 */
const startsWithRule = (change: ChangeTexts, now: string) => [now, ...change.flatMap(({ before, after }) => [before, after])].some((text) => RULE_ON_TOP.test(text));

/** Reading a page's blocks takes longer the more there are of them. One this long goes line by line, as a task's text does. */
const MANY_LINES = 2500;
const isLong = (change: ChangeTexts, now: string) => [now, ...change.flatMap(({ before, after }) => [before, after])].some((text) => text.split("\n", MANY_LINES + 1).length > MANY_LINES);

const pageWithout: Merge = (change, now, eol) => {
  const pages = partOf(change, openPage);
  const page = openPage(now);
  const head = headWithout(partOf(pages, (each) => each.head), page.head, eol);
  const between = (previous: string, next: string) => (ITEM_OR_ROW.test(previous) && ITEM_OR_ROW.test(next) ? eol : eol + eol);
  const body = takeOut(partOf(pages, (each) => each.body), page.body, PROSE, between);
  if (head === null || !body) return null;
  if (head === page.head && body === page.body) return now;
  const text = head + joinPieces(body);
  // Read again, it has to be the same blocks: two paragraphs must not have run together.
  const read = openPage(text);
  return read.head === head && read.body.units.length === body.units.length && read.body.units.every((unit, index) => unit === body.units[index]) ? text : null;
};

// Tasks ---------------------------------------------------------------------------------------

const taskWithout: Merge = (change, now, eol) => {
  const tasks = partOf(change, splitTaskText);
  const task = splitTaskText(now);
  const head = headWithout(partOf(tasks, (each) => each.head), task.head, eol);
  const body = proseWithout(partOf(tasks, (each) => each.body), task.body, eol);
  if (head === null || body === null) return null;
  return splitTaskText(head + body).head === head ? head + body : null;
};

// JSON ----------------------------------------------------------------------------------------

function readsAsJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** How many names the objects in a value have, all the way down. */
function nameCount(value: unknown): number {
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + nameCount(item), 0);
  if (value === null || typeof value !== "object") return 0;
  return Object.values(value).reduce<number>((sum, item) => sum + 1 + nameCount(item), 0);
}

/** How many names the text writes down: more than the value has means one stands there twice. */
const writtenNames = (text: string) => [...text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)].filter((match) => match[1] !== undefined).length;

/** JSON as its lines without the commas at their ends: a line that is added last gives the one above it a comma, which is no change to it. */
function jsonPieces(text: string): Pieces {
  const pieces = linePieces(text);
  return { ...pieces, units: pieces.units.map((unit) => unit.replace(/,$/, "")) };
}

function joinJson(pieces: Pieces): string {
  const takesComma = (unit: string, next: string | undefined) => next !== undefined && !/[{[:]\s*$/.test(unit) && !/^\s*[}\],:]/.test(next);
  return joinPieces({ ...pieces, units: pieces.units.map((unit, index) => (takesComma(unit, pieces.units[index + 1]) ? `${unit},` : unit)) });
}

const jsonWithout: Merge = (change, now, eol) => {
  const texts = [now, ...change.flatMap(({ before, after }) => [before, after])];
  // A file that never was strict JSON (with comments, say) goes by its lines alone.
  if (!texts.some(readsAsJson)) return textWithout(change, now, eol);
  const byEntry = texts.every((text) => readsAsJson(text) && joinJson(jsonPieces(text)) === text);
  const left = byEntry ? takeOut(partOf(change, jsonPieces), jsonPieces(now), CODE, () => eol) : null;
  const text = byEntry ? left && joinJson(left) : textWithout(change, now, eol);
  if (text === null || text === now) return text;
  return readsAsJson(text) && writtenNames(text) === nameCount(JSON.parse(text)) ? text : null;
};

// Artboards -----------------------------------------------------------------------------------

const TAG = /<(\/?)([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const ID = /\sdata-oid="([^"]*)"/;
const VOID = new Set(["img", "br", "hr", "input", "source", "wbr"]);

/** Each layer and the one it is in. Null when an element that opens doesn't close again, in order. */
function parentsIn(html: string): Map<string, string> | null {
  const parents = new Map<string, string>();
  const open: Array<{ element: string; id: string }> = [];
  for (const [tag, slash, name] of html.matchAll(TAG)) {
    const element = name!.toLowerCase();
    if (slash) {
      if (open.pop()?.element !== element) return null;
      continue;
    }
    const id = ID.exec(tag)?.[1];
    if (id !== undefined) parents.set(id, open[open.length - 1]?.id ?? "");
    if (!VOID.has(element) && !tag.endsWith("/>")) open.push({ element, id: id ?? "" });
  }
  return open.length === 0 ? parents : null;
}

const layerIds = (html: string) => [...html.matchAll(/\sdata-oid="([^"]*)"/g)].map((match) => match[1]!);
/** An id the parser keeps. It gives any other a new one. */
const isId = (id: string) => isElementId(id) || isArtboardId(id);

function idsIn(node: ParsedNode, ids: Set<string> = new Set()): Set<string> {
  ids.add(node.oid);
  for (const child of node.children) if (child.type === "element") idsIn(child, ids);
  return ids;
}

/**
 * An artboard has a line for each layer. It must still read, with every layer in it once, in the
 * layer it is in now, and none that the change made.
 */
const artboardWithout: Merge = (change, now, eol) => {
  const text = linesWithout(change, now, LAYERS, () => eol);
  if (text === null || text === now) return text;
  const [parents, parentsNow] = [parentsIn(text), parentsIn(now)];
  if (!parents || !parentsNow) return null;
  const sides = change.map(({ before, after }) => [parentsIn(before), parentsIn(after)] as const);
  // The layer around it was the change's, or closes somewhere else now.
  const isMoved = (id: string) => parentsNow.has(id) && parentsNow.get(id) !== parents.get(id) && sides.every(([before, after]) => before?.get(id) === after?.get(id));
  if ([...parents.keys()].some(isMoved)) return null;
  const layers = layerIds(text);
  const first = new Set(layerIds(change[change.length - 1]!.before));
  const made = change.flatMap(({ before, after }) => {
    const old = new Set(layerIds(before));
    return layerIds(after).filter((id) => !old.has(id) && !first.has(id));
  });
  const there = new Set(layerIds(now));
  const last = new Set(layerIds(change[0]!.after));
  const deleted = new Set(change.flatMap(({ before, after }) => layerIds(before).filter((id) => !last.has(id) && !layerIds(after).includes(id))));
  // One that someone else deleted since doesn't come back because the change had moved it.
  const isBack = (id: string) => !there.has(id) && !deleted.has(id);
  if (new Set(layers).size !== layers.length || layers.some((id) => made.includes(id) || isBack(id))) return null;
  const read = idsIn(parseArtboard(text).root);
  return layers.every((id) => read.has(id) || !isId(id)) ? text : null;
};
