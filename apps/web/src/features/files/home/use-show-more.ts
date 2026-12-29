import { useRef, useState, type MouseEvent, type RefObject } from "react";
import { flushSync } from "react-dom";

/** How many rows each press adds, unless the list says otherwise. */
export const MORE = 10;

export interface ShowMore<Row> {
  shown: readonly Row[];
  /** For the list itself: its children are the rows. */
  list: RefObject<HTMLUListElement | null>;
  /** For the button's `onClick`; null when everything shows. */
  more: ((event: MouseEvent) => void) | null;
}

/** A long list, a few rows at first. From the keyboard, the focus goes on with the first row that came. */
export function useShowMore<Row>(rows: readonly Row[], first: number, step = MORE): ShowMore<Row> {
  const [count, setCount] = useState(first);
  const list = useRef<HTMLUListElement>(null);
  const more = ({ detail }: MouseEvent) => {
    flushSync(() => setCount(count + step));
    // A press of a key is a click that counts none.
    if (detail === 0) list.current?.children[count]?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
  };
  return { shown: rows.slice(0, count), list, more: rows.length > count ? more : null };
}
