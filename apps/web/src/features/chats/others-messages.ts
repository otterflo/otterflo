import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message } from "@/lib/api/types";
import { meEventsConnected, onMeEventsConnected, subscribeMeEvent } from "@/lib/live/me-events";
import { chatKeys, chatsApi, MESSAGE_PAGE, updateNewestMessages } from "./api";

/*
 * What other people write in a chat arrives by itself. The person's event stream
 * (lib/live/me-events.ts) says only that someone wrote in a chat, so the chat on screen reads its
 * newest messages again and the list of chats follows. Nothing is replayed after the stream was
 * down: both are read once more when it is back.
 */

/** The list of chats is read again at most this often. */
const LIST_APART_MS = 5_000;

/** Whether somebody else is in the chat. */
export const hasOthers = (chat: Pick<Chat, "access" | "memberCount">): boolean => (chat.memberCount ?? 0) > 0 || (chat.access ?? "owner") !== "owner";

/**
 * The newest page as it was just read, over the one on screen: older messages that no longer fit in it
 * stay, one that was taken back goes, and one the person sent while it was being read (`before` holds
 * what was there when that began) isn't lost. Null when more came than one page holds, so there is a
 * gap between the two.
 */
export function overNewestPage(shown: readonly Message[], before: ReadonlySet<string>, read: readonly Message[]): Message[] | null {
  const ids = new Set(read.map((message) => message.id));
  const sent = shown.filter((message) => !before.has(message.id) && !ids.has(message.id));
  // Less than a page is the whole chat.
  if (read.length < MESSAGE_PAGE) return [...read, ...sent];
  const from = shown.findIndex((message) => message.id === read[0]?.id);
  return from === -1 ? null : [...shown.slice(0, from), ...read, ...sent];
}

export interface OthersMessagesOptions {
  workspaceId: string;
  queryClient: QueryClient;
  listMessages?: typeof chatsApi.listMessages;
}

/** Follows what is written in the workspace's shared chats until the returned function is called. */
export function followOthersMessages({ workspaceId, queryClient, listMessages = chatsApi.listMessages }: OthersMessagesOptions): () => void {
  let stopped = false;
  /** Chats being read now; true: someone wrote again meanwhile. */
  const reading = new Map<string, boolean>();
  let listTimer: ReturnType<typeof setTimeout> | null = null;
  let listRead = Number.NEGATIVE_INFINITY;

  const pages = (chatId: string) => queryClient.getQueryCache().find<{ pages: Message[][] }>({ queryKey: chatKeys.messagePages(chatId), exact: true });

  const readMessages = async (chatId: string): Promise<void> => {
    const query = pages(chatId);
    if (!query) return;
    // Nobody looks at it: it is read when it opens.
    if (!query.isActive()) return void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId), refetchType: "none" });
    if (reading.has(chatId)) return void reading.set(chatId, true);
    // The query's own read, "Load earlier" for one, would put its answer over this one's.
    const busy = () => query.state.fetchStatus === "fetching";
    try {
      do {
        reading.set(chatId, false);
        while (busy()) await query.promise?.catch(() => undefined);
        const before = new Set((query.state.data?.pages[0] ?? []).map((message) => message.id));
        const read = await listMessages(chatId);
        if (stopped) return;
        if (busy()) reading.set(chatId, true);
        else {
          const next = overNewestPage(query.state.data?.pages[0] ?? [], before, read);
          if (next) updateNewestMessages(queryClient, chatId, () => next);
          else await queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
        }
      } while (reading.get(chatId) && !stopped);
    } catch {
      // What is on screen stays. The next message, or opening the chat again, asks again.
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId), refetchType: "none" });
    } finally {
      reading.delete(chatId);
    }
  };

  const readList = () => {
    listTimer ??= setTimeout(() => {
      listTimer = null;
      listRead = Date.now();
      void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
    }, Math.max(0, listRead + LIST_APART_MS - Date.now()));
  };

  const readAll = () => {
    for (const chat of queryClient.getQueryData<Chat[]>(queryKeys.chats(workspaceId)) ?? []) if (hasOthers(chat)) void readMessages(chat.id);
    readList();
  };

  const stopEvents = subscribeMeEvent("chat.messages.updated", (data) => {
    const event = data as { workspaceId?: unknown; chatId?: unknown } | null;
    if (event?.workspaceId !== workspaceId || typeof event.chatId !== "string") return;
    void readMessages(event.chatId);
    readList();
  });
  const stopConnected = onMeEventsConnected(readAll);
  // The stream was open for another page already: what came before this began to listen.
  if (meEventsConnected()) readAll();

  return () => {
    stopped = true;
    stopEvents();
    stopConnected();
    if (listTimer) clearTimeout(listTimer);
  };
}

/** Follows them while the window is visible and the person is in a chat with other people. Mounted once, beside the pages (beside/chat-beside.tsx). */
export function useOthersMessages(workspaceId: string, chats: readonly Chat[] | undefined): void {
  const queryClient = useQueryClient();
  const shares = chats?.some(hasOthers) ?? false;
  useEffect(() => {
    if (!shares) return;
    let stop: (() => void) | null = null;
    const look = () => {
      if (document.visibilityState === "hidden") {
        stop?.();
        stop = null;
      } else stop ??= followOthersMessages({ workspaceId, queryClient });
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      stop?.();
    };
  }, [shares, workspaceId, queryClient]);
}
