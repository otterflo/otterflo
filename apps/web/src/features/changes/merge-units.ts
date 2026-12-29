import { longestIncreasing, matchBlocks } from "@/features/live/match-blocks";

/*
 * A strict three-way merge, for taking one change out of a file others went on writing in. A text
 * is cut into units (the lines of a file, the blocks of a page) with the exact text between them,
 * and both sides are compared with the same base:
 *
 * - what only one side changed is taken from that side;
 * - what both changed the same way is taken once;
 * - what both changed differently, or wrote at the very same place, is nobody's to decide: null.
 *
 * The merge of a live page (features/live/page-merge.ts) always has an answer, because two people
 * type in it. This one would rather have none.
 */

export interface Pieces {
  /** Text before the first unit: blank lines. */
  leading: string;
  units: string[];
  /** `gaps[i]` is the text between `units[i]` and `units[i + 1]`: line breaks and blank lines. */
  gaps: string[];
  /** Text after the last unit, usually the last line's end. */
  trailing: string;
}

export function joinPieces({ leading, units, gaps, trailing }: Pieces): string {
  let out = leading;
  units.forEach((unit, index) => {
    if (index > 0) out += gaps[index - 1];
    out += unit;
  });
  return out + trailing;
}

const LINE = /[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g;

/** A text as its lines. Blank lines belong to the gaps, so they never decide where a line goes. */
export function linePieces(text: string): Pieces {
  const units: string[] = [];
  const gaps: string[] = [];
  let leading = "";
  let since = "";
  for (const line of text.match(LINE) ?? []) {
    const words = line.replace(/[\r\n]+$/, "");
    if (words.trim() === "") {
      since += line;
      continue;
    }
    if (units.length === 0) leading = since;
    else gaps.push(since);
    units.push(words);
    since = line.slice(words.length);
  }
  return units.length === 0 ? { leading: since, units, gaps, trailing: "" } : { leading, units, gaps, trailing: since };
}

/** How often a list has each of its units. */
export function tally(units: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const unit of units) counts.set(unit, (counts.get(unit) ?? 0) + 1);
  return counts;
}

/** Where units stand that a list has exactly once. */
function onlyOnes(units: readonly string[]): Map<string, number> {
  const places = new Map<string, number>();
  const again = new Set<string>();
  units.forEach((unit, index) => (places.has(unit) ? again.add(unit) : places.set(unit, index)));
  for (const unit of again) places.delete(unit);
  return places;
}

/**
 * What the two sides share, in order. Units that stand once on each side come first, and the rest is
 * matched between them: otherwise three closing brackets in a row could outweigh the function
 * between them, and the function would seem to have moved.
 */
export function matchUnits(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const there = onlyOnes(b);
  const candidates: Array<[number, number]> = [];
  for (const [unit, index] of onlyOnes(a)) {
    const other = there.get(unit);
    if (other !== undefined) candidates.push([index, other]);
  }
  const anchors = longestIncreasing(candidates);
  if (anchors.length === 0) return matchBlocks(a, b);
  const out: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...anchors, [a.length, b.length] as const]) {
    if (x > i && y > j) for (const [p, q] of matchUnits(a.slice(i, x), b.slice(j, y))) out.push([i + p, j + q]);
    if (x < a.length || y < b.length) out.push([x, y]);
    i = x + 1;
    j = y + 1;
  }
  return out;
}

/** One side's edit: base units `from` to `to` became the side's units `start` to `end`. */
export interface Edit {
  from: number;
  to: number;
  start: number;
  end: number;
}

const inserts = (edit: Edit) => edit.from === edit.to;
const deletes = (edit: Edit) => edit.start === edit.end;

/**
 * How a side changed the base, as edits in order that never touch. An edit next to a repeated unit
 * can be told in several ways (which of three closing brackets is the new one?). It is always told
 * the lowest way, so that the same edit reads the same on both sides.
 */
export function editsOf(base: readonly string[], side: readonly string[]): Edit[] {
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  for (const [a, b] of [...matchUnits(base, side), [base.length, side.length] as const]) {
    if (a > i || b > j) edits.push({ from: i, to: a, start: j, end: b });
    i = a + 1;
    j = b + 1;
  }
  for (let k = edits.length - 1; k >= 0; k--) {
    const edit = edits[k]!;
    const next = edits[k + 1];
    const limit = next ? next.from : base.length;
    const slides = () => (inserts(edit) ? side[edit.start] === base[edit.to] : deletes(edit) && base[edit.from] === base[edit.to]);
    while (edit.to < limit && slides()) {
      edit.from++;
      edit.to++;
      edit.start++;
      edit.end++;
    }
    if (next && edit.to === next.from) edits.splice(k, 2, { from: edit.from, to: next.to, start: edit.start, end: next.end });
  }
  return edits;
}

