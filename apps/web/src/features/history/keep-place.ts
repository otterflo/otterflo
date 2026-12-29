import { useEffect, useRef, type RefObject } from "react";

/*
 * New lines come on top while someone reads further down, and a line above can get higher once it is
 * read. Browsers keep what shows in its place then. The engine of the Mac app doesn't, so this does.
 */

type Reading = Pick<HTMLElement, "scrollTop" | "getBoundingClientRect" | "querySelectorAll">;

/** At the very top what is new shows by itself. */
const AT_TOP_PX = 8;

const keepsPlace = () => typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");

export interface Place {
  line: HTMLElement;
  /** How far under the list's upper edge it begins. */
  top: number;
}

/** The first line that shows, and where. Null at the top of the list. */
export function placeIn(list: Reading): Place | null {
  if (list.scrollTop <= AT_TOP_PX) return null;
  const edge = list.getBoundingClientRect().top;
  for (const line of list.querySelectorAll<HTMLElement>("li[data-key]")) {
    const { top, bottom } = line.getBoundingClientRect();
    if (bottom > edge) return { line, top: top - edge };
  }
  return null;
}

/** Scrolls by as much as that line was moved. */
export function backToPlace(list: Reading, { line, top }: Place): void {
  if (!line.isConnected) return;
  const moved = line.getBoundingClientRect().top - list.getBoundingClientRect().top - top;
  if (Math.abs(moved) >= 1) list.scrollTop += moved;
}

/** Goes on what is in `list`, whose height changes with its lines. */
export function useKeepPlace(list: RefObject<HTMLElement | null>): RefObject<HTMLDivElement | null> {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [scroller, lines] = [list.current, content.current];
    if (!scroller || !lines || keepsPlace() || typeof ResizeObserver === "undefined") return;
    let place = placeIn(scroller);
    let width = lines.clientWidth;
    const note = () => {
      place = placeIn(scroller);
    };
    const observer = new ResizeObserver(() => {
      // Another width lays everything out anew: the line that was first stays first then, too.
      if (place) backToPlace(scroller, place);
      if (width !== lines.clientWidth || !place) note();
      width = lines.clientWidth;
    });
    observer.observe(lines);
    scroller.addEventListener("scroll", note, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", note);
    };
  }, [list]);
  return content;
}
