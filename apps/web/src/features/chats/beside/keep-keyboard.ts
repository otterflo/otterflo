import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { focusMessageBox } from "./moves";

/*
 * Where the keyboard goes as a part of the window goes with it: the chat that closes, the page that
 * makes room for the chat, the side panel that lay over both (./panel-room.ts). Without this it would
 * be nowhere, and the next Tab would start from the top of the window.
 */

/** The keyboard is in this part. A click of the mouse leaves the focus somewhere too, but nobody looks for that one. */
const keyboardIn = (part: HTMLElement | null): boolean => part !== null && part.contains(document.activeElement) && document.activeElement!.matches(":focus-visible");

const canHaveIt = (element: Element | null): element is HTMLElement => element instanceof HTMLElement && element.isConnected && !element.closest("[hidden], [inert]");

/**
 * At the page's top, so Tab goes on from there; in the chat's box where the chat is all there is. Nothing
 * keeps the focus: the page's own keys, such as J, X and C, answer while nothing has it, and the browser
 * remembers the place.
 */
export function focusPage(): void {
  const page = document.querySelector("main");
  // The whole frame went, to signing in.
  if (!page) return;
  if (!canHaveIt(page)) return focusMessageBox();
  page.tabIndex = -1;
  page.focus({ preventScroll: true });
  page.blur();
  page.removeAttribute("tabindex");
}

/** Where it was before, if that is still there; else on the page. */
export function focusBack(before: Element | null): void {
  if (canHaveIt(before)) before.focus({ preventScroll: true });
  if (before === null || document.activeElement !== before) focusPage();
}

/**
 * For the frame around the page and the chat (`pane` is the chat's place in it): what it calls as one of
 * them goes, while that is still there. An effect of the frame's own would come too late for the page:
 * the browser has taken the focus off what is hidden by then.
 */
export function useKeptKeyboard(pane: RefObject<HTMLElement | null>, main: RefObject<HTMLElement | null>): { chatGoes: (chat: HTMLElement | null) => void; pageGoes: () => void } {
  // What had it before it went into the chat.
  const before = useRef<Element | null>(null);
  useEffect(() => {
    const onFocusIn = ({ target, relatedTarget: from }: FocusEvent) => {
      if (!pane.current?.contains(target as Node) || pane.current.contains(from as Node | null)) return;
      // Back from a menu of the chat's own, which is drawn elsewhere: they never left it.
      if (from instanceof Element && !from.closest("main, aside, nav")) return;
      before.current = from as Element | null;
    };
    window.addEventListener("focusin", onFocusIn);
    return () => window.removeEventListener("focusin", onFocusIn);
  }, [pane]);

  const chatGoes = useCallback(
    (chat: HTMLElement | null) => {
      // Once the page has the place; not when the whole frame goes, to signing in.
      if (keyboardIn(chat)) queueMicrotask(() => main.current && focusBack(before.current));
    },
    [main],
  );
  const pageGoes = useCallback(() => {
    if (keyboardIn(main.current)) focusMessageBox();
  }, [main]);
  return { chatGoes, pageGoes };
}

/** Stands in the page, and tells that it goes out of view (`shown` is no longer so) before it does. */
export function BeforeHidden({ shown, tell }: { shown: boolean; tell: () => void }): null {
  useLayoutEffect(() => (shown ? tell : undefined), [shown, tell]);
  return null;
}
