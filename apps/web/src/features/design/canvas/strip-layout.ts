/*
 * Sizes and places in the strip of small artboards. The small ones never move while the canvas does:
 * only the gray ground under those in view does. Plain math, so it is tested on its own.
 */

/** How high a small artboard is, and how wide at most and at least. */
export const SMALL_HEIGHT = 86;
const WIDEST = 152;
const NARROWEST = 34;
/** Between two of them, and the ground's room around them. */
export const SMALL_GAP = 12;
export const GROUND = 6;

export interface SmallSize {
  /** Its artboard is drawn at this scale. */
  scale: number;
  width: number;
  /** A long page shows its top, so this can be less than all of it. */
  height: number;
}

export function smallSize({ width, height }: { width: number; height: number }): SmallSize {
  const across = Math.max(1, width);
  const down = Math.max(1, height);
  const scale = Math.max(Math.min(SMALL_HEIGHT / down, WIDEST / across), NARROWEST / across);
  return { scale, width: Math.round(across * scale), height: Math.min(SMALL_HEIGHT, Math.max(1, Math.round(down * scale))) };
}

/** Where the ground lies: one under each row of neighbors in view. */
export function grounds(widths: readonly number[], inView: readonly boolean[]): { left: number; width: number }[] {
  const found: { left: number; width: number }[] = [];
  let left = 0;
  widths.forEach((width, index) => {
    if (inView[index]) {
      const last = found.at(-1);
      if (last && inView[index - 1]) last.width = left + width + 2 * GROUND - last.left;
      else found.push({ left, width: width + 2 * GROUND });
    }
    left += width + SMALL_GAP;
  });
  return found;
}
