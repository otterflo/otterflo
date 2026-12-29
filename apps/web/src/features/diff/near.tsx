import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/*
 * Long files are drawn a piece at a time: a piece is there while it is near what shows, and keeps its room
 * while it isn't. So a file of 20,000 lines costs as much as one of 400, and nothing jumps while scrolling.
 */

/** Rows that come and go together. */
export const PIECE_ROWS = 200;
/** A piece is drawn once it is this close to what shows, and taken away again when it is this far, in pixels. */
const NEAR = 800;
const FAR = 8_000;

/** The nearest box around an element that scrolls up and down, or null for the window. One that only scrolls sideways has to say `overflow-y-hidden`. */
function scrollerOf(element: Element): HTMLElement | null {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}

type Listener = (inside: boolean) => void;
interface Watch {
  observer: IntersectionObserver;
  listeners: Map<Element, Listener>;
}

/** One observer for each scroller and distance, however many pieces there are. */
const watches = new WeakMap<object, Map<number, Watch>>();
const WINDOW = {};

function watch(element: Element, scroller: HTMLElement | null, margin: number, listener: Listener): () => void {
  const byMargin = watches.get(scroller ?? WINDOW) ?? new Map<number, Watch>();
  watches.set(scroller ?? WINDOW, byMargin);
  let found = byMargin.get(margin);
  if (!found) {
    const listeners = new Map<Element, Listener>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
      },
      { root: scroller, rootMargin: `${margin}px 0px` },
    );
    found = { observer, listeners };
    byMargin.set(margin, found);
  }
  const { observer, listeners } = found;
  listeners.set(element, listener);
  observer.observe(element);
  return () => {
    listeners.delete(element);
    observer.unobserve(element);
    if (listeners.size > 0) return;
    observer.disconnect();
    if (byMargin.get(margin)?.observer === observer) byMargin.delete(margin);
  };
}

function Piece({ eager, room, keep, children }: { eager: boolean; room: string; keep: boolean; children: () => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(eager);
  /** How high it was when it was drawn last, which is truer than what was reckoned. */
  const measured = useRef<{ room: string; height: number } | null>(null);
  const stays = useRef(keep);
  stays.current = keep;
  const reckoned = useRef(room);
  reckoned.current = room;

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setDrawn(true);
      return;
    }
    const scroller = scrollerOf(element);
    const near = watch(element, scroller, NEAR, (inside) => {
      if (inside) setDrawn(true);
    });
    const far = watch(element, scroller, FAR, (inside) => {
      // What someone types in, or has the keyboard on, stays.
      if (inside || stays.current || element.contains(document.activeElement)) return;
      if (element.childElementCount > 0) measured.current = { room: reckoned.current, height: element.offsetHeight };
      setDrawn(false);
    });
    return () => {
      near();
      far();
    };
  }, []);

  const there = drawn || keep;
  const last = measured.current;
  const style: CSSProperties | undefined = there ? undefined : { height: last?.room === room ? last.height : room };
  return (
    <div ref={box} data-slot="rows" className="flex flex-col" style={style}>
      {there ? children() : null}
    </div>
  );
}

/**
 * Rows in pieces of 200. `room` says how high the rows from one to another will be, as a CSS length, for
 * the pieces that aren't drawn; `keep` which are always there: someone wrote on one of their lines.
 */
export function NearRows({
  count,
  eager,
  room,
  keep,
  children,
}: {
  count: number;
  /** The first piece is there from the start: a file that was just opened. */
  eager: boolean;
  room: (from: number, to: number) => string;
  keep: (from: number, to: number) => boolean;
  children: (from: number, to: number) => ReactNode;
}) {
  const pieces: ReactNode[] = [];
  for (let from = 0; from < count; from += PIECE_ROWS) {
    const to = Math.min(count, from + PIECE_ROWS);
    pieces.push(
      <Piece key={from} eager={eager && from === 0} room={room(from, to)} keep={keep(from, to)}>
        {() => children(from, to)}
      </Piece>,
    );
  }
  return pieces;
}
