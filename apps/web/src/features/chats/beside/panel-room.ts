import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useChatWidth } from "./chat-width";
import { useColumn } from "./column";
import { focusBack, focusPage } from "./keep-keyboard";
import { dialogIsOpen } from "./keys";
import { useChatBeside } from "./use-chat-beside";
import { usePanes } from "./use-panes";
import { usePlace } from "./use-place";

/*
 * The side panel next to a chat and a page (shell/app-frame.tsx). It has its place while all three
 * fit. In a narrower window it steps aside for the chat, and comes back by itself when the chat
 * closes or the window grows: the person's own choice stays as it is. ⌘B lays it over the page then,
 * with the keyboard in it, until they pick something, go elsewhere or press Esc.
 */

/** Whether the person wants the side panel open, and how to change that. */
export interface PanelChoice {
  open: boolean;
  set: (open: boolean) => void;
}

export interface PanelRoom extends PanelChoice {
  toggle: () => void;
  /** It lies over the page, which has no room for it. */
  over: boolean;
}

/** Where the keyboard goes in a panel laid over the page: the row of where they are, else the first one. */
const rowOf = (panel: HTMLElement | null): HTMLElement | null =>
  panel?.querySelector<HTMLElement>("[data-slot=row-control][aria-current]") ?? panel?.querySelector<HTMLElement>("[data-slot=row-control], button") ?? null;

export function usePanelRoom({ open, set }: PanelChoice, panelWidth: number): PanelRoom {
  const { workspace } = useActiveWorkspace();
  const place = usePlace();
  const { chat } = useChatBeside();
  const { guest } = useColumn();
  const [chatWidth] = useChatWidth(workspace.id);
  const { aside } = usePanes({ chat: chat !== null || guest !== null, page: place.page, chatWidth, panelOpen: true, panelWidth });
  const href = useRouterState({ select: (state) => state.location.href });
  const [laid, setLaid] = useState(false);
  const over = aside && laid;

  // They went somewhere, or there is room again.
  useEffect(() => setLaid(false), [href, aside]);
  const at = useRef(href);
  at.current = href;
  useEffect(() => {
    if (!over) return;
    const [before, opened] = [document.activeElement, at.current];
    const panel = document.querySelector("aside");
    if (!panel?.contains(before)) rowOf(panel)?.focus();
    // A click or Tab, on what it lies over or beside it. What the panel opened, a menu or a dialog, is part of it.
    const onElsewhere = ({ target }: Event) => target instanceof Element && target.closest("main, [data-pane]") && setLaid(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || dialogIsOpen()) return;
      event.preventDefault();
      setLaid(false);
    };
    window.addEventListener("pointerdown", onElsewhere);
    window.addEventListener("focusin", onElsewhere);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onElsewhere);
      window.removeEventListener("focusin", onElsewhere);
      window.removeEventListener("keydown", onKeyDown);
      // The keyboard was in it as it went: on to the page they picked, or back.
      if (document.activeElement && document.activeElement !== document.body) return;
      if (at.current === opened) focusBack(before);
      else focusPage();
    };
  }, [over]);

  const shown = aside ? laid : open;
  const change = useCallback((next: boolean) => (aside ? setLaid(next) : set(next)), [aside, set]);
  const toggle = useCallback(() => change(!shown), [change, shown]);
  return useMemo(() => ({ open: shown, set: change, toggle, over }), [shown, change, toggle, over]);
}
