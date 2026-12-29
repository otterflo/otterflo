import { useEffect, useRef, type RefObject } from "react";
import { dialogIsOpen } from "@/features/chats/beside/keys";
import { selectionKey } from "./selection";

/** The page something is on: what is beside the chat, without the menus and dialogs it opens. */
export const pageOf = (element: HTMLElement): HTMLElement => element.closest("main") ?? element;

/**
 * Escape on the page around `area`, or while nothing has the keyboard. The steps are asked in turn, and the
 * first that had something to take away is the only one: what is picked goes before the ring. A menu, a
 * dialog, a field and the message box have Escape for themselves.
 */
export function useEscape(area: RefObject<HTMLElement | null>, steps: readonly (() => boolean)[]): void {
  const latest = useRef(steps);
  useEffect(() => {
    latest.current = steps;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const element = area.current;
      const { target } = event;
      if (!element || event.defaultPrevented || event.isComposing || selectionKey(event) !== "clear") return;
      const nowhere = target === document.body && !dialogIsOpen();
      if (!nowhere && !(target instanceof Node && pageOf(element).contains(target))) return;
      if (latest.current.some((step) => step())) event.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [area]);
}
