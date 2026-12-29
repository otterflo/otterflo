import { editsOf, matchUnits, sameUnits, tally } from "./merge-units";

/*
 * Two questions about a text a change was made in, asked of its units (lines, blocks, rows, cells):
 *
 * - is the change out of it? Then there is nothing to undo, or an undo did what it should;
 * - did an undo touch anything else? Then it isn't one.
 *
 * They look at what stands there, not at how a merge got there, so they also catch what a merge
 * gets wrong.
 */

/** What stands around a change nobody else wrote in between. */
export interface Around<Side> {
  before: Side;
  after: Side;
}

/** The texts a file had after a change and before now, the oldest first, as many as are at hand. */
export interface Later<Side> {
  texts: readonly Side[];
  /** For each of them, and then for now: whether no text is missing right before it. */
  isNext: readonly boolean[];
  /** Says that a text missing right before this one could settle a doubt. */
  ask: (place: number) => void;
}

/** One turn of a change, with what the file said later. A run that others interrupted has several. */
export interface Turn<Side> extends Around<Side> {
  later: Later<Side>;
}

type Units = readonly string[];
type Test = (unit: string) => boolean;

/** How the units of a kind of file are told apart. */
export interface Reading {
  /** Whether a unit says something. A rule, a fence or a closing bracket is no sign of a change. */
  says: Test;
  /** The same line may stand in many places, as `return null;` does: one that does is no sign either. */
  repeats: boolean;
  /** What a unit is called, whatever else it says: a layer's id, the key of a value. */
  nameOf?: (unit: string) => string | undefined;
  /** The name is an id: what has it is the same thing, also when someone deleted it and brought it back. */
  isId?: boolean;
  /** Whether a unit is most likely the other one with some of its words changed. */
  alike?: (unit: string, other: string) => boolean;
}

export const says: Test = (unit) => /[a-z0-9]/i.test(unit) || /[\p{L}\p{N}]/u.test(unit);
const KEY = /^\s*(?:[-*+]\s+)?["']?([\p{L}\p{N}_ .-]{1,60}?)["']?\s*:/u;
const LAYER = /\sdata-oid="([^"]*)"/;

type Tally = ReadonlyMap<string, number>;
const countOf = (counts: Tally, unit: string) => counts.get(unit) ?? 0;

const counted = new WeakMap<Units, Tally>();
/** Counts units, the same list only once: a long text is asked about again and again. */
export function countsIn(units: Units): Tally {
  const counts = counted.get(units) ?? tally(units);
  counted.set(units, counts);
  return counts;
}

const wordsOf = (unit: string) => unit.match(/[\p{L}\p{N}_]+/gu) ?? [];
/** A list item's mark and checkbox. */
const MARK = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

/** What a unit says, taken apart once: a long file compares each of them with many others. */
interface Said {
  key: string | undefined;
  words: Tally;
  /** Without its key. */
  rest: Tally;
  /** Its lines of more than one word, when it has several lines. */
  lines: ReadonlySet<string> | null;
}
const said = new Map<string, Said>();

function saidBy(unit: string): Said {
  let known = said.get(unit);
  if (!known) {
    if (said.size >= 50_000) said.clear();
    known = {
      key: KEY.exec(unit)?.[1],
      words: tally(wordsOf(unit.replace(MARK, ""))),
      rest: tally(wordsOf(unit.replace(KEY, ""))),
      lines: unit.includes("\n") ? new Set(unit.split("\n").filter((line) => wordsOf(line).length > 1)) : null,
    };
    said.set(unit, known);
  }
  return known;
}

/** Whether at least half of what a unit says is in the other, or a whole line. Without the key, when both have the same. */
export function alike(unit: string, other: string): boolean {
  const [mine, theirs] = [saidBy(unit), saidBy(other)];
  if (mine.lines && theirs.lines) for (const line of mine.lines) if (theirs.lines.has(line)) return true;
  const part = mine.key !== undefined && mine.key === theirs.key ? "rest" : "words";
  let all = 0;
  let shared = 0;
  for (const [word, count] of mine[part]) {
    all += count;
    shared += Math.min(count, countOf(theirs[part], word));
  }
  return all > 0 && shared * 2 >= all;
}