/** Where the base's units stand in the side, for those its edits left alone. */
function keptIn(edits: readonly Edit[], length: number): Map<number, number> {
  const at = new Map<number, number>();
  let i = 0;
  let j = 0;
  for (const edit of [...edits, { from: length, to: length, start: 0, end: 0 }]) {
    for (; i < edit.from; i++, j++) at.set(i, j);
    i = edit.to;
    j = edit.end;
  }
  return at;
}

/** A unit of the result, and where it stands in each text that has it. */
interface Unit {
  text: string;
  base?: number;
  theirs?: number;
  ours?: number;
}

/** What goes into the result in place of base units `from` to `to`. */
interface Step {
  from: number;
  to: number;
  units: Unit[];
}

export const sameUnits = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((unit, index) => unit === b[index]);

/** Where `part` stands in `whole`, all of it in one go, or -1. */
function placeIn(part: readonly string[], whole: readonly string[]): number {
  for (let at = 0; at + part.length <= whole.length; at++) if (part.every((unit, index) => unit === whole[at + index])) return at;
  return -1;
}

/** A side's units and what it edited. */
interface Side {
  units: readonly string[];
  edits: readonly Edit[];
}

/**
 * The pieces of the base an edit may be about: one next to a repeated unit can be told higher up as
 * well (of two list entries that look alike, which lines went?). Null when there is only one way.
 */
function reachOf(edit: Edit, base: readonly string[], side: readonly string[], limit: number): { from: number; to: number } | null {
  if (!inserts(edit) && !deletes(edit)) return null;
  let up = 0;
  while (edit.from - up > limit && (inserts(edit) ? side[edit.end - up - 1] === base[edit.from - up - 1] : base[edit.to - up - 1] === base[edit.from - up - 1])) up++;
  return up === 0 ? null : { from: edit.from - up, to: edit.to };
}

/** Whether one side edited where the other's edit may just as well be: nobody can say which lines it was then. */
const isUnclear = (base: readonly string[], one: Side, other: Side) =>
  one.edits.some((edit, index) => {
    const reach = reachOf(edit, base, one.units, one.edits[index - 1]?.to ?? 0);
    return reach !== null && other.edits.some((each) => each.from < reach.to && each.to > reach.from && !(each.from >= edit.from && each.to <= edit.to));
  });

/** Puts both sides' edits in one list, or null when two of them are about the same piece. */
function combine({ units: theirs, edits: theirEdits }: Side, { units: ours, edits: ourEdits }: Side): Step[] | null {
  const steps: Step[] = [];
  /** Our edits that one of theirs covers already. */
  const covered = new Set<Edit>();

  for (const edit of theirEdits) {
    const units = theirs.slice(edit.start, edit.end);
    let step: Step | null = { from: edit.from, to: edit.to, units: units.map((text, index) => ({ text, theirs: edit.start + index })) };

    for (const our of ourEdits) {
      if (our.from > edit.to || our.to < edit.from) continue;
      const ourUnits = ours.slice(our.start, our.end);
      const samePlace = inserts(edit) && inserts(our);
      const meet = samePlace || (edit.from < our.to && our.from < edit.to);
      if (!meet) {
        // Side by side. What they put here may stand at the edge of ours already: someone wrote it again.
        const back = inserts(edit) && units.length > 0 && (edit.from === our.from ? sameUnits(units, ourUnits.slice(0, units.length)) : sameUnits(units, ourUnits.slice(-units.length)));
        if (back) step = null;
        continue;
      }
      if (edit.from === our.from && edit.to === our.to && sameUnits(units, ourUnits)) {
        step = null;
        break;
      }
      if (samePlace) {
        // One of them wrote everything the other did, and more.
        const at = placeIn(units, ourUnits);
        const ourAt = at < 0 ? placeIn(ourUnits, units) : -1;
        if (at < 0 && ourAt < 0) return null;
        if (at >= 0) step = null;
        else covered.add(our);
        break;
      }
      if (deletes(edit) && deletes(our)) {
        // Both took it out; the step takes out what is left of theirs, ours its own.
        continue;
      }
      // Units edited in place, one for one: fine while both edited each of them the same way.
      const inPlace = edit.to - edit.from === units.length && our.to - our.from === ourUnits.length;
      if (!inPlace) return null;
      for (let at = Math.max(edit.from, our.from); at < Math.min(edit.to, our.to); at++) {
        if (units[at - edit.from] !== ourUnits[at - our.from]) return null;
      }
    }
    if (step) steps.push(step);
  }

  const taken = ourEdits
    .filter((edit) => !covered.has(edit))
    .map((edit): Step => ({ from: edit.from, to: edit.to, units: ours.slice(edit.start, edit.end).map((text, index) => ({ text, ours: edit.start + index })) }));
  return apart(steps, taken);
}

