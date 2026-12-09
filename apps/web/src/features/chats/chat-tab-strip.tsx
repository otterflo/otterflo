import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { FileTab, FileTabDot } from "@otterflo/ui/components/file-tabs";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, Cancel01Icon, Edit02Icon, HugeiconsIcon, Link01Icon, Message01Icon, PinIcon, StarIcon, StarOffIcon, CancelSquareIcon, ArrowRightDoubleIcon, CancelCircleIcon } from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { otherTabs, tabsToTheRight } from "@/features/files/tabs";
import { chatQuery, chatsListQuery } from "./api";
import { ChatMenuItems, useChatActions } from "./chat-menu";
import { chatTabsStore, isUnread, NEW_CHAT, useChatTabs } from "./chat-tabs";
import { copyChatLink } from "./share-dialog";

/*
 * The chat column's tabs (2026-12-08): one per open chat, in the file tabs' shape, then + for a
 * New chat. A chat an agent is working in shows the halftone sea in place of its icon; one with
 * news since it was last in view (an agent finished there, or it changed) shows the blue dot. Right-click for Close, Close others,
 * Close to the right, Close all, Favorites, Copy link, Rename, and the chat's Pin, Archive and
 * Delete. The workbench (features/files/workbench.tsx) owns which tab is open and the address.
 */

/** Asks the chat header to rename the chat in view (the tab's Rename, after opening the tab). */
const RENAME_EVENT = "otterflo:rename-chat";

export function requestChatRename(chatId: string): void {
  window.dispatchEvent(new CustomEvent(RENAME_EVENT, { detail: chatId }));
}

/** Calls `onRename` when a tab's Rename asks for `chatId`. */
export function useChatRenameRequests(chatId: string | null, onRename: () => void): void {
  useEffect(() => {
    if (!chatId) return;
    const listener = (event: Event) => {
      if ((event as CustomEvent<string>).detail === chatId) onRename();
    };
    window.addEventListener(RENAME_EVENT, listener);
    return () => window.removeEventListener(RENAME_EVENT, listener);
  }, [chatId, onRename]);
}

export function ChatTabStrip({
  onActivate,
  onClose,
  onNew,
}: {
  onActivate: (id: string) => void;
  onClose: (ids: string[]) => void;
  onNew: () => void;
}) {
  const { me, workspace } = useActiveWorkspace();
  const state = useChatTabs(me.user.id, workspace.id);
  const list = useQuery(chatsListQuery(workspace.id));
  const byId = new Map((list.data ?? []).map((chat) => [chat.id, chat]));
  const [menuTab, setMenuTab] = useState<string | null>(null);
  // Pin, Archive and Delete from a tab's menu; Delete's confirm lives here, outside the menu.
  const actions = useChatActions(workspace.id, { onDeleted: (chatId) => onClose([chatId]) });
  const tabOf = (target: EventTarget | null) => (target instanceof Element ? (target.closest<HTMLElement>("[data-chat-tab]")?.dataset.chatTab ?? null) : null);

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          className="contents"
          onContextMenuCapture={(event: MouseEvent) => {
            const id = tabOf(event.target);
            if (!id) {
              event.stopPropagation();
              return;
            }
            setMenuTab(id);
          }}
          onKeyDown={(event: KeyboardEvent) => {
            const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
            const tab = event.target instanceof HTMLElement && event.target.getAttribute("role") === "tab" ? event.target : null;
            if (!menuKey || !tab || !tabOf(tab)) return;
            event.preventDefault();
            const rect = tab.getBoundingClientRect();
            tab.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.bottom }));
          }}
        >
          {state.tabs.tabs.map((id) => (
            <span key={id} data-chat-tab={id} className="contents">
              <ChatTab id={id} chat={byId.get(id)} listed={list.isSuccess} active={id === state.tabs.active} onActivate={onActivate} onClose={onClose} />
            </span>
          ))}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          {menuTab ? <ChatTabMenuItems id={menuTab} chat={byId.get(menuTab)} onActivate={onActivate} onClose={onClose} onAction={actions.run} /> : null}
        </ContextMenuContent>
      </ContextMenu>
      {actions.dialog}
      {/* When the tabs fill a narrow column and scroll, + stays at the strip's right end, over the tabs, instead of scrolling out of view. */}
      <span className="sticky right-0 flex shrink-0 items-center self-stretch bg-sidebar px-1">
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" aria-label="New chat" onClick={onNew} className="shrink-0 text-muted-foreground hover:text-foreground" />}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>New chat</TooltipContent>
        </Tooltip>
      </span>
    </>
  );
}

