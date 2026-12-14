/*
 * A run of related tasks written as one row: `[GEN-2](…) – [GEN-5](…)` (an en dash or a hyphen
 * between two task links of the same team). Plain functions, so the tests need no DOM.
 */

/** The most tasks one range row stands for: a longer run is two links, as written. */
export const MAX_RANGE = 12;

export interface TaskRange {
  /** The team's prefix, upper case: `GEN`. */
  prefix: string;
  from: number;
  to: number;
  /** Every key from the first to the last: `GEN-2`, `GEN-3`, `GEN-4`, `GEN-5`. */
  keys: string[];
}

const KEY = /^([A-Za-z]{2,5})-([0-9]{1,9})$/;

/** The text between the two links of a range: a dash alone (en dash or hyphen), spaces around it. */
export const RANGE_DASH = /^\s*[–-]\s*$/;

/**
 * The range from `start` to `end`, two task keys: the same prefix, the second after the first,
 * at most `max` tasks. Null for anything else, which then reads as two links.
 */
export function parseTaskRange(start: string, end: string, max = MAX_RANGE): TaskRange | null {
  const first = KEY.exec(start.trim());
  const last = KEY.exec(end.trim());
  if (!first || !last) return null;
  const prefix = first[1]!.toUpperCase();
  if (last[1]!.toUpperCase() !== prefix) return null;
  const from = Number(first[2]);
  const to = Number(last[2]);
  if (!(to > from) || to - from + 1 > max) return null;
  return { prefix, from, to, keys: Array.from({ length: to - from + 1 }, (_, index) => `${prefix}-${from + index}`) };
}

/** `GEN-2 – GEN-5`: how a range's keys read in its row. */
export const rangeLabel = (range: Pick<TaskRange, "prefix" | "from" | "to">) => `${range.prefix}-${range.from} – ${range.prefix}-${range.to}`;

/**
 * What a range's row is called: the words its tasks' titles start with, when they share at least
 * a few (`Swarm test (retry): check the product overview` for `… — Marketing`, `… — Sales`), cut at
 * a word and without the punctuation that joined it to the rest. Null when they share too little.
 */
export function sharedTitle(titles: readonly string[], min = 8): string | null {
  if (titles.length < 2) return null;
  let common = titles[0]!;
  for (const title of titles.slice(1)) {
    let at = 0;
    while (at < common.length && at < title.length && common[at] === title[at]) at += 1;
    common = common.slice(0, at);
  }
  // Cut back to the last whole word when the shared part ends inside one.
  const midWord = /\w$/.test(common) && titles.some((title) => /\w/.test(title.charAt(common.length)));
  if (midWord) common = common.replace(/\S*$/, "");
  const shared = common.replace(/[\s:–—·,|/-]+$/, "").trim();
  return shared.length >= min ? shared : null;
}

/** A task's title in its range's sub-row: what follows the shared words (`Marketing`), else the whole title. */
export function titleInRange(title: string, shared: string | null): string {
  if (!shared || !title.startsWith(shared)) return title;
  const rest = title.slice(shared.length).replace(/^[\s:–—·,|/-]+/, "").trim();
  return rest || title;
}
