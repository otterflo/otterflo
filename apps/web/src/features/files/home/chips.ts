/*
 * How a row's file chips fit after its sentence in Since you were here (W139). Chips keep their
 * whole names while there's room. Then they shrink with an ellipsis, the widest first, so a short
 * name stays whole. A chip that would get narrower than CHIP_MIN folds into "+N", which only
 * follows a chip ("drop-1.png +5"): with no room for one, nothing follows the sentence, which
 * already counts the files ("changed 2 files"). Nothing is ever clipped. Plain numbers in, so
 * every case is tested; ./row-chips.tsx measures them.
 */

/** Chips a row shows at most; the rest of its files are "+N". */
export const ROW_CHIPS = 2;

/** The narrowest a chip gets before it folds into "+N": its icon and a few letters. Also the comment's (./row-chips.tsx). */
export const CHIP_MIN = 72;

export interface ChipFit {
  /** How many chips show, from the first; 0 shows nothing after the sentence. */
  shown: number;
  /** How many more files "+N" after the chips stands for; 0 shows no "+N". Never without a chip. */
  more: number;
  /** The widest a chip may be, or null when every chip shows whole. Narrower chips keep their width. */
  cap: number | null;
}

export interface ChipSpace {
  /** The room after the sentence. */
  available: number;
  /** Each chip's width with its whole name, in the row's order (the first ROW_CHIPS are used). */
  widths: readonly number[];
  /** How many files the row has. */
  total: number;
  /** "+N"'s width. */
  moreWidth: number;
  /** The space between chips, and before "+N". */
  gap: number;
  /** The narrowest a chip may get (CHIP_MIN). */
  minChip: number;
}

/** Before anything is measured: the first ROW_CHIPS files as whole chips, the rest as "+N". */
export function unmeasuredFit(total: number): ChipFit {
  const shown = Math.min(ROW_CHIPS, total);
  return { shown, more: total - shown, cap: null };
}

/** As many chips as fit, at most ROW_CHIPS, each at least `minChip` wide (or whole), then "+N" for the rest; nothing when not even one chip fits. */
export function fitChips(space: ChipSpace): ChipFit {
  const { available, widths, total, moreWidth, gap, minChip } = space;
  for (let shown = Math.min(ROW_CHIPS, widths.length, total); shown >= 1; shown -= 1) {
    const more = total - shown;
    const chips = widths.slice(0, shown);
    const room = available - gap * (shown - 1) - (more > 0 ? gap + moreWidth : 0);
    if (room < 0) continue;
    if (chips.reduce((sum, width) => sum + width, 0) <= room) return { shown, more, cap: null };
    const cap = capFor(chips, room);
    if (cap >= minChip) return { shown, more, cap };
  }
  return { shown: 0, more: 0, cap: null };
}

/** The widest each chip may be for all of them to fit `room`: the widest give up space first, and chips narrower than the cap keep their width. */
function capFor(widths: readonly number[], room: number): number {
  const sorted = [...widths].sort((a, b) => a - b);
  let left = room;
  for (let index = 0; index < sorted.length; index += 1) {
    const share = left / (sorted.length - index);
    if (sorted[index]! > share) return Math.floor(share);
    left -= sorted[index]!;
  }
  return Number.POSITIVE_INFINITY;
}

export const sameFit = (a: ChipFit, b: ChipFit) => a.shown === b.shown && a.more === b.more && a.cap === b.cap;
