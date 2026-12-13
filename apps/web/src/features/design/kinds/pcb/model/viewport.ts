import type { Box, Point } from "@otterflo/pcb";

/*
 * Where the board view looks. Board coordinates are millimeters with +y up; the screen's are
 * pixels with +y down. A board point (x, y) is drawn at (x × scale + view.x, −y × scale + view.y).
 * 100% is 10 pixels to the millimeter. Plain math, tested on its own.
 */

export interface BoardViewport {
  x: number;
  y: number;
  /** Pixels per millimeter. */
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Pixels per millimeter at 100%. */
export const PX_PER_MM = 10;
export const MIN_SCALE = 0.5;
export const MAX_SCALE = 400;
/** The zoom menu's presets, as zoom factors. */
export const ZOOM_PRESETS = [0.5, 1, 2];

export const clampScale = (scale: number) => (Number.isFinite(scale) ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) : PX_PER_MM);

export function toScreen(view: BoardViewport, [x, y]: Point): Point {
  return [x * view.scale + view.x, -y * view.scale + view.y];
}

export function toBoard(view: BoardViewport, [sx, sy]: Point): Point {
  return [(sx - view.x) / view.scale, (view.y - sy) / view.scale];
}

/** Frames `box` in a viewport of `size`, leaving `pad` pixels around it (more at the top for the tools, under it for the scale bar). */
export function fitView(box: Box, size: Size, pad: { top: number; right: number; bottom: number; left: number } = { top: 76, right: 104, bottom: 72, left: 56 }): BoardViewport {
  const w = Math.max(box.maxX - box.minX, 1);
  const h = Math.max(box.maxY - box.minY, 1);
  const availW = Math.max(size.width - pad.left - pad.right, 40);
  const availH = Math.max(size.height - pad.top - pad.bottom, 40);
  const scale = clampScale(Math.min(availW / w, availH / h));
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const sx = pad.left + availW / 2;
  const sy = pad.top + availH / 2;
  return { scale, x: sx - cx * scale, y: sy + cy * scale };
}

/** Zooms to `scale`, keeping the board point under `anchor` (screen pixels) still. */
export function zoomAt(view: BoardViewport, scale: number, anchor: Point): BoardViewport {
  const next = clampScale(scale);
  const [bx, by] = toBoard(view, anchor);
  return { scale: next, x: anchor[0] - bx * next, y: anchor[1] + by * next };
}

/** A wheel event: pinch or ⌘/Ctrl zooms at the pointer, otherwise it pans (two-finger scroll). */
export function wheelView(view: BoardViewport, event: { deltaX: number; deltaY: number; ctrlKey: boolean; metaKey: boolean; deltaMode: number }, anchor: Point): BoardViewport {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  const dx = event.deltaX * unit;
  const dy = event.deltaY * unit;
  if (event.ctrlKey || event.metaKey) return zoomAt(view, view.scale * Math.exp(-dy * 0.01), anchor);
  return { ...view, x: view.x - dx, y: view.y - dy };
}

export const zoomPercent = (view: BoardViewport) => Math.round((view.scale / PX_PER_MM) * 100);

/** The dot grid's spacing in millimeters at this scale: dots at least 12 pixels apart. */
export function gridStep(scale: number): number {
  for (const step of [0.5, 1, 2.5, 5, 10, 25, 50, 100]) if (step * scale >= 12) return step;
  return 100;
}

/** Snaps a millimeter value to `grid` (none when null). */
export function snap(value: number, grid: number | null): number {
  if (!grid) return value;
  return Math.round(Math.round(value / grid) * grid * 1000) / 1000;
}
