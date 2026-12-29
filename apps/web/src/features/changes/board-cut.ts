/*
 * Which part of an artboard a small picture shows: where its layers changed, large enough to see,
 * and the same part before and after, so that the two can be compared.
 */

interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  left: number;
  top: number;
}

/** An artboard as it was drawn, and where its changed layers are. Null: they aren't on this side. */
export interface Measured extends Size {
  changed: Rect | null;
}

/** Around a whole artboard, in the box. */
const MARGIN = 12;
/** Around what changed, on the artboard. */
const AROUND = 24;
/** At least this part of the artboard's width shows, so that one knows the place. */
const LEAST_PART = 1 / 3;

/** Where the artboard lies in the box, and how large. */
export function cutOf(board: Size, changed: Rect | null, box: Size): { scale: number; left: number; top: number } {
  const whole = Math.min(1, (box.width - 2 * MARGIN) / board.width, (box.height - 2 * MARGIN) / board.height);
  const middle = { left: (box.width - board.width * whole) / 2, top: (box.height - board.height * whole) / 2 };
  if (!changed) return { scale: whole, ...middle };

  const wanted = { width: Math.max(changed.width + 2 * AROUND, board.width * LEAST_PART), height: changed.height + 2 * AROUND };
  const scale = Math.min(1, box.width / wanted.width, box.height / wanted.height);
  if (scale <= whole || (wanted.width >= board.width && wanted.height >= board.height)) return { scale: whole, ...middle };
  const along = (start: number, length: number, all: number, room: number) => {
    const shown = room / scale;
    // Smaller than the box: in the middle. Else what changed is in the middle, and the edges stay outside.
    const from = shown >= all ? (all - shown) / 2 : Math.min(Math.max(start + length / 2 - shown / 2, 0), all - shown);
    return -from * scale || 0;
  };
  return { scale, left: along(changed.left, changed.width, board.width, box.width), top: along(changed.top, changed.height, board.height, box.height) };
}

/** Both sides as one: the part that changed on either of them. */
export function joined(sides: readonly Measured[]): Measured {
  const rects = sides.flatMap(({ changed }) => (changed ? [changed] : []));
  const [left, top] = [Math.min(...rects.map((rect) => rect.left)), Math.min(...rects.map((rect) => rect.top))];
  return {
    width: Math.max(...sides.map(({ width }) => width)),
    height: Math.max(...sides.map(({ height }) => height)),
    changed: rects.length === 0 ? null : { left, top, width: Math.max(...rects.map((rect) => rect.left + rect.width)) - left, height: Math.max(...rects.map((rect) => rect.top + rect.height)) - top },
  };
}

export type Side = "before" | "after";

/** What the halves of one picture tell each other. Each measures its own artboard. */
export class SharedCut {
  readonly #count: number;
  readonly #sides = new Map<Side, Measured>();
  readonly #listeners = new Set<() => void>();
  #cut: Measured | null = null;

  constructor(count: number) {
    this.#count = count;
  }

  set(side: Side, measured: Measured): void {
    this.#sides.set(side, measured);
    const cut = this.#sides.size === this.#count ? joined([...this.#sides.values()]) : null;
    if (JSON.stringify(cut) === JSON.stringify(this.#cut)) return;
    this.#cut = cut;
    for (const listener of this.#listeners) listener();
  }

  /** Null until every half was measured. */
  readonly get = (): Measured | null => this.#cut;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}
