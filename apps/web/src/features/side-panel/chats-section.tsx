import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { TREE_ROW_HEIGHT } from "@otterflo/ui/components/tree";
import { cn } from "@otterflo/ui/lib/utils";
import { ArrowDown01Icon, ArrowUp01Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { isNumber, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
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
 * The Chats section (contracts/side-panel.md): every pinned chat first, in pin order (as the API
 * lists them), each with a pin before its time, then the latest unpinned ones by recency. "Show
 * more" adds 10 more at a time, inline, until there are none; "Show less" goes back. How many show
 * is kept for the person on this device. All chats opens the Chats page.
 * A chat opens beside what's open, as before; each row keeps the chat's menu (Pin, Archive, Delete).
 */

/** How many unpinned chats the section shows before Show more. */
export const LATEST_CHATS = 5;
/** How many more each Show more adds. */
export const MORE_CHATS = 10;

/**
 * The chats the section shows: every pinned one, in the API's order, then `LATEST_CHATS` plus
 * `extra` unpinned ones, newest first; and whether there are more to show.
 */
export function sectionChats(chats: readonly Chat[], extra = 0): { shown: Chat[]; more: boolean } {
  const pinned = chats.filter((chat) => chat.pinned);
  const rest = chats.filter((chat) => !chat.pinned).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const count = LATEST_CHATS + Math.max(0, extra);
  return { shown: [...pinned, ...rest.slice(0, count)], more: rest.length > count };
}

/** How many extra chats a Show more adds to `extra`, and what Show less goes back to. */
export const showMore = (extra: number) => extra + MORE_CHATS;
export const showLess = () => 0;

/** The section's shown-more count, per person and workspace on this device. */
export function chatsMoreKey(workspaceId: string): string {
  return personKey(`otterflo.side-panel.${workspaceId}.chats-more`);
}

/**
 * Opens a chat in the chat column (a new one for `undefined`), showing the column if it was hidden.
 * The column is the workbench's, beside the tab in view (a file, the Guide, a teamspace's page);
 * from a page with no workbench, a chat goes to Home's address, where it shows. A new chat with no
 * tab in view would only show Home, so it goes to Home's ask box (`?ask=1`), where a new chat starts.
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

/** Show more or Show less: muted, its chevron in the icon slot, its words where the chats' titles start. */
export function MoreRow({ label, icon, onClick }: { label: string; icon: IconSvgElement; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={cn(TREE_ROW_HEIGHT, "flex w-full items-center gap-1.5 rounded-sm pl-[26px] text-left text-sm text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent")}
      >
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
        {label}
      </button>
    </li>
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
  const [extra, setExtra] = useStoredState(chatsMoreKey(workspace.id), 0, isNumber);
  const { shown, more } = sectionChats(chats.data ?? [], extra);
  return (
    <>
      <ul aria-label="Latest chats" className="flex flex-col px-2">
        {shown.map((chat) => (
          <ChatRow
            key={chat.id}
            chat={chat}
            selected={search.chat === chat.id}
            onOpen={() => openPreview(chat.id)}
            onOpenBehind={() => openBehind(chat.id)}
            onKeep={() => keep(chat.id)}
            onAction={actions.run}
          />
        ))}
        {!chats.isPending && more ? <MoreRow label="Show more" icon={ArrowDown01Icon} onClick={() => setExtra(showMore)} /> : null}
        {!chats.isPending && extra > 0 ? <MoreRow label="Show less" icon={ArrowUp01Icon} onClick={() => setExtra(showLess)} /> : null}
        <li>
          <Link
            {...at.chats()}
            className={cn(TREE_ROW_HEIGHT, "flex items-center rounded-sm pl-12 text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent")}
          >
            All chats
          </Link>
        </li>
      </ul>
      {actions.dialog}
    </>
  );
}