/** One chat's tab: its title, the sea while an agent works, the dot when it changed since it was seen. */
function ChatTab({
  id,
  chat: listed,
  listed: listLoaded,
  active,
  onActivate,
  onClose,
}: {
  id: string;
  chat: Chat | undefined;
  listed: boolean;
  active: boolean;
  onActivate: (id: string) => void;
  onClose: (ids: string[]) => void;
}) {
  const { me, workspace } = useActiveWorkspace();
  const state = useChatTabs(me.user.id, workspace.id);
  const isNew = id === NEW_CHAT;
  // A chat that isn't in the person's list (shared with them, archived) is asked for on its own.
  const single = useQuery({ ...chatQuery(id), enabled: !isNew && listLoaded && !listed, retry: false });
  const chat = listed ?? single.data;
  const updatedAt = chat?.updatedAt ?? null;
  const store = chatTabsStore(me.user.id, workspace.id);

  // What's on screen is seen; a tab opened in the background starts from what it had then.
  useEffect(() => {
    if (isNew || !updatedAt) return;
    if (active || state.seen[id] === undefined) store.markSeen(id, updatedAt);
  }, [active, updatedAt, isNew, id]);

  const run = chat?.activeRun;
  // An agent finished in a tab that isn't in view: it has news.
  const runId = run?.id ?? null;
  const lastRun = useRef<string | null>(runId);
  useEffect(() => {
    if (lastRun.current && !runId && !active) store.markUnread(id);
    lastRun.current = runId;
  }, [runId]);
  const unread = !isNew && isUnread(state, id, updatedAt);
  const title = isNew ? "New chat" : (chat?.title ?? (single.isError ? "Chat" : "New chat"));
  return (
    <FileTab
      // The preview tab (a single click in the side panel's Chats): its title in italic; a double click keeps it.
      preview={state.tabs.preview === id}
      onDoubleClick={() => store.keep(id)}
      // Tabs give way in a narrow column, down to about a word of their name, then the strip scrolls.
      className="min-w-28 shrink"
      active={active}
      icon={
        run ? (
          <HalftoneSea
            state={run.status === "queued" ? "done" : "working"}
            size="glyph"
            label={run.status === "waiting_approval" ? "An agent is waiting for you" : run.status === "queued" ? "Queued" : "An agent is working"}
          />
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden />
        )
      }
      label={title}
      title={title}
      signal={unread ? <FileTabDot label="New in this chat" /> : null}
      onSelect={() => onActivate(id)}
      onClose={() => onClose([id])}
      closeLabel={`Close ${title}`}
    />
  );
}

function ChatTabMenuItems({
  id,
  chat,
  onActivate,
  onClose,
  onAction,
}: {
  id: string;
  chat: Chat | undefined;
  onActivate: (id: string) => void;
  onClose: (ids: string[]) => void;
  onAction: Parameters<typeof ChatMenuItems>[0]["onAction"];
}) {
  const { me, workspace } = useActiveWorkspace();
  const state = useChatTabs(me.user.id, workspace.id);
  const favorites = useFavorites(workspace.id);
  const favoriteActions = useFavoriteActions(workspace.id);
  const others = otherTabs(state.tabs, id);
  const right = tabsToTheRight(state.tabs, id);
  const isNew = id === NEW_CHAT;
  const starred = !isNew && favorites.isFavorite({ kind: "chat", id });
  const canRename = Boolean(chat && chat.createdBy === me.user.id);

  return (
    <>
      {state.tabs.preview === id ? (
        <>
          <DropdownMenuItem onClick={() => chatTabsStore(me.user.id, workspace.id).keep(id)}>
            <HugeiconsIcon icon={PinIcon} strokeWidth={1.5} />
            Keep open
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem onClick={() => onClose([id])}>
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
        Close
      </DropdownMenuItem>
      {others.length ? (
        <DropdownMenuItem onClick={() => onClose(others)}>
          <HugeiconsIcon icon={CancelSquareIcon} strokeWidth={1.5} />
          Close others
        </DropdownMenuItem>
      ) : null}
      {right.length ? (
        <DropdownMenuItem onClick={() => onClose(right)}>
          <HugeiconsIcon icon={ArrowRightDoubleIcon} strokeWidth={1.5} />
          Close to the right
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={() => onClose([...state.tabs.tabs])}>
        <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.5} />
        Close all
      </DropdownMenuItem>
      {isNew ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => favoriteActions.toggle({ kind: "chat", id, name: chat?.title ?? "Chat" }, starred)}>
            <HugeiconsIcon icon={starred ? StarOffIcon : StarIcon} strokeWidth={1.5} />
            {starred ? "Remove from Favorites" : "Add to Favorites"}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => copyChatLink(workspace.slug, { id, title: chat?.title ?? null })}>
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
            Copy link
          </DropdownMenuItem>
          {canRename ? (
            <DropdownMenuItem
              onClick={() => {
                onActivate(id);
                // Once its header is on screen.
                requestAnimationFrame(() => requestAnimationFrame(() => requestChatRename(id)));
              }}
            >
              <HugeiconsIcon icon={Edit02Icon} strokeWidth={1.5} />
              Rename
            </DropdownMenuItem>
          ) : null}
          {chat ? (
            <>
              <DropdownMenuSeparator />
              <ChatMenuItems chat={chat} onAction={onAction} />
            </>
          ) : null}
        </>
      )}
    </>
  );
}
