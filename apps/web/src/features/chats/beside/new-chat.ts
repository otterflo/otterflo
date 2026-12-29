import { useSyncExternalStore } from "react";
import { draftsOf, isBlank, NEW_CHAT_DRAFT, useDraftPart, type Draft } from "../drafts";

/*
 * The new chat beside the page: whether the person opened it themselves, and whether something is in
 * its message box. One that came by itself, with nothing in it, doesn't come along to the next
 * section and isn't drawn beside an empty page. What is written in it is in its draft, which a reload
 * keeps (../drafts.ts); that they opened it is in memory only, so after a reload it came by itself.
 */

export interface NewChat {
  /** The person opened it: ⌘J, the button, +, a question asked at a thing. */
  opened: boolean;
  /** Its message box on screen has something in it, or on its way from it: dictation too. */
  busy: boolean;
}

const UNTOUCHED: NewChat = { opened: false, busy: false };

let state = UNTOUCHED;
const listeners = new Set<() => void>();

function set(patch: Partial<NewChat>): void {
  const next = { ...state, ...patch };
  if (next.opened === state.opened && next.busy === state.busy) return;
  state = next;
  for (const listener of listeners) listener();
}

export const newChat = {
  get: (): NewChat => state,
  open: (): void => set({ opened: true }),
  setBusy: (busy: boolean): void => set({ busy }),
  /** Another chat is on screen, or none: the next new one starts over. */
  leave: (): void => set(UNTOUCHED),
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

const isWritten = (draft: Draft): boolean => !isBlank(draft) || draft.sending !== null;

/** Something is written in the new chat of a workspace, or files are added to it, and none of it is sent. */
export const newChatHolds = (workspaceId: string): boolean => state.busy || isWritten(draftsOf(workspaceId).get(NEW_CHAT_DRAFT));

/** It came by itself and nothing is in it. */
export const newChatUntouched = (workspaceId: string): boolean => !state.opened && !newChatHolds(workspaceId);

export function useNewChatUntouched(workspaceId: string): boolean {
  const { opened, busy } = useSyncExternalStore(newChat.subscribe, newChat.get, newChat.get);
  const written = useDraftPart(draftsOf(workspaceId), NEW_CHAT_DRAFT, isWritten);
  return !opened && !busy && !written;
}
