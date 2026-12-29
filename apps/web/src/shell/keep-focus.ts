import { useLayoutEffect, type RefObject } from "react";

/** Where each of them stands now. */
const places = new Map<string, HTMLElement>();

const buttons = (place: HTMLElement) => [...place.querySelectorAll<HTMLElement>("button, a")];

/**
 * For what the frame has in one of two places and builds anew when it changes: the side panel's
 * button, and the signs of the workspace row. The keyboard goes along, to the same button there; an
 * open menu closes, and its button has the keyboard.
 */
export function useKeepFocus(name: string, around: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const place = around.current;
    if (!place) return;
    places.set(name, place);
    return () => {
      const page = place.ownerDocument;
      const had = buttons(place).findIndex((button) => button === page.activeElement || button.getAttribute("aria-expanded") === "true");
      if (had === -1) return;
      // The other place is there once this change is through. So is what came with it: a page's own field may have the keyboard by then.
      queueMicrotask(() => {
        const now = page.activeElement;
        if (now === page.body || !now?.isConnected) buttons(places.get(name) ?? place)[had]?.focus();
      });
    };
  }, [name, around]);
}
