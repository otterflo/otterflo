import { useLayoutEffect, useState, type RefObject } from "react";

/*
 * How a list of changes was when the person left it. Coming back, each line has the height it had, so
 * the list is where it was scrolled before a single line of it is drawn, and those that show are
 * drawn at once.
 */

interface Left {
  heights: ReadonlyMap<string, number>;
  /** The lines that were on the screen, or close to it. */
  near: ReadonlySet<string>;
}

const lists = new Map<string, Left>();
/** Lists that are remembered: one for each filter. */
const MOST = 8;
const CLOSE_PX = 600;

export function useLeft(id: string, scroller: RefObject<HTMLElement | null>): Left | null {
  const [left] = useState(() => lists.get(id) ?? null);
  useLayoutEffect(() => {
    const list = scroller.current;
    if (!list) return;
    return () => {
      const { top, bottom } = list.getBoundingClientRect();
      const heights = new Map<string, number>();
      const near = new Set<string>();
      for (const line of list.querySelectorAll<HTMLElement>("li[data-key]")) {
        const box = line.getBoundingClientRect();
        const key = line.dataset.key!;
        heights.set(key, box.height);
        if (box.bottom > top - CLOSE_PX && box.top < bottom + CLOSE_PX) near.add(key);
      }
      lists.delete(id);
      if (heights.size > 0) lists.set(id, { heights, near });
      if (lists.size > MOST) lists.delete(lists.keys().next().value!);
    };
  }, [id, scroller]);
  return left;
}
