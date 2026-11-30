import type { DesignOp } from "@otterflo/design";
import type { Point, Rect } from "./geometry";

/*
 * Operations from what the hands do on the canvas (W105): dragging, resizing and nudging. They
 * are `styles` operations (and `attrs` x and y for an artboard), so they apply again on a newer
 * version of the file (contracts/design.md, "Editing"). Everything is in artboard pixels: the
 * canvas divides the pointer's movement by the zoom first.
 */

/** The layer being dragged, as the canvas measured it when the drag began. */
export interface DragSubject {
  oid: string;
  /** The artboard's root: it moves on the canvas (`data-x`, `data-y`) instead of inside a parent. */
  artboard: boolean;
  /** `position: absolute`: it moves by `left` and `top` (or `right` and `bottom` when it is pinned by those). */
  absolute: boolean;
  /** Its box: on the canvas for an artboard, else in its artboard's pixels. */
  box: Rect;
  /** Its inline styles, to read `left`, `top`, `right` and `bottom`. */
  styles: Readonly<Record<string, string>>;
  /** For an absolute layer: its offset from its containing block, measured, for sides it has no value for. */
  offset?: { left: number; top: number; right: number; bottom: number };
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const px = (value: number) => `${Math.round(value)}px`;

/** A length in px from a style value, or null when it isn't one ("auto", "50%"). */
export function pxOf(value: string | undefined | null): number | null {
  if (!value) return null;
  const match = /^\s*(-?\d+(?:\.\d+)?)(px)?\s*$/.exec(value);
  return match ? Number(match[1]) : null;
}

/** The styles that put an absolute layer `dx`, `dy` from where it started, keeping the sides it is pinned by. */
function offsetStyles(subject: DragSubject, dx: number, dy: number): Record<string, string> {
  const styles = subject.styles;
  const offset = subject.offset ?? { left: subject.box.x, top: subject.box.y, right: 0, bottom: 0 };
  const out: Record<string, string> = {};
  if (dx !== 0) {
    const pinnedRight = styles.left === undefined && styles.right !== undefined;
    if (pinnedRight) out.right = px((pxOf(styles.right) ?? offset.right) - dx);
    else out.left = px((pxOf(styles.left) ?? offset.left) + dx);
  }
  if (dy !== 0) {
    const pinnedBottom = styles.top === undefined && styles.bottom !== undefined;
    if (pinnedBottom) out.bottom = px((pxOf(styles.bottom) ?? offset.bottom) - dy);
    else out.top = px((pxOf(styles.top) ?? offset.top) + dy);
  }
  return out;
}

/**
 * The offsets that keep an absolute layer's box where it was resized to: the left edge moves
 * `left` (or the right edge moves `right`, when it is pinned by `right`), and the same down.
 */
function resizedOffsets(subject: DragSubject, box: Rect): Record<string, string> {
  const styles = subject.styles;
  const old = subject.box;
  const offset = subject.offset ?? { left: old.x, top: old.y, right: 0, bottom: 0 };
  const out: Record<string, string> = {};
  const leftMoved = Math.round(box.x - old.x);
  const rightMoved = Math.round(box.x + box.width - (old.x + old.width));
  const topMoved = Math.round(box.y - old.y);
  const bottomMoved = Math.round(box.y + box.height - (old.y + old.height));
  if (styles.left === undefined && styles.right !== undefined) {
    if (rightMoved !== 0) out.right = px((pxOf(styles.right) ?? offset.right) - rightMoved);
  } else if (leftMoved !== 0) out.left = px((pxOf(styles.left) ?? offset.left) + leftMoved);
  if (styles.top === undefined && styles.bottom !== undefined) {
    if (bottomMoved !== 0) out.bottom = px((pxOf(styles.bottom) ?? offset.bottom) - bottomMoved);
  } else if (topMoved !== 0) out.top = px((pxOf(styles.top) ?? offset.top) + topMoved);
  return out;
}

/**
 * Moving by `delta`: an artboard changes `data-x` and `data-y`, an absolute layer its offsets.
 * A layer in the flow doesn't move this way (it is reordered instead): no operations.
 */
export function moveOps(subject: DragSubject, delta: Point): DesignOp[] {
  const dx = Math.round(delta.x);
  const dy = Math.round(delta.y);
  if (dx === 0 && dy === 0) return [];
  if (subject.artboard) {
    return [{ op: "attrs", oid: subject.oid, attrs: { x: Math.round(subject.box.x + dx), y: Math.round(subject.box.y + dy) } }];
  }
  if (!subject.absolute) return [];
  return [{ op: "styles", oid: subject.oid, styles: offsetStyles(subject, dx, dy) }];
}

/** The box after dragging `handle` by `delta`. Shift keeps the proportions. Never smaller than 1 px. */
export function resizedBox(box: Rect, handle: Handle, delta: Point, keepRatio = false): Rect {
  let { x, y, width, height } = box;
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  if (east) width = box.width + delta.x;
  if (west) width = box.width - delta.x;
  if (south) height = box.height + delta.y;
  if (north) height = box.height - delta.y;
  if (keepRatio && box.width > 0 && box.height > 0) {
    const ratio = box.width / box.height;
    const horizontal = east || west;
    const vertical = north || south;
    if (horizontal && (!vertical || Math.abs(width / box.width) >= Math.abs(height / box.height))) height = width / ratio;
    else width = height * ratio;
  }
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  if (west) x = box.x + box.width - width;
  if (north) y = box.y + box.height - height;
  // An edge handle with Shift grows the other side evenly around the middle.
  if (keepRatio && (handle === "n" || handle === "s")) x = box.x + (box.width - width) / 2;
  if (keepRatio && (handle === "e" || handle === "w")) y = box.y + (box.height - height) / 2;
  return { x: Math.round(x), y: Math.round(y), width, height };
}

/**
 * Resizing by dragging a handle: `width` and `height` for the sides that changed (the other one
 * keeps hugging), plus the offset for an absolute layer or the place for an artboard when the
 * left or top edge moved.
 */
export function resizeOps(subject: DragSubject, handle: Handle, delta: Point, keepRatio = false): { box: Rect; ops: DesignOp[] } {
  const box = resizedBox(subject.box, handle, delta, keepRatio);
  const styles: Record<string, string> = {};
  if (box.width !== Math.round(subject.box.width)) styles.width = px(box.width);
  if (box.height !== Math.round(subject.box.height)) styles.height = px(box.height);
  const dx = box.x - Math.round(subject.box.x);
  const dy = box.y - Math.round(subject.box.y);
  const ops: DesignOp[] = [];
  if (subject.artboard) {
    if (Object.keys(styles).length > 0) ops.push({ op: "styles", oid: subject.oid, styles });
    if (dx !== 0 || dy !== 0) ops.push({ op: "attrs", oid: subject.oid, attrs: { x: box.x, y: box.y } });
    return { box, ops };
  }
  if (subject.absolute) Object.assign(styles, resizedOffsets(subject, box));
  if (Object.keys(styles).length > 0) ops.push({ op: "styles", oid: subject.oid, styles });
  return { box, ops };
}

/** A sibling in the flow, for reordering: its oid and its box in artboard pixels. */
export interface FlowSibling {
  oid: string;
  box: Rect;
}

/**
 * Where a layer dragged in the flow lands among its siblings: the index among them once it is
 * taken out (as the `move` operation counts), from the pointer's place along the parent's axis.
 */
export function reorderIndex(siblings: readonly FlowSibling[], self: string, pointer: Point, axis: "x" | "y"): number {
  const others = siblings.filter((sibling) => sibling.oid !== self);
  let index = 0;
  for (const sibling of others) {
    const middle = axis === "x" ? sibling.box.x + sibling.box.width / 2 : sibling.box.y + sibling.box.height / 2;
    if ((axis === "x" ? pointer.x : pointer.y) > middle) index += 1;
  }
  return index;
}

/**
 * The `move` that reorders a flow layer to `index` (among its parent's elements once it is taken
 * out), or nothing when it would stay where it is. `siblings` are all the parent's elements, it included.
 */
export function reorderOps(siblings: readonly string[], self: string, parent: string, index: number): DesignOp[] {
  const current = siblings.indexOf(self);
  if (current < 0 || current === index) return [];
  return [{ op: "move", oids: [self], parent, index }];
}

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export function arrowDelta(key: ArrowKey, big: boolean): Point {
  const step = big ? 10 : 1;
  switch (key) {
    case "ArrowUp":
      return { x: 0, y: -step };
    case "ArrowDown":
      return { x: 0, y: step };
    case "ArrowLeft":
      return { x: -step, y: 0 };
    case "ArrowRight":
      return { x: step, y: 0 };
  }
}

/**
 * An arrow key on a layer in the flow moves it one place earlier (up, left) or later (down,
 * right) among its siblings, as auto layout does in Paper.
 */
export function nudgeFlowOps(siblings: readonly string[], self: string, parent: string, key: ArrowKey): DesignOp[] {
  const current = siblings.indexOf(self);
  if (current < 0) return [];
  const later = key === "ArrowDown" || key === "ArrowRight";
  const index = later ? current + 1 : current - 1;
  if (index < 0 || index > siblings.length - 1) return [];
  return [{ op: "move", oids: [self], parent, index }];
}
