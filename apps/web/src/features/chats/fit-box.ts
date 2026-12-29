import { type RefObject, useLayoutEffect } from "react";

/*
 * The row under a message makes room by itself, as a page's header does. What it gives up, in this
 * order, until everything fits: the mode's word, the folder's, the effort, which the model's menu has
 * too. Only then is the model's name cut. How much room there is depends on the names, on Stop and on
 * the microphone, so it is measured, and not a width.
 *
 * The step is written on the row (`data-hide`), where its parts read it
 * (`group-data-[hide~=mode]/box-row:hidden`). Not React state: it changes nothing but what shows, and
 * it is settled before the browser paints.
 */

const STEPS = ["", "mode", "mode folder", "mode folder effort"] as const;

/** Takes the first step at which everything fits, or the last one. */
export function fitBox(row: HTMLElement): void {
  for (const step of STEPS) {
    row.dataset.hide = step;
    if (row.scrollWidth <= row.clientWidth) return;
  }
}

/**
 * Fits the row when it shows something else (`content`), gets another width, or something in it
 * changes by itself (a name that has loaded, the microphone's clock).
 */
export function useFitBox(row: RefObject<HTMLElement | null>, content: string): void {
  useLayoutEffect(() => {
    if (row.current) fitBox(row.current);
  }, [row, content]);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      if (entries.some(({ target }) => target === element)) return fitBox(element);
      // On the next frame: changing a part now would report it again.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitBox(element));
    });
    observer.observe(element);
    for (const part of element.children) observer.observe(part);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [row]);
}
