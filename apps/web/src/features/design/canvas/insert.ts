import type { DesignOp } from "@otterflo/design";
import type { Point, Rect } from "./geometry";

/*
 * The layers the toolbar's tools make (W105): F a frame, R a rectangle, T a text, ⇧⌘K an image.
 * Each is placed where it was drawn, with `position: absolute` in the layer it was drawn on, and
 * styled with the kit's role variables so it starts on brand.
 */

const px = (value: number) => `${Math.round(value)}px`;

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** The smallest a drawn frame or rectangle gets; a click without dragging makes one this size. */
export const DEFAULT_SHAPE = 100;

export function placed(rect: Rect): string {
  return `position: absolute; left: ${px(rect.x)}; top: ${px(rect.y)}; width: ${px(Math.max(1, rect.width))}; height: ${px(Math.max(1, rect.height))};`;
}

export function frameHtml(kind: "frame" | "rectangle", rect: Rect): string {
  if (kind === "frame") return `<div data-name="Frame" style="${placed(rect)} background: #FFFFFF;"></div>`;
  return `<div data-name="Rectangle" style="${placed(rect)} background: #D9D9D9;"></div>`;
}

export function textHtml(at: Point, text = "Text"): string {
  return `<p data-name="Text" style="position: absolute; left: ${px(at.x)}; top: ${px(at.y)}; margin: 0; font-family: var(--brand-font-body, system-ui, sans-serif); font-size: 32px; line-height: 40px; color: var(--brand-text, #000000);">${text}</p>`;
}

export function imageHtml(src: string, at: Point, size: { width: number; height: number }, name: string): string {
  return `<img data-name="${escapeAttr(name)}" src="${escapeAttr(src)}" alt="" style="position: absolute; left: ${px(at.x)}; top: ${px(at.y)}; width: ${px(size.width)}; height: ${px(size.height)}; object-fit: cover;">`;
}

/**
 * The operations that put new HTML into `parent`: the insert, and `position: relative` on a
 * parent (other than the artboard) that doesn't position its children yet, so `left` and `top`
 * count from its corner.
 */
export function insertOps(parent: string, html: string, options: { root: boolean; parentPositioned: boolean }): DesignOp[] {
  const ops: DesignOp[] = [];
  if (!options.root && !options.parentPositioned) ops.push({ op: "styles", oid: parent, styles: { position: "relative" } });
  ops.push({ op: "insert", parent, html });
  return ops;
}

/** A dragged rectangle, or the default size around the click when it barely moved. */
export function drawnRect(rect: Rect): Rect {
  if (rect.width >= 3 || rect.height >= 3) return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) };
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: DEFAULT_SHAPE, height: DEFAULT_SHAPE };
}

/** An image's size on an artboard: its own, no wider than half the artboard. */
export function fittedImage(natural: { width: number; height: number }, artboardWidth: number): { width: number; height: number } {
  const width = Math.max(1, natural.width || 400);
  const height = Math.max(1, natural.height || 300);
  const max = Math.max(40, artboardWidth / 2);
  if (width <= max) return { width: Math.round(width), height: Math.round(height) };
  return { width: Math.round(max), height: Math.round((height * max) / width) };
}
