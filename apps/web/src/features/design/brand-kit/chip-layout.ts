/*
 * Where the canvas's brand warning chips go (W107): in a column beside the artboard, each as
 * close to its element's middle as it can be without covering the chip above it.
 */

/**
 * The top of each chip, in the order given: centered on its anchor, pushed down past the chip
 * above. `anchors` are the elements' middles; all values are in the same units.
 */
export function stackChips(anchors: readonly number[], height: number, gap: number): number[] {
  const order = anchors.map((anchor, index) => ({ anchor, index })).sort((a, b) => a.anchor - b.anchor || a.index - b.index);
  const tops = new Array<number>(anchors.length);
  let next = Number.NEGATIVE_INFINITY;
  for (const { anchor, index } of order) {
    const top = Math.max(anchor - height / 2, next);
    tops[index] = top;
    next = top + height + gap;
  }
  return tops;
}
