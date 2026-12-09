import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMemo } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, ArrowUp01Icon, ArrowUpRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug } from "@/lib/links";
import { isNumber, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { ActivitySidePanel, NewRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { ChatRow } from "@/features/side-panel/chat-row";
import { MoreRow } from "@/features/side-panel/chats-section";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { standingText } from "@/features/swarms/standing-lead";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { archivedChatsQuery, chatsListQuery, membersQuery } from "./api";
import { useChatActions } from "./chat-menu";
import { chatTabsStore, isUnread, useChatTabs } from "./chat-tabs";
import { archivedChats, chatsPanelGroups, MORE_RECENT_CHATS, pagedChats } from "./panel-groups";

/** + New chat: the Chats page with no chat open, a new one. */
export const NEW_CHAT_TARGET = at.chats();

/**
 * Chats' side panel (W08; 2026-12-08 on the frame every activity has): + New chat pinned, then
 * Pinned, Recent (Show more and Show less, as on Home), Shared with you and Archived (folded until
 * opened), each section folded and moved like Home's. The rows are Home's Chats rows: the time at
 * the right edge, the halftone sea while an agent works, a dot for something new. A chat opens
 * here, in Chats. Chats carry no teamspace, so there is no Teamspaces section.
 */
export function ChatsSidePanel() {
  const navigate = useNavigate();
  const openId = useOpenChatId();
  return (
    <ActivitySidePanel
      activity="chats"
      title={<span className="truncate">Chats</span>}
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
          <DropdownMenuItem onClick={() => void navigate(at.chats())}>
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
            Open Chats page
          </DropdownMenuItem>
        </>
      )}
      pinned={
        <PinnedRows>
          <NewRow label="New chat" selected={!openId} onOpen={() => void navigate(NEW_CHAT_TARGET)} />
        </PinnedRows>
      }
      sections={CHATS_SECTIONS}
    />
  );
}

function useOpenChatId(): string | null {
  const params = useParams({ strict: false }) as { chat?: string };
  return idFromSlug(params.chat);
}

function useGroups() {
  const { workspace } = useActiveWorkspace();
  const chats = useQuery(chatsListQuery(workspace.id));
  return { ...useMemo(() => chatsPanelGroups(chats.data ?? []), [chats.data]), loaded: chats.isSuccess };
}

/** Chats' rows: Home's Chats row, opening the chat here; ⌘-click keeps it in a tab on Home, behind. */
function ChatList({ chats, label, footer }: { chats: readonly Chat[]; label: string; footer?: React.ReactNode }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const openId = useOpenChatId();
  const tabs = useChatTabs(me.user.id, workspace.id);
  const members = useQuery(membersQuery(workspace.id));
  // Deleting the open chat leaves a new one in its place.
  const actions = useChatActions(workspace.id, { onDeleted: (chatId) => (chatId === openId ? navigate(at.chats()) : undefined) });
  const sharer = (chat: Chat) => (chat.access && chat.access !== "owner" ? members.data?.find((member) => member.userId === chat.createdBy)?.name : undefined);
  return (
    <>
      <ul aria-label={label} className="flex flex-col gap-px px-2">
        {chats.map((chat) => {
          const by = sharer(chat);
          return (
            <ChatRow
              key={chat.id}
              chat={chat}
              selected={chat.id === openId}
              meta={standingText(chat)}
              unread={chat.id !== openId && isUnread(tabs, chat.id, chat.updatedAt)}
              title={by ? `${chat.title ?? "New chat"} · shared by ${by}` : undefined}
              onOpen={() => void navigate(at.chat(chat))}
              onOpenBehind={() => chatTabsStore(me.user.id, workspace.id).open(chat.id, { background: true })}
              onKeep={() => chatTabsStore(me.user.id, workspace.id).keep(chat.id)}
              onAction={actions.run}
            />
          );
        })}
        {footer}
      </ul>
      {actions.dialog}
    </>
  );
}

function PinnedChats() {
  return <ChatList label="Pinned chats" chats={useGroups().pinned} />;
}

function RecentChats() {
  const { workspace } = useActiveWorkspace();
  const groups = useGroups();
  const [extra, setExtra] = useStoredState(personKey(`otterflo.chats.${workspace.id}.recent-more`), 0, isNumber);
  const { shown, more } = pagedChats(groups.recent, extra);
  if (groups.loaded && groups.recent.length === 0) return <p className="px-3.5 py-1 text-sm text-muted-foreground/60">No chats yet. Ask an agent something to start one.</p>;
  return (
    <ChatList
      label="Recent chats"
      chats={shown}
      footer={
        <>
          {more ? <MoreRow label="Show more" icon={ArrowDown01Icon} onClick={() => setExtra((value) => value + MORE_RECENT_CHATS)} /> : null}
          {extra > 0 ? <MoreRow label="Show less" icon={ArrowUp01Icon} onClick={() => setExtra(0)} /> : null}
        </>
      }
    />
  );
}

function SharedChats() {
  return <ChatList label="Chats shared with you" chats={useGroups().shared} />;
}

/** Archived: loads when opened. */
function ArchivedChats() {
  const { workspace } = useActiveWorkspace();
  const archived = useQuery(archivedChatsQuery(workspace.id));
  const chats = useMemo(() => archivedChats(archived.data ?? []), [archived.data]);
  if (archived.isSuccess && chats.length === 0) {
    return <p className="px-3.5 py-1 text-sm text-muted-foreground/60">Nothing archived. Archive a chat from its menu to keep it out of your list.</p>;
  }
  return <ChatList label="Archived chats" chats={chats} />;
}

const newest = (chats: readonly Chat[]) => chats.reduce<number | null>((latest, chat) => Math.max(latest ?? 0, Date.parse(chat.updatedAt) || 0), null);

const CHATS_SECTIONS: readonly SidePanelSection[] = [
  { id: "pinned", label: "Pinned", Body: PinnedChats, useVisible: () => useGroups().pinned.length > 0, useLatest: () => newest(useGroups().pinned) },
  { id: "recent", label: "Recent", Body: RecentChats, useLatest: () => newest(useGroups().recent) },
  { id: "shared", label: "Shared with you", Body: SharedChats, useVisible: () => useGroups().shared.length > 0, useLatest: () => newest(useGroups().shared) },
  { id: "archived", label: "Archived", Body: ArchivedChats, defaultCollapsed: true },
];
