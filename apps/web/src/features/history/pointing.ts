import { useCallback, useEffect, useState, type RefObject } from "react";
import { usePointedAt } from "@/features/chats/beside/about";
import { pageOf, useEscape } from "@/features/tasks/page-keys";
import type { Asking } from "./asking";

/*
 * "Ask for a change" on a line of History, or on one of several things in it: it gets the ring and a small
 * message box, and the chat beside the page says what the next message is about. One at a time. The ring
 * stays when a question went out, so "shorter" is about the same change. It ends with Escape, with × in
 * the chat, with a click anywhere else on the page, or when the page is left. Pointing never sends.
 */

export interface Pointed {
  /** The line, or the thing in it: what `data-line` says there. */
  line: string;
  /** The line it is in, when it is one of several things. */
  entry: string;
  asking: Asking;
  /** The small box is open at it. */
  isOpen: boolean;
}

export type Point = (next: Omit<Pointed, "isOpen">) => void;

export interface Pointing {
  pointed: Pointed | null;
  /** Points at a line. At the one with the box open it takes the ring away again. */
  point: Point;
  /** The question went out. */
  asked: () => void;
  clear: () => void;
}

/** `area` is what holds the lines, and `isThere` says whether a line still is among them. */
export function usePointing(area: RefObject<HTMLElement | null>, isThere: (entry: string) => boolean): Pointing {
  const [last, setPointed] = useState<Pointed | null>(null);
  const pointed = last && isThere(last.entry) ? last : null;
  const clear = useCallback(() => setPointed(null), []);
  const asked = useCallback(() => setPointed((now) => now && { ...now, isOpen: false }), []);
  const point = useCallback<Point>((next) => setPointed((now) => (now?.line === next.line && now.isOpen ? null : { ...next, isOpen: true })), []);

  usePointedAt(pointed && { ...pointed.asking.about, onClear: clear });
  useEscape(area, [
    () => {
      clear();
      return pointed !== null;
    },
  ]);

  const line = pointed?.line ?? null;
  useEffect(() => {
    const page = area.current && pageOf(area.current);
    if (!page || line === null) return;
    // Not on pointer down: the scroll bar and a selection leave it where it is.
    const onClick = ({ target }: MouseEvent) => {
      if (target instanceof Element && !target.closest("[data-pointed-at]")) clear();
    };
    page.addEventListener("click", onClick);
    // The page gets narrower as the chat opens beside it, and its lines higher.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => page.querySelector("[data-pointed-at]")?.scrollIntoView({ block: "nearest" }));
    observer?.observe(page);
    return () => {
      page.removeEventListener("click", onClick);
      observer?.disconnect();
    };
  }, [line, area, clear]);

  return { pointed, point, asked, clear };
}