/** Prose, lists, tables and front matter. */
export const PROSE: Reading = { says, repeats: false, nameOf: (unit) => KEY.exec(unit)?.[1], alike };
/** Code and JSON, line by line. */
export const CODE: Reading = { ...PROSE, repeats: true };
/** An artboard: a line is its layer, whatever else is in it. */
export const LAYERS: Reading = { says, repeats: true, nameOf: (unit) => LAYER.exec(unit)?.[1], isId: true };
/** A sheet: every row and every cell tells, an empty one, too. */
export const SHEET: Reading = { says: () => true, repeats: false, alike };

/**
 * - "yes": what the change wrote is gone and what it took out is back;
 * - "no": something of it is still there, or still missing;
 * - "in doubt": it is gone, but something much like it is there, or it came back somewhere else;
 * - "not known": the same, and a text missing in between could tell;
 * - "no sign": it only changed what tells nothing, like blank lines.
 */
export type IsOut = "yes" | "no" | "in doubt" | "not known" | "no sign";

export interface Traces {
  /**
   * Whether the change isn't in a text any more. What the file said between the change and this
   * text shows what became of the change's own words. `cells` are units that only count, wherever
   * they stand.
   */
  isOut: (now: Units, later: Later<Units>, cells?: Units) => IsOut;
  /** Whether someone changed what the change wrote: it is gone, and the same thing with other words is there. */
  isReworded: (now: Units, later: Later<Units>) => boolean;
  /**
   * Whether an undo left everything else alone: what the change didn't touch is there as often as
   * now and in the same order, and what comes back doesn't stand there twice.
   */
  leavesTheRest: (now: Units, result: Units, later: Later<Units>) => boolean;
  /**
   * Whether something comes back that shouldn't: it is there already, only with other words, or
   * someone deleted it in the words the change had given it.
   */
  bringsTooMuch: (now: Units, result: Units, later: Later<Units>) => boolean;
}

/** The same, up to an undo of now: nothing is missing between the two. */
export const withNow = <Side>({ texts, isNext, ask }: Later<Side>, now: Side): Later<Side> => ({ texts: [...texts, now], isNext: [...isNext, true], ask });

/** How many more of each unit there are because of a change; only those it changed the number of. */
export function netOf(sides: ReadonlyArray<Around<Tally>>): Map<string, number> {
  const net = new Map<string, number>();
  for (const { before, after } of sides) {
    for (const [unit, count] of after) net.set(unit, (net.get(unit) ?? 0) + count);
    for (const [unit, count] of before) net.set(unit, (net.get(unit) ?? 0) - count);
  }
  for (const [unit, by] of net) if (by === 0) net.delete(unit);
  return net;
}

/** Where units stand that are there exactly once, in order. */
function placesOf(units: Units, counts: Tally): Map<string, number> {
  return new Map(units.flatMap((unit, index) => (counts.get(unit) === 1 ? [[unit, index] as const] : [])));
}

const inTurn = (places: readonly number[]) => places.every((place, index) => index === 0 || places[index - 1]! < place);

/** Two lists of places for the same things: whether both have them in the same order. */
function sameOrder(a: readonly number[], b: readonly number[]): boolean {
  const order = a.map((_, index) => index).sort((x, y) => a[x]! - a[y]!);
  return order.every((index, at) => at === 0 || b[order[at - 1]!]! < b[index]!);
}

/** So many units that not every two of them can be looked at. */
const MANY = 4000;
/** So many pairs of units that comparing what they say would stop the page. More than that stays in doubt. */
const MANY_PAIRS = 2_000_000;

/** What stands in a text without a change: what was there before it, and what it took out of others' work later. */
export function broughtBack(change: ReadonlyArray<Around<Units>>): Units {
  const net = netOf(change.map(({ before, after }) => ({ before: countsIn(before), after: countsIn(after) })));
  return [...change[change.length - 1]!.before, ...[...net].flatMap(([unit, by]) => (by < 0 ? [unit] : []))];
}

export interface TraceOptions {
  /** The change again, in units that only count, wherever they stand. */
  cells?: ReadonlyArray<Around<Units>>;
  /** For one turn of a longer change, what all of it brings back: when that is there, nobody wrote it anew. */
  back?: Units;
}

