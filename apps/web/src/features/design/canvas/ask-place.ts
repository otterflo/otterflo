import type { Rect } from "./geometry";

/*
 * Where the box to ask in stands at what is picked: under it, over it when there is no room under it,
 * and at the canvas's bottom when the thing fills the canvas. All in the viewport's pixels.
 */

/** One line of words. The side is chosen by it, so a longer question never makes the box change sides. */
const LINE = 50;
export const ASK_WIDTH = 340;
/** From the canvas's edges, and from the strip. */
const EDGE = 12;
/** Under a thing: its ring, then the box's point. */
const UNDER = 24;
const OVER = 16;
/** An artboard's name stands over it. */
const OVER_NAME = 36;
/** The point keeps this far from the box's round corners. */
const POINT_EDGE = 32;

export interface AskPlace {
  side: "under" | "over" | "bottom";
  left: number;
  width: number;
  /** How far down and up it may reach. It hangs from the end next to the thing, and grows away from it. */
  top: number;
  bottom: number;
  /** Where its point is, from its left edge. Null without one: it only points up. */
  point: number | null;
  /** The thing is on the canvas's screen. */
  inView: boolean;
}

/** The part of the canvas that nothing lies over. */
export interface AskRoom {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Null when the canvas has no room for it at all. */
export function askPlace({ thing, artboard, isArtboard, room }: { thing: Rect; artboard: Rect; /** The artboard itself is picked. */ isArtboard: boolean; room: AskRoom }): AskPlace | null {
  const top = room.top + EDGE;
  const bottom = room.bottom - EDGE;
  const width = Math.min(ASK_WIDTH, room.right - room.left - 2 * EDGE);
  if (width < 200 || bottom - top < LINE) return null;

  const from = Math.max(thing.x, room.left);
  const to = Math.min(thing.x + thing.width, room.right);
  const end = thing.y + thing.height;
  const inView = from < to && thing.y < room.bottom && end > room.top;

  // In the middle of the artboard, but never so far that the point leaves the box.
  const middle = (from + to) / 2;
  const centered = artboard.x + artboard.width / 2 - width / 2;
  const reaches = between(centered, middle - width + POINT_EDGE, middle - POINT_EDGE);
  const left = between(inView ? reaches : (room.left + room.right - width) / 2, room.left + EDGE, room.right - EDGE - width);

  const under = end + UNDER;
  if (inView && under >= top && under + LINE <= bottom) {
    return { side: "under", left, width, top: under, bottom, point: between(middle - left, POINT_EDGE / 2, width - POINT_EDGE / 2), inView };
  }
  const over = thing.y - (isArtboard ? OVER_NAME : OVER);
  if (inView && over <= bottom && over - LINE >= top) return { side: "over", left, width, top, bottom: over, point: null, inView };
  return { side: "bottom", left, width, top, bottom, point: null, inView };
}