/**
 * Both lists as one, in order, with nothing in two steps: where they still meet they say the same
 * (both deleted it, or edited it the same way, unit for unit), so theirs keeps only what ours lacks.
 */
function apart(theirs: readonly Step[], ours: readonly Step[]): Step[] {
  const rest: Step[] = [];
  for (const step of theirs) {
    const meets = ours.filter((our) => step.from < our.to && our.from < step.to);
    if (meets.length === 0) {
      rest.push(step);
      continue;
    }
    for (let at = step.from; at < step.to; at++) {
      if (meets.some((our) => our.from <= at && at < our.to)) continue;
      const unit = step.units[at - step.from];
      rest.push({ from: at, to: at + 1, units: unit ? [unit] : [] });
    }
  }
  // At one place, what is put in goes before what is replaced there.
  return [...rest, ...ours].sort((a, b) => a.from - b.from || a.to - b.to);
}

const breaksIn = (gap: string) => gap.match(/\r\n|\n|\r/g)?.length ?? 0;

export interface MergeOptions {
  /** The least that goes between two units that never stood next to each other. */
  between: (previous: string, next: string) => string;
}

/** Merges two sides of `base`, or null when both changed the same piece (see the top of this file). */
export function mergeUnits(base: Pieces, theirs: Pieces, ours: Pieces, { between }: MergeOptions): Pieces | null {
  const theirEdits = editsOf(base.units, theirs.units);
  const ourEdits = editsOf(base.units, ours.units);
  const [their, our] = [{ units: theirs.units, edits: theirEdits }, { units: ours.units, edits: ourEdits }];
  const steps = isUnclear(base.units, their, our) || isUnclear(base.units, our, their) ? null : combine(their, our);
  if (!steps) return null;

  const theirAt = keptIn(theirEdits, base.units.length);
  const ourAt = keptIn(ourEdits, base.units.length);
  const units: Unit[] = [];
  let at = 0;
  const keepTo = (end: number) => {
    for (; at < end; at++) units.push({ text: base.units[at]!, base: at, theirs: theirAt.get(at), ours: ourAt.get(at) });
  };
  for (const step of steps) {
    keepTo(step.from);
    units.push(...step.units);
    at = Math.max(at, step.to);
  }
  keepTo(base.units.length);

  const gaps = units.slice(1).map((unit, index) => gapBetween(units[index]!, unit, { base, theirs, ours }, between));
  /** What ours has, unless only they changed it. */
  const edge = (key: "leading" | "trailing") => {
    // Without a unit all of a text is in front, and the end of the last line went with that line.
    if (ours.units.length === 0 && base.units.length > 0) return units.length === 0 ? ours[key] : theirs[key];
    return ours[key] === base[key] && (theirs.units.length > 0 || units.length === 0) ? theirs[key] : ours[key];
  };
  return { leading: edge("leading"), units: units.map((unit) => unit.text), gaps, trailing: edge("trailing") };
}

function gapBetween(previous: Unit, next: Unit, texts: { base: Pieces; theirs: Pieces; ours: Pieces }, between: MergeOptions["between"]): string {
  const gapIn = (key: "base" | "theirs" | "ours"): string | undefined => {
    const a = previous[key];
    return a !== undefined && next[key] === a + 1 ? texts[key].gaps[a] : undefined;
  };
  const base = gapIn("base");
  const theirs = gapIn("theirs");
  const ours = gapIn("ours");
  if (ours !== undefined) return ours === base && theirs !== undefined ? theirs : ours;
  if (theirs !== undefined) return theirs;
  if (base !== undefined) return base;
  // Never neighbors: the wider of the space one had after it and the other before it.
  const near = [
    previous.ours === undefined ? undefined : texts.ours.gaps[previous.ours],
    previous.theirs === undefined ? undefined : texts.theirs.gaps[previous.theirs],
    next.ours === undefined ? undefined : texts.ours.gaps[next.ours - 1],
    next.theirs === undefined ? undefined : texts.theirs.gaps[next.theirs - 1],
    between(previous.text, next.text),
  ].filter((gap): gap is string => gap !== undefined);
  return near.reduce((widest, gap) => (breaksIn(gap) > breaksIn(widest) ? gap : widest));
}
