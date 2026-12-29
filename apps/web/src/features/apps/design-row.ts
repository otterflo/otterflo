/*
 * The newest designs side by side, each whole and in its own shape. As many as fit at the height of
 * the card stand in the row; where they'd leave wide gaps one more comes in, and all are a little lower.
 */

/** The whole height of a card's picture. */
export const FULL_HEIGHT = 196;
/** The least room between two. */
const GAP = 18;
/** With more room than this between them one more design comes in. */
const WIDEST_GAP = 40;
/** They don't get lower than this for one more. */
const LEAST_HEIGHT = 130;
/** A longer design is cut at its end, a flatter one has room around it. */
const [FLATTEST, LONGEST] = [0.5, 2];

export interface DesignRow {
  /** The designs that stand in it, by their place in the list, and how wide each is. */
  shown: Array<{ index: number; width: number }>;
  height: number;
  /** They reach from one end to the other. Without it they stand at the start. */
  full: boolean;
}

/** `ratios` is each design's height for its width, the newest first. */
export function designRow(ratios: readonly number[], width: number): DesignRow {
  // How wide each is for its height.
  const shapes = ratios.map((ratio) => 1 / Math.min(LONGEST, Math.max(FLATTEST, ratio)));
  const total = (chosen: readonly number[]) => chosen.reduce((sum, index) => sum + shapes[index]!, 0);
  const row = (chosen: readonly number[], height: number, full: boolean): DesignRow => ({ shown: chosen.map((index) => ({ index, width: Math.floor(shapes[index]! * height) })), height, full });

  // One that doesn't fit beside the others makes room for the next that does.
  const chosen: number[] = [];
  for (const index of shapes.keys()) if (total([...chosen, index]) * FULL_HEIGHT + GAP * chosen.length <= width) chosen.push(index);
  const left = [...shapes.keys()].filter((index) => !chosen.includes(index));
  if (left.length === 0) return row(chosen, FULL_HEIGHT, false);
  if (chosen.length > 1 && (width - total(chosen) * FULL_HEIGHT) / (chosen.length - 1) <= WIDEST_GAP) return row(chosen, FULL_HEIGHT, true);

  // The narrowest of them takes the least height from all.
  const narrowest = left.reduce((best, index) => (shapes[index]! < shapes[best]! ? index : best));
  const more = [...chosen, narrowest].sort((one, other) => one - other);
  const height = Math.floor((width - GAP * chosen.length) / total(more));
  return height >= LEAST_HEIGHT || chosen.length === 0 ? row(more, height, true) : row(chosen, FULL_HEIGHT, false);
}
