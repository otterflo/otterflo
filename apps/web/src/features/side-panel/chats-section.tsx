import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";
import { chatsListQuery } from "@/features/chats/api";
import { useChatActions } from "@/features/chats/chat-menu";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { filesStore } from "@/features/files/files-store";
import { useLayoutState } from "@/shell/layout-store";
import { ChatRow } from "./chat-row";
import { chatTabsStore } from "@/features/chats/chat-tabs";
import { usePreviewTabs } from "@/features/files/preview-tabs";
import { useCurrentActivity } from "@/shell/open-item";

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

/**
 * Opens a chat in the chat column (a new one for `undefined`), showing the column if it was hidden.
 * The column is the workbench's: from the Guide or a teamspace's page (no workbench), a chat goes
 * to Home's address, where it shows. A new chat with no file in view would only show Home, so it
 * goes to Home's ask box (`?ask=1`), where a new chat starts.
 */
export function useOpenChat(): (chatId: string | undefined) => void {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const { panels } = useLayoutState();
  const onWorkbench = useRouterState({ select: (router) => router.matches.some((match) => match.routeId.endsWith("/workbench")) });
  const chatPanel = panels.find((panel) => panel.id === "chat");
  return useCallback(
    (chatId: string | undefined) => {
      const fileInView = onWorkbench && filesStore(workspace.id).getSnapshot().tabs.active !== null;
      if (!chatId && !fileInView) {
        filesStore(workspace.id).goHome();
        void navigate({ href: `${pathIn(workspace.slug, at.home())}?ask=1` });
        return;
      }
      if (chatPanel && !chatPanel.open) chatPanel.toggle();
      if (!onWorkbench) {
        void navigate({ ...at.home(), search: { chat: chatId } });
        return;
      }
      void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, chat: chatId }) });
    },
    [navigate, chatPanel, onWorkbench, workspace.id, workspace.slug],
  );
}

export function ChatsSectionRows() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { chat?: string };
  const openChat = useOpenChat();
  // ⌘-click or a middle click: a tab beside the others in the chat column, the one in view kept.
  const openBehind = (chatId: string) => chatTabsStore(me.user.id, workspace.id).open(chatId, { background: true });
  // A single click opens the chat in the preview tab (italic; the next click replaces it), on Home
  // where the chat column is; a double click keeps it. Elsewhere it opens as always.
  const [previewTabs] = usePreviewTabs();
  const onHome = useCurrentActivity() === "files";
  const openPreview = (chatId: string) => {
    if (previewTabs && onHome) chatTabsStore(me.user.id, workspace.id).open(chatId, { preview: true });
    openChat(chatId);
  };
  const keep = (chatId: string) => chatTabsStore(me.user.id, workspace.id).keep(chatId);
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
        <ChatRow key={chat.id} chat={chat} selected={search.chat === chat.id} onOpen={() => openPreview(chat.id)} onOpenBehind={() => openBehind(chat.id)} onKeep={() => keep(chat.id)} onAction={actions.run} />
      ))}
      {chats.isPending ? null : (
        <li>
          <Link
            {...at.chats()}
            className="flex h-[30px] items-center rounded-sm pl-[48px] text-sm text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent"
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