/** What a change left behind in a text. `change` has its turns, the newest first. */
export function tracesOf(change: ReadonlyArray<Around<Units>>, reading: Reading, { cells, back = [] }: TraceOptions = {}): Traces {
  const counts = change.map(({ before, after }) => ({ before: countsIn(before), after: countsIn(after) }));
  const edits = change.map(({ before, after }) => editsOf(before, after));
  /** Where the units stand that a turn wrote. */
  const ownPlaces = change.map(({ after }, index) => new Set(edits[index]!.flatMap((edit) => after.slice(edit.start, edit.end).map((_, at) => edit.start + at))));
  const net = netOf(counts);
  const by = (unit: string) => net.get(unit) ?? 0;
  const known = new Set(change.flatMap(({ before, after }) => [...before, ...after]));
  const touched = [...new Set(change.flatMap(({ before, after }, index) => edits[index]!.flatMap((edit) => [...before.slice(edit.from, edit.to), ...after.slice(edit.start, edit.end)])))];
  const last = counts[0]!.after;
  /** What the change took from its place and put down somewhere else, with the turn that took it. What it wrote first and took out later has no old place. */
  const moved = new Map<string, number>();
  const met = new Set<string>();
  for (let index = change.length - 1; index >= 0; index--) {
    const { before, after } = change[index]!;
    const taken = edits[index]!.flatMap((edit) => before.slice(edit.from, edit.to));
    for (const unit of taken) if (by(unit) === 0 && !met.has(unit)) moved.set(unit, index);
    for (const unit of [...taken, ...edits[index]!.flatMap((edit) => after.slice(edit.start, edit.end))]) met.add(unit);
  }
  const loose = cells && { net: netOf(cells.map(({ before, after }) => ({ before: countsIn(before), after: countsIn(after) }))), last: countsIn(cells[0]!.after) };

  /** Whether a unit stands in one of these texts more than once. */
  const isRepeated = (unit: string, now: Tally) => reading.repeats && (countOf(now, unit) > 1 || counts.some(({ before, after }) => countOf(before, unit) > 1 || countOf(after, unit) > 1));

  /** Picks the units that show whether the change is there. */
  const tellingIn = (now: Tally): Test => {
    const tells: Test = (unit) => reading.says(unit) && !isRepeated(unit, now);
    if (touched.some(tells)) return tells;
    return touched.some(reading.says) ? reading.says : () => true;
  };

  /** Whether what the change added is gone and what it took out is back, by how often each stands there. Undefined when nothing tells. */
  const countsAreOut = (own: Tally, newest: Tally, now: Tally, tells: Test): boolean | undefined => {
    let found: true | undefined;
    for (const [unit, more] of own) {
      if (!tells(unit)) continue;
      found = true;
      const [is, was] = [countOf(now, unit), Math.max(0, countOf(newest, unit) - more)];
      if (more > 0 ? is > was : is < was) return false;
    }
    return found;
  };

  /**
   * Whether what the change moved stands in its old order. Undefined when it moved nothing that is
   * still there. Two units are judged by the turns that had both.
   */
  const inOldOrder = (now: Units, has: Tally, tells: Test): boolean | undefined => {
    if (!touched.some((unit) => by(unit) === 0)) return undefined;
    const sides = change.map(({ before, after }, index) => [placesOf(before, counts[index]!.before), placesOf(after, counts[index]!.after)] as const).reverse();
    const here = [...placesOf(now, has).keys()].filter(tells);
    const moves = sides.flatMap(([was, is]) => {
      const both = here.filter((unit) => was.has(unit) && is.has(unit));
      return sameOrder(both.map((unit) => was.get(unit)!), both.map((unit) => is.get(unit)!)) ? [] : [{ was, is, both: new Set(both) }];
    });
    if (moves.length === 0) return undefined;
    const shared = here.filter((unit) => moves.some(({ both }) => both.has(unit)));
    if (shared.length > MANY) {
      const [{ was, both }] = moves as [(typeof moves)[number]];
      return inTurn(shared.flatMap((unit) => (both.has(unit) ? [was.get(unit)!] : [])));
    }
    const places = moves.map(({ was, is, both }) => shared.map((unit) => (both.has(unit) ? ([was.get(unit)!, is.get(unit)!] as const) : null)));
    let found: true | undefined;
    for (let i = 0; i < shared.length; i++) {
      for (let j = i + 1; j < shared.length; j++) {
        let turns = 0;
        let inOrder = true;
        for (const move of places) {
          const [one, other] = [move[i], move[j]];
          if (!one || !other) continue;
          const first = one[0] < other[0];
          if (first === one[1] < other[1]) continue;
          if (turns++ === 0) inOrder = first;
        }
        // Turned around and back again by the change itself: nothing to see.
        if (turns % 2 === 0) continue;
        if (!inOrder) return false;
        found = true;
      }
    }
    return found;
  };

  /**
   * Whether what the change only took out is back where it was, and what it moved, too: next to an
   * old neighbor, or between those that are still in their place. Written down somewhere else, it
   * is someone's own.
   */
  const isBackInPlace = (now: Units, has: Tally, tells: Test): boolean =>
    change.every(({ before, after }, index) => {
      const isTaken: Test = (unit) => tells(unit) && by(unit) < 0;
      const isMoved: Test = (unit) => tells(unit) && moved.get(unit) === index && has.has(unit);
      const taken = edits[index]!.flatMap((edit) => {
        // Where something stands in the place of what was taken out, that is gone by now: then it is back.
        const units = before.slice(edit.from, edit.to).map((unit, at) => [unit, edit.from + at] as const).filter(([unit]) => isMoved(unit) || (edit.end === edit.start && isTaken(unit)));
        return units.length > 0 ? [{ edit, units }] : [];
      });
      if (taken.length === 0) return true;
      const at = new Map(matchUnits(after, now));
      // Something it moved is no neighbor of its own old place.
      for (const edit of edits[index]!) for (let place = edit.start; place < edit.end; place++) if (moved.has(after[place]!)) at.delete(place);
      const pairs = new Set(now.slice(1).map((unit, place) => `${now[place]}\0${unit}`));
      return taken.every(({ edit, units }) => {
        let [previous, next] = [edit.start - 1, edit.end];
        while (previous >= 0 && !at.has(previous)) previous--;
        while (next < after.length && !at.has(next)) next++;
        const here = new Set(now.slice(previous < 0 ? 0 : at.get(previous)! + 1, next < after.length ? at.get(next) : now.length));
        return units.every(([unit, place]) => here.has(unit) || pairs.has(`${before[place - 1]}\0${unit}`) || pairs.has(`${unit}\0${before[place + 1]}`));
      });
    });

  let names: Tally[][] | undefined;
  /** What a unit is called on one side of the change. A name many things have (`"id": …`) says nothing. */
  const nameOn = (side: 0 | 1, unit: string): string | undefined => {
    const name = reading.nameOf?.(unit);
    if (name === undefined) return undefined;
    names ??= change.map(({ before, after }) => [before, after].map((units) => tally(units.flatMap((each) => reading.nameOf!(each) ?? []))));
    return names.every((sides) => countOf(sides[side]!, name) < 2) ? name : undefined;
  };
  const isCalled = (name: string | undefined, unit: string) => name !== undefined && reading.nameOf!(unit) === name;
  const written = new WeakMap<Units, string[]>();
  const isBack = new Set(back);
  /** What others wrote in a text since: units the change didn't know, and more of those it didn't take out. */
  const writtenSince = (units: Units): string[] => {
    const isFresh = (unit: string, count: number) => reading.says(unit) && !isBack.has(unit) && (!known.has(unit) || (by(unit) >= 0 && count > countOf(last, unit)));
    const fresh = written.get(units) ?? [...countsIn(units)].flatMap(([unit, count]) => (isFresh(unit, count) ? [unit] : []));
    written.set(units, fresh);
    return fresh;
  };

  /**
   * Whether a unit is still there at the end of these texts, as it was or with other words.
   * Something like it that stood beside it, or that came after it was gone, is someone's own. Not
   * when the unit had other words by then: those may have changed once more. Nor when someone wrote
   * the unit down again (`atFirst` is false then): it may be made from a copy.
   */
  const isStillThere = (unit: string, isForm: Test, now: Units, { texts, isNext, ask }: Later<Units>, atFirst: boolean): boolean => {
    /** A second copy that the change wrote is gone when only the first is left. */
    const most = atFirst ? countOf(last, unit) : 1;
    const others = new Set<string>();
    const became = new Set<string>();
    let isThere = atFirst;
    let wasItself = atFirst;
    for (const [place, text] of [...texts, now].entries()) {
      const wasReworded = isThere && !wasItself;
      const here = writtenSince(text).filter((other) => other !== unit && !others.has(other) && isForm(other));
      const isItself = countOf(countsIn(text), unit) >= most;
      if (!isItself && here.length > 0 && !isNext[place] && (atFirst ? wasItself : wasItself || !isThere)) {
        // In between it may have been changed, or deleted, or have come back only to be changed.
        ask(place);
        isThere = true;
      }
      if (!isItself && isThere && here.length > 0) for (const other of here) became.add(other);
      else {
        for (const other of here) if (!became.has(other)) (wasReworded || (wasItself && !atFirst) ? became : others).add(other);
        isThere = isItself;
      }
      wasItself = isItself;
    }
    return isThere;
  };

  const isReworded: Traces["isReworded"] = (now, later) => {
    const has = countsIn(now);
    const tells = tellingIn(has);
    const gone = [...net].flatMap(([unit, more]) => (more > 0 && tells(unit) && countOf(has, unit) < countOf(last, unit) ? [unit] : []));
    if (gone.length === 0) return false;
    if (gone.length * [...later.texts, now].reduce((sum, text) => sum + writtenSince(text).length, 0) > MANY_PAIRS) return true;
    return gone.some((unit) => {
      const name = nameOn(1, unit);
      if (reading.isId && writtenSince(now).some((other) => isCalled(name, other))) return true;
      return isStillThere(unit, (other) => isCalled(name, other) || Boolean(reading.alike?.(unit, other)), now, later, true);
    });
  };

  const bringsTooMuch: Traces["bringsTooMuch"] = (now, result, later) => {
    const has = countsIn(now);
    const back = [...new Set(result)].filter((unit) => by(unit) < 0 && reading.says(unit) && !has.has(unit) && !isRepeated(unit, has));
    if (back.length === 0) return false;
    const fresh = writtenSince(now);
    const deleted = [...net].flatMap(([unit, more]) => (more > 0 && reading.says(unit) && !has.has(unit) ? [unit] : []));
    if (back.length * (fresh.length + deleted.length) > MANY_PAIRS) return true;
    return back.some((unit) => {
      const name = nameOn(0, unit);
      const alike: Test = (other) => Boolean(reading.alike?.(unit, other));
      if (fresh.some((other) => isCalled(name, other)) || deleted.some((other) => isCalled(name, other) || alike(other))) return true;
      return fresh.some(alike) && isStillThere(unit, alike, now, later, false);
    });
  };

  /**
   * Whether a line that tells nothing by itself still stands where the change put it, or is still
   * missing where the change took it out. Its neighbors say where; those the change wrote as well
   * say nothing, and neither do two that stood together before it.
   */
  const isLeftOver = (now: Units, has: Tally, tells: Test): boolean => {
    /** How many more of it there are than there would be without the change. */
    const over = (unit: string) => countOf(has, unit) - Math.max(0, countOf(last, unit) - by(unit));
    const quiet: Test = (unit) => reading.says(unit) && !tells(unit) && over(unit) * by(unit) > 0;
    if (!touched.some(quiet)) return false;
    const isOwn = (unit: string | undefined) => unit !== undefined && by(unit) > 0;
    const stands = (units: Units, unit: string, previous: string | undefined, next: string | undefined) =>
      units.some((each, at) => each === unit && (isOwn(previous) || units[at - 1] === previous) && (isOwn(next) || units[at + 1] === next));
    const together = (units: Units, unit: string | undefined, next: string | undefined) => (unit === undefined ? units[0] === next : units.some((each, at) => each === unit && units[at + 1] === next));
    return change.some(({ before, after }, index) =>
      edits[index]!.some((edit) => {
        for (let place = edit.start; place < edit.end; place++) {
          const [unit, previous, next] = [after[place]!, after[place - 1], after[place + 1]];
          if (isOwn(unit) && quiet(unit) && !(isOwn(previous) && isOwn(next)) && stands(now, unit, previous, next) && !stands(before, unit, previous, next)) return true;
        }
        for (let place = edit.from; place < edit.to; place++) {
          const [unit, previous, next] = [before[place]!, before[place - 1], before[place + 1]];
          if (by(unit) < 0 && quiet(unit) && previous !== unit && next !== unit && together(now, previous, next) && !together(before, previous, next)) return true;
        }
        return false;
      }),
    );
  };

  /**
   * What tells nothing by itself, like a rule or a bracket: whether one of the change's is still
   * there, since nobody took one like it out, or still missing, since nobody put one back.
   */
  const isHalfOut = (now: Units, tells: Test, { texts, isNext, ask }: Later<Units>): boolean | "not known" => {
    const quiet = [...net].filter(([unit]) => !tells(unit));
    if (quiet.length === 0) return false;
    const steps = [change[0]!.after, ...texts, now];
    // A text that was there before has everything as it was then.
    const same = steps.map((step) => steps.findIndex((other) => sameUnits(other, step)));
    const isLeft = quiet.some(([unit, more]) => {
      const undone = (was: Tally, is: Tally) => Math.max(0, (countOf(was, unit) - countOf(is, unit)) * Math.sign(more));
      // By others: between two turns of the change, and after the last.
      const since = [counts.slice(1).reduce((sum, { after }, index) => sum + undone(after, counts[index]!.before), 0)];
      for (let at = 1; at < steps.length; at++) since.push(same[at]! < at ? since[same[at]!]! : since[at - 1]! + undone(countsIn(steps[at - 1]!), countsIn(steps[at]!)));
      return since[since.length - 1]! < (more > 0 ? Math.min(more, countOf(last, unit)) : -more);
    });
    if (!isLeft || !isNext.includes(false)) return isLeft;
    isNext.forEach((is, place) => is || ask(place));
    return "not known";
  };

  /**
   * Of the lines right after a change that say the same as `unit`: how many are surely still there
   * that were there before it, and how many that it wrote. Only between two others that are still
   * there, and that nothing else looks like, can they stand for each other.
   */
  const stillThere = (index: number, unit: string, isThere: ReadonlySet<number>): { old: number; own: number } => {
    const sure = { old: 0, own: 0 };
    let near = { old: 0, own: 0, there: 0 };
    const close = () => {
      sure.old += Math.min(near.old, near.there);
      sure.own += Math.max(0, near.there - near.old);
      near = { old: 0, own: 0, there: 0 };
    };
    for (const [place, each] of change[index]!.after.entries()) {
      if (each === unit) {
        near[ownPlaces[index]!.has(place) ? "own" : "old"] += 1;
        near.there += Number(isThere.has(place));
      } else if (isThere.has(place) && countOf(counts[index]!.after, each) === 1) close();
    }
    close();
    return sure;
  };
  const placesThere = (index: number, now: Units) => new Set(matchUnits(change[index]!.after, now).map(([place]) => place));

  /**
   * Whether an undo takes out a line that was there before the change: of two that say the same,
   * someone else took out one, and nothing says which.
   */
  const takesTheOther = (now: Units, has: Tally, left: Tally): boolean =>
    change.some(({ after }, index) => {
      const short = new Set([...ownPlaces[index]!].map((place) => after[place]!).filter((unit) => countOf(left, unit) < Math.min(countOf(counts[index]!.before, unit), countOf(has, unit))));
      if (short.size === 0) return false;
      const isThere = placesThere(index, now);
      return [...short].some((unit) => countOf(left, unit) < stillThere(index, unit, isThere).old);
    });

  /** Whether one of two that say the same is still there, and it is the one the change wrote. */
  const isTheOneLeft = (now: Units, has: Tally): boolean =>
    change.some(({ after }, index) => {
      const twins = new Set([...ownPlaces[index]!].map((place) => after[place]!).filter((unit) => reading.says(unit) && by(unit) > 0 && has.has(unit)));
      if (twins.size === 0) return false;
      const isThere = placesThere(index, now);
      return [...twins].some((unit) => stillThere(index, unit, isThere).own > 0);
    });

  const isOut: Traces["isOut"] = (now, later, looseNow) => {
    const has = countsIn(now);
    const tells = tellingIn(has);
    const answers = [countsAreOut(net, last, has, tells), inOldOrder(now, has, tells), loose && countsAreOut(loose.net, loose.last, countsIn(looseNow ?? []), () => true)];
    if (answers.includes(false)) return "no";
    if (!answers.includes(true)) return "no sign";
    const half = isHalfOut(now, tells, later);
    if (half === "not known") return half;
    return half || isReworded(now, later) || (!loose && (!isBackInPlace(now, has, tells) || isLeftOver(now, has, tells) || isTheOneLeft(now, has))) ? "in doubt" : "yes";
  };

  /** Whether what two texts share stands in one order in both, except for what the change moved. */
  const orderIsKept = (now: Units, has: Tally, result: Units, left: Tally): boolean => {
    const [is, was] = [placesOf(result, left), placesOf(now, has)];
    const shared = [...is.keys()].filter((unit) => was.has(unit) && reading.says(unit));
    const there = shared.map((unit) => was.get(unit)!);
    if (inTurn(there)) return true;

    const turns = change.map(({ before, after }, index) => {
      const [had, wrote] = [placesOf(before, counts[index]!.before), placesOf(after, counts[index]!.after)];
      return { had, wrote, both: [...had.keys()].filter((unit) => wrote.has(unit) && reading.says(unit)) };
    });
    if (shared.length > MANY || turns.some(({ both }) => both.length > MANY)) return false;
    const allowed = turns.map(({ had, wrote, both }) => {
      const turned = (unit: string, other: string) => had.get(unit)! < had.get(other)! !== wrote.get(unit)! < wrote.get(other)!;
      const isKnown = new Set(both);
      const moved = new Set(both.filter((unit) => both.some((other) => turned(unit, other))));
      // Next to something others wrote, only what the change moved may change its side.
      return (unit: string, other: string) => (isKnown.has(unit) && isKnown.has(other) ? turned(unit, other) : moved.has(unit) || moved.has(other));
    });
    for (let i = 0; i < shared.length; i++) {
      for (let j = i + 1; j < shared.length; j++) {
        if (there[i]! > there[j]! && !allowed.some((isAllowed) => isAllowed(shared[i]!, shared[j]!))) return false;
      }
    }
    return true;
  };

  /** Whether a line of a longer block comes back although someone wrote it down again since. */
  const linesAreThereTwice = (now: Units, result: Units): boolean => {
    const linesOf = (units: Units) => tally(units.flatMap((unit) => unit.split("\n")));
    const back = change.flatMap(({ before }) => before.filter((unit) => by(unit) < 0 && unit.includes("\n")));
    if (back.length === 0) return false;
    const [has, left, ...had] = [now, result, ...change.map(({ before }) => before)].map(linesOf);
    return back.some((unit) => unit.split("\n").some((line) => wordsOf(line).length > 2 && countOf(left!, line) > Math.max(countOf(has!, line), ...had.map((lines) => countOf(lines, line)))));
  };

  /**
   * The same count line by line, also inside a longer block, and without the spaces in front: a line
   * the change only moved, further in or into another block, doesn't come back when someone deleted
   * it there.
   */
  const linesAreKept = (now: Units, result: Units): boolean => {
    const plain = (units: Units) => tally(units.flatMap((unit) => unit.split("\n").map((line) => line.trimStart()).filter(reading.says)));
    const own = netOf(change.map(({ before, after }) => ({ before: plain(before), after: plain(after) })));
    const [has, left] = [plain(now), plain(result)];
    return [...left].every(([line, is]) => own.has(line) || is === countOf(has, line));
  };

  const leavesTheRest: Traces["leavesTheRest"] = (now, result, later) => {
    const [has, left] = [countsIn(now), countsIn(result)];
    for (const unit of new Set([...known, ...now, ...result])) {
      const [is, then] = [countOf(left, unit), countOf(has, unit)];
      const more = by(unit);
      if (more === 0 && is !== then) return false;
      if (more > 0 && (is > then || is < then - more)) return false;
      const most = reading.says(unit) && !isRepeated(unit, has) ? Math.max(then, ...counts.map(({ before }) => countOf(before, unit))) : then - more;
      if (more < 0 && (is < then || is > most)) return false;
    }
    return !takesTheOther(now, has, left) && orderIsKept(now, has, result, left) && !linesAreThereTwice(now, result) && linesAreKept(now, result) && !bringsTooMuch(now, result, later);
  };

  return { isOut, isReworded, leavesTheRest, bringsTooMuch };
}
