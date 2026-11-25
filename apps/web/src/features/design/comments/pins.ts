/*
 * Where comment pins go (W109). An anchor is px from the element's top-left corner (the
 * artboard's without an element), so a pin moves with its layer.
 */
import type { CommentAnchor } from "./threads";

/** A box in artboard px, as the canvas measures elements. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The anchor for a comment-tool click. The canvas gives `hit.x` and `hit.y` in px from the
 * top-left corner of the layer under the pointer (the artboard's when `oid` is null), which is
 * the anchor itself; `box` (the layer's size, when it is drawn) keeps the point inside it.
 */
export function anchorFromHit(hit: { artboard: string; oid: string | null; x: number; y: number }, box: Pick<Box, "width" | "height"> | null): CommentAnchor {
  const x = Math.round(box ? clamp(hit.x, 0, box.width) : Math.max(0, hit.x));
  const y = Math.round(box ? clamp(hit.y, 0, box.height) : Math.max(0, hit.y));
  return hit.oid ? { artboard: hit.artboard, oid: hit.oid, x, y } : { artboard: hit.artboard, x, y };
}

/**
 * Where a pin is drawn, in artboard px: the element's corner plus the anchor, kept inside the
 * element. An element that's gone (or not drawn) leaves the pin where it was, inside the artboard.
 */
export function pinPoint(anchor: CommentAnchor, box: Box | null, artboard?: { width: number; height: number } | null): { x: number; y: number } {
  if (anchor.oid && box) {
    return { x: box.x + clamp(anchor.x, 0, box.width), y: box.y + clamp(anchor.y, 0, box.height) };
  }
  if (artboard && artboard.width > 0 && artboard.height > 0) {
    return { x: clamp(anchor.x, 0, artboard.width), y: clamp(anchor.y, 0, artboard.height) };
  }
  return { x: Math.max(0, anchor.x), y: Math.max(0, anchor.y) };
}

/**
 * A pin's on-screen size stays the same at every zoom: the overlay is in artboard px, so the
 * pin is scaled by 1 / zoom. Very small zooms are held, so a pin never grows without bound.
 */
export function counterScale(zoom: number): number {
  return 1 / Math.max(zoom, 0.02);
}
