import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRecentChats } from "../recent-chats";
import { column, useColumn, type Guest } from "./column";
import { closeChat, closePage, showChat, type ShowOptions } from "./moves";
import { useNewChatUntouched } from "./new-chat";
import { CHAT_WIDTH, roomBeside } from "./panes";
import { NEW_CHAT } from "./place";
import { onWindowResize, usePanes } from "./use-panes";
import { usePlace } from "./use-place";

/*
 * The chat beside the page, for every component: what is on screen, and what a person can do with
 * it. The address says which chat it is (./place.ts); nobody keeps an answer of their own.
 */

export interface ChatBeside {
  /** The chat on screen: its id, `new` for one nobody has written in yet, or null for none. */
  chat: string | null;
  /** The chat has the whole width: no page beside it. */
  alone: boolean;
  /** The person sees it: it is on screen, and nothing has its place for a moment. */
  visible: boolean;
  /** Shows a chat beside the page, or as the page on Chats. */
  show: (chat: string, options?: ShowOptions) => void;
  /** Closes it, and it stays closed until the person opens one. */
  close: () => void;
  /** Closes the page: the chat gets the whole width. */
  closePage: () => void;
  /** Puts something else in the chat's place for a moment; the chat waits behind it with its words. */
  lend: (guest: Guest) => void;
  giveBack: () => void;
}

/** A chat and a page, to ask whether this window has room for both. */
const BOTH = { chat: true, page: true, chatWidth: CHAT_WIDTH.default, panelOpen: false, panelWidth: 0 };

export function useChatBeside(): ChatBeside {
  const place = usePlace();
  const { guest, emptyPage } = useColumn();
  const { workspace } = useActiveWorkspace();
  const untouched = useNewChatUntouched(workspace.id);
  const { covered } = usePanes(BOTH);
  // One that came by itself isn't drawn beside a page with nothing in it, which has its own line to ask in,
  // and never over the page once the window got too narrow for both.
  const waits = place.chat === NEW_CHAT && place.page && untouched && (emptyPage || covered);
  const chat = waits ? null : place.chat;
  const lent = guest !== null;
  return useMemo(
    () => ({
      chat,
      alone: chat !== null && !place.page,
      visible: chat !== null && !lent,
      show: showChat,
      close: closeChat,
      closePage,
      lend: column.lend,
      giveBack: column.giveBack,
    }),
    [chat, place.page, lent],
  );
}

/** The chat on screen that the person sees, by its id: what a notice stays quiet about. Null for none, and for a new one. */
export function useChatInView(): string | null {
  const { chat, visible } = useChatBeside();
  return visible && chat !== NEW_CHAT ? chat : null;
}

/**
 * What a link to a thing with a chat of its own adds to its search: `{ chat }`, so the thing's chat
 * takes the place of the one beside the page. Nothing while the person keeps the chat closed, or
 * while the window has no room for one: a chat only comes along on a click of theirs, never on top
 * of what they closed.
 *
 * `leaving` is the own chat of the thing they leave. A chat that came with a thing goes with it, so
 * a link to one without a chat then says `{ chat: undefined }`.
 */
export function useOwnChat(): (chatId: string | null | undefined, leaving?: string | null) => { chat?: string | undefined } {
  const { me, workspace } = useActiveWorkspace();
  const { closed } = useRecentChats(me.user.id, workspace.id);
  const room = useSyncExternalStore(onWindowResize, roomBeside, () => true);
  const { chat } = usePlace();
  return useCallback(
    (chatId, leaving) => {
      if (chatId && !closed && room) return { chat: chatId };
      return leaving && leaving === chat && leaving !== chatId ? { chat: undefined } : {};
    },
    [closed, room, chat],
  );
}
