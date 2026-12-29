import { boundsOf, fitView, rectToScreen, type Rect, type Viewport } from "./geometry";

/*
 * Which artboards are in view, and what a design shows when it opens. An artboard has its place in
 * canvas pixels; `room` is the part of the canvas on the screen that nothing lies over (the strip of
 * small artboards covers the rest). Plain math, so it is tested on its own.
 */

export interface PlacedFrame {
  id: string;
  rect: Rect;
}

type Room = { width: number; height: number };

/** An artboard is in view when this much of it shows, or when it fills this much of the room. */
const HALF = 0.5;

/** How much of an artboard is on the screen, and how large all of it would be there. */
function shownOf({ rect }: PlacedFrame, view: Viewport, room: Room): { shows: number; all: number } {
  const box = rectToScreen(view, rect);
  const width = Math.min(box.x + box.width, room.width) - Math.max(box.x, 0);
  const height = Math.min(box.y + box.height, room.height) - Math.max(box.y, 0);
  return { shows: width > 0 && height > 0 ? width * height : 0, all: box.width * box.height };
}

/** The artboards in view, in the design's order. */
export function framesInView(frames: readonly PlacedFrame[], view: Viewport, room: Room): string[] {
  return frames.flatMap((frame) => {
    const { shows, all } = shownOf(frame, view, room);
    return shows > 0 && (shows >= HALF * all || shows >= HALF * room.width * room.height) ? [frame.id] : [];
  });
}

/** The artboard somebody looks at: the one that has most of the screen, the first of equal ones. Null with none on it. */
export function frameLookedAt(frames: readonly PlacedFrame[], view: Viewport, room: Room): string | null {
  let looked: { id: string; shows: number } | null = null;
  for (const frame of frames) {
    const { shows } = shownOf(frame, view, room);
    // The same size on the screen can differ by a hair in the sum.
    if (shows > (looked ? looked.shows * 1.001 : 0)) looked = { id: frame.id, shows };
  }
  return looked?.id ?? null;
}

/** Smaller than this the words in an artboard can't be read: then one is shown large, not all of them small. */
const READABLE = 0.5;
/** Room above and under what is shown, with an artboard's name in it, and at its sides. */
const AROUND = 62;
const BESIDE = 16;

/** One artboard as large as it fits, never larger than `maxZoom`, with those next to it that fit beside it whole. */
function viewAround(frames: readonly PlacedFrame[], room: Room, target: PlacedFrame, maxZoom: number): Viewport {
  const { zoom } = fitView([target.rect], room, { padding: AROUND, maxZoom });
  const middle = ({ rect }: PlacedFrame) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  const from = middle(target);
  const away = (frame: PlacedFrame) => Math.hypot(middle(frame).x - from.x, middle(frame).y - from.y);
  let shown = target.rect;
  for (const next of frames.filter((frame) => frame !== target).sort((a, b) => away(a) - away(b))) {
    const both = boundsOf([shown, next.rect])!;
    if (both.width * zoom > room.width - 2 * BESIDE || both.height * zoom > room.height - 2 * AROUND) break;
    shown = both;
  }
  return {
    zoom,
    x: room.width / 2 - (shown.x + shown.width / 2) * zoom,
    y: room.height / 2 - (shown.y + shown.height / 2) * zoom,
  };
}

/**
 * What a design shows the first time it opens: all of it, never larger than it is. When that would be
 * too small to read, the artboard `first`, large.
 */
export function viewOnOpen(frames: readonly PlacedFrame[], room: Room, first: string | null): Viewport {
  const whole = fitView(frames.map((frame) => frame.rect), room, { padding: AROUND });
  const target = frames.find((frame) => frame.id === first) ?? frames[0];
  if (!target || frames.length === 1 || whole.zoom >= READABLE) return whole;
  return viewAround(frames, room, target, 1);
}

/**
 * Where a click on a small artboard goes. What shows whole already stays where it is; else the zoom stays
 * as it is, unless the artboard wouldn't fit then or couldn't be read.
 */
export function viewAt(frames: readonly PlacedFrame[], room: Room, id: string, view: Viewport): Viewport {
  const target = frames.find((frame) => frame.id === id);
  if (!target) return view;
  const large = viewAround(frames, room, target, 1);
  if (view.zoom < Math.min(READABLE, large.zoom)) return large;
  const box = rectToScreen(view, target.rect);
  const isWhole = box.x >= 0 && box.y >= 0 && box.x + box.width <= room.width && box.y + box.height <= room.height;
  return isWhole ? view : viewAround(frames, room, target, view.zoom);
}
