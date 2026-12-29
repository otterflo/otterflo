import { useEffect, useRef, type DragEvent, type RefObject } from "react";

/** On a page whose files go into its message box, wherever on it they are let go: Home. */
export const DROPS_IN_BOX = "data-drops-in-box";

/** What the box reads of a drag, whether React or the browser tells it. */
export type FileDrag = Pick<DragEvent, "dataTransfer" | "relatedTarget" | "preventDefault">;

export interface DropTaker {
  onDragEnter: (event: FileDrag) => void;
  onDragOver: (event: FileDrag) => void;
  onDragLeave: (event: FileDrag) => void;
  onDrop: (event: FileDrag) => void;
}

/**
 * Files held over the page around the box light it up, and let go there they are attached to it. The box
 * itself answers what is over it. A picture dragged from the page counts as a file in some browsers: what
 * starts on the page is left alone.
 */
export function useDropsAround(box: RefObject<HTMLElement | null>, taker: DropTaker): void {
  const latest = useRef(taker);
  latest.current = taker;
  useEffect(() => {
    const page = box.current?.closest<HTMLElement>(`[${DROPS_IN_BOX}]`);
    if (!page) return;
    let own = false;
    const stop = new AbortController();
    const on = (type: "dragenter" | "dragover" | "dragleave" | "drop", answer: keyof DropTaker) =>
      page.addEventListener(
        type,
        (event) => {
          if (own || !event.dataTransfer || box.current?.contains(event.target as Node)) return;
          latest.current[answer](event as unknown as FileDrag);
        },
        { signal: stop.signal },
      );
    page.addEventListener("dragstart", () => void (own = true), { signal: stop.signal });
    window.addEventListener("dragend", () => void (own = false), { signal: stop.signal });
    on("dragenter", "onDragEnter");
    on("dragover", "onDragOver");
    on("dragleave", "onDragLeave");
    on("drop", "onDrop");
    return () => stop.abort();
  }, [box]);
}
