/*
 * The canvas's coordinates (W105). Artboards sit on an endless canvas in canvas pixels; the view
 * shows it at `zoom`, shifted by `x` and `y`: a canvas point p is drawn at p × zoom + (x, y) in
 * the viewport's pixels. Everything here is plain math, so it is tested on its own.
 */

/** Where the view is: the canvas origin's place in the viewport, and the zoom (1 is 100%). */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;

/** ⌘+ and ⌘− step through these, as Paper and Figma do. */
export const ZOOM_STEPS = [0.02, 0.05, 0.1, 0.125, 0.2, 0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

/** The zoom menu's presets. */
export const ZOOM_PRESETS = [0.1, 0.25, 0.5, 1, 2];

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** A canvas point in the viewport. */
export function toScreen(view: Viewport, point: Point): Point {
  return { x: point.x * view.zoom + view.x, y: point.y * view.zoom + view.y };
}

/** A viewport point on the canvas. */
export function toCanvas(view: Viewport, point: Point): Point {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

export function rectToScreen(view: Viewport, rect: Rect): Rect {
  return { x: rect.x * view.zoom + view.x, y: rect.y * view.zoom + view.y, width: rect.width * view.zoom, height: rect.height * view.zoom };
}

/** Zooms to `zoom`, keeping the canvas point under `anchor` (a viewport point) where it is. */
export function zoomAt(view: Viewport, zoom: number, anchor: Point): Viewport {
  const next = clampZoom(zoom);
  const canvas = toCanvas(view, anchor);
  return { zoom: next, x: anchor.x - canvas.x * next, y: anchor.y - canvas.y * next };
}

/** The view a part of the way (0 to 1) from one to another: what is in the middle of the canvas moves straight there. */
export function viewBetween(from: Viewport, to: Viewport, part: number, size: { width: number; height: number }): Viewport {
  const middle = { x: size.width / 2, y: size.height / 2 };
  const start = toCanvas(from, middle);
  const end = toCanvas(to, middle);
  const zoom = from.zoom * (to.zoom / from.zoom) ** part;
  return {
    zoom,
    x: middle.x - (start.x + (end.x - start.x) * part) * zoom,
    y: middle.y - (start.y + (end.y - start.y) * part) * zoom,
  };
}

/** The next step up from `zoom` (⌘+). */
export function nextZoomStep(zoom: number): number {
  return ZOOM_STEPS.find((step) => step > zoom + 1e-6) ?? MAX_ZOOM;
}

/** The next step down from `zoom` (⌘−). */
export function previousZoomStep(zoom: number): number {
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 1e-6) ?? MIN_ZOOM;
}

/** "20%", "33%", "800%". */
export function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** The smallest rectangle around all of them; null for none. */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The view that shows `rects` whole, centered in a viewport of `size` with `padding` around them
 * (⇧1, and opening a design). It never zooms past `maxZoom`, so one small artboard isn't blown up.
 * The top padding leaves room for the artboards' labels.
 */
export function fitView(
  rects: readonly Rect[],
  size: { width: number; height: number },
  options: { padding?: number; maxZoom?: number } = {},
): Viewport {
  const padding = options.padding ?? 56;
  const bounds = boundsOf(rects);
  if (!bounds || size.width <= 0 || size.height <= 0) return { x: padding, y: padding, zoom: 1 };
  const room = { width: Math.max(1, size.width - padding * 2), height: Math.max(1, size.height - padding * 2) };
  const zoom = clampZoom(
    Math.min(options.maxZoom ?? 1, room.width / Math.max(1, bounds.width), room.height / Math.max(1, bounds.height)),
  );
  return {
    zoom,
    x: (size.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (size.height - bounds.height * zoom) / 2 - bounds.y * zoom,
  };
}

/**
 * A view worked out for the part of the canvas nothing lies over, which begins `left` from its edge: `next`
 * gets the view as if that part were the whole canvas. The same view back means nothing has to move.
 */
export function viewIn<Space extends { left: number }>(space: Space, view: Viewport, next: (view: Viewport, space: Space) => Viewport): Viewport {
  if (space.left === 0) return next(view, space);
  const from = { ...view, x: view.x - space.left };
  const to = next(from, space);
  return to === from ? view : { ...to, x: to.x + space.left };
}

/** A wheel or trackpad event, as the canvas reads it. */
export interface WheelInput {
  deltaX: number;
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  /** A trackpad pinch arrives as a wheel event with ctrlKey. */
  ctrlKey: boolean;
  metaKey: boolean;
}

const LINE = 16;

/**
 * A wheel event's effect: a pinch (or ⌘/Ctrl with the wheel) zooms around the pointer, anything
 * else pans, as in Paper.
 */
export function wheelView(view: Viewport, input: WheelInput, anchor: Point, page: { width: number; height: number }): Viewport {
  const scale = input.deltaMode === 1 ? LINE : input.deltaMode === 2 ? page.height : 1;
  const dx = input.deltaX * scale;
  const dy = input.deltaY * scale;
  if (input.ctrlKey || input.metaKey) {
    // Pinches send small deltas; mouse wheels with a modifier send big ones. Both feel even.
    const factor = Math.exp(-Math.max(-50, Math.min(50, dy)) * 0.01);
    return zoomAt(view, view.zoom * factor, anchor);
  }
  return { ...view, x: view.x - dx, y: view.y - dy };
}

/** The view that brings `rect` (canvas pixels) into sight, changing nothing when it is already in view. */
export function revealRect(view: Viewport, rect: Rect, size: { width: number; height: number }, padding = 48): Viewport {
  const screen = rectToScreen(view, rect);
  const inside =
    screen.x >= 0 && screen.y >= 0 && screen.x + screen.width <= size.width && screen.y + screen.height <= size.height;
  if (inside) return view;
  const fits = screen.width <= size.width - padding * 2 && screen.height <= size.height - padding * 2;
  if (!fits) return fitView([rect], size, { padding, maxZoom: view.zoom });
  return {
    ...view,
    x: size.width / 2 - (rect.x + rect.width / 2) * view.zoom,
    y: size.height / 2 - (rect.y + rect.height / 2) * view.zoom,
  };
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x <= rect.x + rect.width && point.y <= rect.y + rect.height;
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The rectangle between two points, whichever way it was dragged. */
export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** The room a new artboard gets to its left. */
const ARTBOARD_GAP = 120;

/** Where a new artboard goes: 120 px to the right of the rightmost one, at the top (contracts/design.md). */
export function nextArtboardPlace(rects: readonly Rect[], gap = ARTBOARD_GAP): Point {
  if (rects.length === 0) return { x: 0, y: 0 };
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const top = Math.min(...rects.map((rect) => rect.y));
  return { x: Math.round(right + gap), y: Math.round(top) };
}

/** Where the copy of an artboard goes: the first place to its right, in its row, where it lies over nothing. */
export function placeForCopy(rect: Rect, others: readonly Rect[], gap = ARTBOARD_GAP): Point {
  let x = rect.x + rect.width + gap;
  const row = others.filter((other) => other.y < rect.y + rect.height && rect.y < other.y + other.height).sort((a, b) => a.x - b.x);
  for (const other of row) {
    if (other.x + other.width + gap / 2 <= x) continue;
    if (other.x >= x + rect.width + gap / 2) break;
    x = other.x + other.width + gap;
  }
  return { x: Math.round(x), y: Math.round(rect.y) };
}
