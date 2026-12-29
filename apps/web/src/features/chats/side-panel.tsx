import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useMemo, useState, type ComponentProps } from "react";
import { DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { PanelHeading } from "@otterflo/ui/components/panel-row";
import type { Chat, Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isNumber, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { ActivitySidePanel, NewRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { chatTeamId } from "@/features/side-panel/chat-line";
import { ChatRows } from "@/features/side-panel/chat-rows";
import { MoreRows } from "@/features/side-panel/chats-section";
import { PanelError, PanelLoading, PanelNote } from "@/features/side-panel/panel-state";
import { usePanelOpen } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { archivedChatsQuery, chatsListQuery } from "./api";
import { NEW_CHAT } from "./beside/place";
import { usePlace } from "./beside/use-place";
import { chatWorkQuery } from "./chat-work";
import { archivedChats, chatDays, chatsOfTeam, chatsPanelGroups, pagedChats } from "./panel-groups";
import { useNow } from "./use-now";

/** + New chat: the Chats page with no chat open, a new one. */
export const NEW_CHAT_TARGET = at.chats();

/**
 * Chats' side panel: + New chat pinned, then Pinned, the person's chats under the names of their days
 * (Show more and Show less, as on Home), Shared with you, Archived (folded until opened), and Team
 * Folders, where each folder opens to its own chats. The sections fold and move like Home's. The rows
 * are Home's Chats rows, and in a chat with other people they say what someone else wrote last. A chat
 * opens here, in Chats.
 */
export function ChatsSidePanel() {
  const navigate = useNavigate();
  const { chat } = usePlace();
  return (
    <ActivitySidePanel
      activity="chats"
      title={<span className="truncate">Chats</span>}
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          <NewRow label="New chat" selected={chat === NEW_CHAT} onOpen={() => void navigate(NEW_CHAT_TARGET)} />
        </PinnedRows>
      }
      sections={CHATS_SECTIONS}
      sectionGap={DAY_GAP}
    />
  );
}

/** Days follow each other a little closer than the sections of other panels do. */
const DAY_GAP = 14;

function useGroups() {
  const { workspace } = useActiveWorkspace();
  const chats = useQuery(chatsListQuery(workspace.id));
  const groups = useMemo(() => chatsPanelGroups(chats.data ?? []), [chats.data]);
  return { ...groups, loaded: Boolean(chats.data), pending: chats.isPending, retry: () => void chats.refetch() };
}

/** Chats' rows: Home's, with what someone else wrote last. */
function ChatList(props: Omit<ComponentProps<typeof ChatRows>, "people">) {
  return <ChatRows {...props} people />;
}

/** A list that shows its first ten, then ten more at a time. */
function PagedChats({ chats, ...props }: ComponentProps<typeof ChatList>) {
  const [extra, setExtra] = useState(0);
  const { shown, more } = pagedChats(chats, extra);
  return (
    <ChatList {...props} chats={shown}>
      <MoreRows more={more} extra={extra} onExtra={setExtra} />
    </ChatList>
  );
}

function PinnedChats() {
  // The section's name says it, so the rows need no pin.
  return <ChatList label="Pinned chats" chats={useGroups().pinned} pins={false} />;
}

/** The person's own chats by day, as many as they asked to see. */
function useRecentDays() {
  const { workspace } = useActiveWorkspace();
  const { recent, ...groups } = useGroups();
  const now = useNow(60_000);
  const [extra, setExtra] = useStoredState(personKey(`otterflo.chats.${workspace.id}.recent-more`), 0, isNumber);
  const { shown, more } = pagedChats(recent, extra);
  return { ...groups, days: chatDays(shown, new Date(now)), more, extra, setExtra };
}

function RecentChats() {
  const { days, more, extra, setExtra, loaded, pending, retry } = useRecentDays();
  if (pending) return <PanelLoading rows={6} tall label="Loading your chats" />;
  if (!loaded) return <PanelError what="your chats" onRetry={retry} />;
  if (days.length === 0) return <PanelNote>No chats yet. Ask an agent something to start one.</PanelNote>;
  return days.map((day, index) => (
    <Fragment key={day.title}>
      {/* The first day's name is the section's. */}
      {index > 0 ? (
        <PanelHeading as="h4" className="mx-2" style={{ paddingTop: DAY_GAP }}>
          {day.title}
        </PanelHeading>
      ) : null}
      <ChatList label={day.title === "Earlier" ? "Earlier chats" : `Chats from ${day.title}`} chats={day.chats} now={day.now}>
        {index === days.length - 1 ? <MoreRows more={more} extra={extra} onExtra={setExtra} /> : null}
      </ChatList>
    </Fragment>
  ));
}

function SharedChats() {
  return <PagedChats label="Chats shared with you" chats={useGroups().shared} />;
}

function useArchived() {
  const { workspace } = useActiveWorkspace();
  const archived = useQuery(archivedChatsQuery(workspace.id));
  return { chats: useMemo(() => archivedChats(archived.data ?? []), [archived.data]), failed: archived.isError && !archived.data, retry: () => void archived.refetch() };
}

function ArchivedChats() {
  const { chats, failed, retry } = useArchived();
  return failed ? <PanelError what="your archived chats" onRetry={retry} /> : <PagedChats label="Archived chats" chats={chats} />;
}

const NONE_OPEN: readonly string[] = [];

/** Each team folder, closed at first. Open, it holds the chats about something in it, wherever else they are listed. */
function ChatsByTeam() {
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = usePanelOpen("chats", workspace.id, NONE_OPEN);
  return <TeamFolders open={open} onToggle={setOpen} rows={(team) => <TeamChats team={team} />} />;
}

function TeamChats({ team }: { team: Team }) {
  const { workspace } = useActiveWorkspace();
  const list = useQuery(chatsListQuery(workspace.id));
  const work = useQuery(chatWorkQuery(workspace.id));
  const chats = useMemo(() => chatsOfTeam(list.data ?? [], team.id, (chat) => chatTeamId(chat, work.data?.[chat.id])), [list.data, work.data, team.id]);
  // Until it is known what the chats are about, some of the folder's are missing.
  if (list.isPending || work.isPending) return <PanelLoading rows={2} tall boxed label={`Loading the chats of ${team.name}`} />;
  if (!list.data || !work.data) return <PanelError boxed what={`the chats of ${team.name}`} onRetry={() => void Promise.all([list.refetch(), work.refetch()])} />;
  if (chats.length === 0) return <PanelNote boxed>No chats yet</PanelNote>;
  return <PagedChats boxed label={`Chats of ${team.name}`} chats={chats} />;
}

const newest = (chats: readonly Chat[]) => chats.reduce<number | null>((latest, chat) => Math.max(latest ?? 0, Date.parse(chat.updatedAt) || 0), null);

const CHATS_SECTIONS: readonly SidePanelSection[] = [
  { id: "pinned", label: "Pinned", Body: PinnedChats, useVisible: () => useGroups().pinned.length > 0, useLatest: () => newest(useGroups().pinned) },
  {
    id: "recent",
    label: "Recent",
    // Open, it starts with its first day. Folded, that name would say too little.
    useLabel: (collapsed) => {
      const first = useRecentDays().days[0]?.title;
      return collapsed || !first ? "Recent" : first;
    },
    Body: RecentChats,
    // Someone whose chats are all pinned or shared needs no word about having none.
    useVisible: () => {
      const { pinned, recent, shared, loaded } = useGroups();
      return !loaded || recent.length > 0 || pinned.length + shared.length === 0;
    },
    useLatest: () => newest(useGroups().recent),
  },
  { id: "shared", label: "Shared with you", Body: SharedChats, useVisible: () => useGroups().shared.length > 0, useLatest: () => newest(useGroups().shared) },
  {
    id: "archived",
    label: "Archived",
    Body: ArchivedChats,
    defaultCollapsed: true,
    useVisible: () => {
      const { chats, failed } = useArchived();
      return failed || chats.length > 0;
    },
  },
  { id: "teamspaces", label: "Team Folders", Body: ChatsByTeam, useVisible: useHasTeamFolders },
];
