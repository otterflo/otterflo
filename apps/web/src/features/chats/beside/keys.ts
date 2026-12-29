import { useEffect, useRef } from "react";
import { composing } from "@otterflo/ui/lib/composing";
import { ariaKeyShortcut, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { currentLayout } from "@/shell/layout-store";
import { STOP_SHORTCUT } from "../keys";
import { column, useColumn } from "./column";
import { chatKey, closeChat, passThroughChats, stopPassing, togglePage } from "./moves";

/*
 * The chat's keys, the same on every page: ⌘J to the chat and away from it, ⌥⌘B for the chat alone
 * and back, ⌘⇧S for its steps, ⌘. to stop its agent, and with the cursor in the chat ⌃Tab through the
 * recent ones and ⌘W to close it. A page, a card or a menu that took the key has it: this hears only
 * what nobody wanted.
 */

export const CHAT_KEY = "mod+j";
export const PAGE_KEY = "alt+mod+b";
export const STEPS_KEY = "mod+shift+s";

/** An open dialog keeps the keys of everything behind it. */
export const dialogIsOpen = (): boolean => document.querySelector('[data-shortcut-scope="modal"][data-open]') !== null;

const focusIn = (selector: string): boolean => document.activeElement?.closest(selector) !== null && document.activeElement !== null;

/** The cursor is in the chat's message box, or the chat has none: one they only read, or can't open. There ⌘J has nowhere to go first. */
const inMessageBox = (): boolean => focusIn("[data-pane=chat] [data-message-box]") || document.querySelector("[data-pane=chat] [data-message-box]") === null;

export interface ColumnKeys {
  /** The person sees a chat. */
  visible: boolean;
  /** It can be closed: a page is beside it, or behind it. */
  closes: boolean;
  /** Whether a chat is in the list of chats; ⌃Tab only goes to ones that are. */
  listed: (chatId: string) => boolean;
}

/** What a key pressed on the window does with the chat; false when it isn't the chat's. */
export function pressed(event: KeyboardEvent, { visible, closes, listed }: ColumnKeys): boolean {
  if (matchesShortcut(event, CHAT_KEY)) chatKey({ onScreen: visible, inBox: inMessageBox() });
  else if (matchesShortcut(event, PAGE_KEY)) togglePage();
  else if (matchesShortcut(event, STEPS_KEY)) {
    const steps = currentLayout().panels.find((panel) => panel.id.startsWith("session:"));
    if (!steps) return false;
    steps.toggle();
  } else if (matchesShortcut(event, "mod+w") && focusIn("[data-pane=guest]")) column.giveBack();
  else if (matchesShortcut(event, "mod+w") && closes && focusIn("[data-pane=chat]")) closeChat();
  else if ((matchesShortcut(event, "ctrl+tab") || matchesShortcut(event, "ctrl+shift+tab")) && focusIn("[data-pane=chat]")) passThroughChats(event.shiftKey ? -1 : 1, listed);
  else return false;
  return true;
}

export function useColumnKeys(keys: ColumnKeys): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || composing(event) || dialogIsOpen()) return;
      if (pressed(event, latest.current)) event.preventDefault();
    };
    // ⌃ up, or the window out of view: the chat they stopped at is the one they wanted.
    const onKeyUp = (event: KeyboardEvent) => event.key === "Control" && stopPassing();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stopPassing);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stopPassing);
    };
  }, []);
}

/** The page's own button for ⌘., such as a task's Stop. It hears the key with the cursor in the page, or nowhere. Not of a page the chat covers: nobody sees what that would stop. */
const stopOnPage = (): HTMLElement | null => {
  const own = document.querySelector<HTMLElement>(`main [aria-keyshortcuts="${ariaKeyShortcut(STOP_SHORTCUT)}"]`);
  return own?.closest("[inert], [hidden]") ? null : own;
};

/** ⌘. stops the agent of the chat on screen from anywhere, unless the page has something of its own to stop. */
export function useStopKey({ running, stop, blocked }: { running: boolean; stop: () => void; /** The person can't stop it. */ blocked: boolean }): void {
  const latest = useRef(stop);
  latest.current = stop;
  const { guest } = useColumn();
  // Behind something that has the chat's place for a moment, nobody sees what it would stop.
  const on = running && !blocked && guest === null;
  useEffect(() => {
    if (!on) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !matchesShortcut(event, STOP_SHORTCUT) || dialogIsOpen()) return;
      event.preventDefault();
      // From the side panel too, where a click on the task's row leaves the cursor.
      const own = focusIn("[data-pane=chat]") ? null : stopOnPage();
      if (own) own.click();
      else latest.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [on]);
}
