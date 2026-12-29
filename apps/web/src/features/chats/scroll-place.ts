/*
 * Where a chat's history stands as it scrolls. At its end it stays there while more is written.
 * Anywhere else the line someone reads keeps its place, whatever loads, opens or grows over it. The
 * browser's own scroll anchoring does that too, but not Safari's engine, which the Mac app draws with.
 * Plain functions over boxes, tested without a browser.
 */

/** Scrolling down this close to the end goes to it, and stays. */
const NEAR_END = 64;
/** At least this much of a card has to show, or it is out of sight. */
const SHOWS = 32;

/**
 * Whether the history stays at its end from here on. `by`: how far it is from where it was put last. A
 * step up lets go at once, or text that comes in would pull the reader back again and again.
 */
export function staysAtEnd(staying: boolean, by: number, view: { scrollHeight: number; scrollTop: number; clientHeight: number }): boolean {
  const left = view.scrollHeight - view.scrollTop - view.clientHeight;
  if (Math.abs(by) < 1) return staying || left < 1;
  return left < (by < 0 ? 1 : NEAR_END);
}

export interface Box {
  readonly children: ArrayLike<Box>;
  getBoundingClientRect: () => { top: number; bottom: number };
}

/**
 * What stands first in view under `top`: the message, what is first in it, and so on down to something
 * whole. That has to stay where it is when the rest of the history changes. `skip`: what doesn't scroll
 * along, or is about to go.
 */
export function firstInView<B extends Box>(root: B, top: number, skip: (box: B) => boolean): B[] {
  const path: B[] = [];
  // What holds the whole history starts at its top, so there it would pass for the first thing in view.
  let all = root;
  while (all.children.length === 1) all = all.children[0] as B;
  for (let within: B | undefined = all; within; ) {
    within = (Array.from(within.children) as B[]).find((child) => {
      const box = child.getBoundingClientRect();
      return box.bottom > top && box.bottom > box.top && !skip(child);
    });
    if (!within) break;
    path.push(within);
    if (within.getBoundingClientRect().top >= top) break;
  }
  return path;
}

/** The first of `boxes` that is over or under what shows, and which of the two. Null while all of them show. */
export function outOfSight(view: { top: number; bottom: number }, boxes: readonly { top: number; bottom: number }[]): { index: number; side: "above" | "below" } | null {
  for (const [index, box] of boxes.entries()) {
    if (box.bottom < view.top + SHOWS) return { index, side: "above" };
    if (box.top > view.bottom - SHOWS) return { index, side: "below" };
  }
  return null;
}

/** The newest message of a chat, for telling a new one from one that only loaded, changed or went. */
export interface Newest {
  id: string;
  at: string;
  mine: boolean;
}

/** Whose message just came: one's own brings its writer to the end, anyone else's says so to who reads further up. */
export function whoWrote(before: Newest | null, now: Newest | null): "own" | "other" | null {
  if (!before || !now || now.id === before.id || !(Date.parse(now.at) >= Date.parse(before.at))) return null;
  return now.mine ? "own" : "other";
}
