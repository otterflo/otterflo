import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { chatsListQuery } from "@/features/chats/api";
import { useChatActions } from "@/features/chats/chat-menu";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useLayoutState } from "@/shell/layout-store";
import { ChatRow } from "./chat-row";

/*
 * The Chats section (contracts/side-panel.md): the latest chats, pinned ones first as the API
 * lists them, then "All chats", which opens the Chats activity. A chat opens beside what's open,
 * as before; each row keeps the chat's menu (Pin, Archive, Delete).
 */

/** How many chats the section shows before "All chats". */
export const LATEST_CHATS = 5;

/** The chats the section shows: the first few, in the API's order (pinned first, then newest). */
export function latestChats(chats: readonly Chat[], limit = LATEST_CHATS): Chat[] {
  return chats.slice(0, limit);
}

/** Opens a chat in the chat column (a new one for `undefined`), showing the column if it was hidden. */
export function useOpenChat(): (chatId: string | undefined) => void {
  const navigate = useNavigate();
  const { panels } = useLayoutState();
  const chatPanel = panels.find((panel) => panel.id === "chat");
  return useCallback(
    (chatId: string | undefined) => {
      if (chatPanel && !chatPanel.open) chatPanel.toggle();
      void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, chat: chatId }) });
    },
    [navigate, chatPanel],
  );
}

export function ChatsSectionRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { chat?: string };
  const openChat = useOpenChat();
  const chats = useQuery(chatsListQuery(workspace.id));
  // Deleting the chat open beside the files leaves a new chat there.
  const actions = useChatActions(workspace.id, {
    onDeleted: (chatId) =>
      chatId === search.chat ? navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, chat: undefined }) }) : undefined,
  });
  const shown = latestChats(chats.data ?? []);
  return (
    <>
    <ul aria-label="Latest chats" className="flex flex-col gap-px px-2">
      {shown.map((chat) => (
        <ChatRow key={chat.id} chat={chat} selected={search.chat === chat.id} onOpen={() => openChat(chat.id)} onAction={actions.run} />
      ))}
      {chats.isPending ? null : (
        <li>
          <Link
            {...at.chats()}
            className="flex h-[26px] items-center rounded-sm pl-[48px] text-sm text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent"
          >
            All chats
          </Link>
        </li>
      )}
    </ul>
    {actions.dialog}
    </>
  );
}
