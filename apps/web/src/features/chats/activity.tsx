import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute, Link, useNavigate, useParams, type AnyRoute } from "@tanstack/react-router";
import { Fragment, useEffect, useState } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import {
  SidebarContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@otterflo/ui/components/sidebar";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { IconBadge, PinBadgeGlyph } from "@otterflo/ui/components/icon-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { FilterIcon, HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ChatsActivityIcon } from "@otterflo/ui/lib/activity-icons";
import type { Chat } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, chatParam, idFromSlug } from "@/lib/links";
import { useStoredState } from "@/lib/local-storage";
import { defineActivity } from "@/shell/activity";
import { useOpenItem } from "@/shell/use-open-item";
import { standingText, withStandingLeads } from "@/features/swarms/standing-lead";
import { archivedChatsQuery, chatQuery, chatsListQuery, membersQuery } from "./api";
import { chatGroups, type ChatAction } from "./chat-actions";
import { ChatMenuItems, ChatRowMenu, useChatActions } from "./chat-menu";
import { ChatPanel } from "./chat-panel";
import { shortTimeAgo } from "./format";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { keepChatInHome } from "@/features/home/home-keeps";
import { NewRow, PinnedRows } from "@/features/side-panel/activity-side-panel";

/*
 * Chats (W04's chat on a page of its own): the person's chats in the side panel, pinned ones
 * first, with the halftone sea where an agent is at work, and "Waiting" in amber where one waits
 * for them. Each row has the chat's menu (Pin, Archive, Delete) on its … button and on a right
 * click; the filter shows the archived ones instead. The main view is the chat, wider, with ⌘.
 * and the approval keys answering page-wide.
 */

/** + New chat: the Chats page with no chat open, a new one. */
export const NEW_CHAT_TARGET = at.chats();

export type ChatsListFilter = "all" | "archived";
const isListFilter = (value: unknown): value is ChatsListFilter => value === "all" || value === "archived";

function ChatsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chat?: string };
  const openId = idFromSlug(params.chat);
  const [filter, setFilter] = useStoredState<ChatsListFilter>("otterflo.chats.filter", "all", isListFilter);
  const archivedView = filter === "archived";
  const all = useQuery({ ...chatsListQuery(workspace.id), enabled: !archivedView });
  const archived = useQuery({ ...archivedChatsQuery(workspace.id), enabled: archivedView });
  const chats = archivedView ? archived : all;
  const members = useQuery(membersQuery(workspace.id));
  // Deleting the open chat leaves a new one in its place.
  const actions = useChatActions(workspace.id, { onDeleted: (chatId) => (chatId === openId ? navigate(at.chats()) : undefined) });
  // W08's side panel: pinned chats, chats others shared with the person, then their own.
  const groups: Array<{ id: string; label: string | null; chats: Chat[] }> = archivedView
    ? [{ id: "archived", label: null, chats: chats.data ?? [] }]
    : withStandingLeads(chatGroups(chats.data ?? []));
  const creatorName = (chat: Chat) => members.data?.find((member) => member.userId === chat.createdBy)?.name ?? "";
  return (
    <>
      <SidePanelHeader menu={<RefreshMenuItem />}>
        {archivedView ? "Archived chats" : "Chats"}
        <span className="flex items-center">
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Show chats" />} />}>
                <HugeiconsIcon icon={FilterIcon} strokeWidth={1.5} />
              </TooltipTrigger>
              <TooltipContent>Show</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Show</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={filter} onValueChange={(value) => setFilter(value as ChatsListFilter)}>
                  <DropdownMenuRadioItem value="all" closeOnClick>
                    All chats
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="archived" closeOnClick>
                    Archived
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </SidePanelHeader>
      <SidebarContent className="px-2 pb-2">
        {/* + New chat, as every side panel's first row: the Chats page with a new chat. */}
        <PinnedRows className="px-0 pb-1">
          <NewRow label="New chat" selected={!openId && !archivedView} onOpen={() => void navigate(NEW_CHAT_TARGET)} />
        </PinnedRows>
        {chats.isLoading ? (
          <div className="flex flex-col gap-px" aria-busy="true" aria-label="Loading chats">
            {Array.from({ length: 5 }, (_, index) => (
              <SidebarMenuSkeleton key={index} showIcon />
            ))}
          </div>
        ) : chats.isError ? (
          <p className="px-1.5 pt-2 text-xs text-muted-foreground">Can't load your chats.</p>
        ) : (chats.data ?? []).length === 0 ? (
          <p className="px-1.5 pt-2 text-xs text-muted-foreground">
            {archivedView ? "No archived chats. Archive one from its menu to keep it out of your list." : "No chats yet. Ask an agent something to start one."}
          </p>
        ) : (
          groups.map((group) => (
            <Fragment key={group.id}>
              {group.label ? <SidebarGroupLabel>{group.label}</SidebarGroupLabel> : null}
              <SidebarMenu aria-label={group.label ?? (archivedView ? "Archived chats" : "Chats")}>
                {group.chats.map((chat) => (
                  <ChatRow
                    key={chat.id}
                    chat={chat}
                    active={chat.id === openId}
                    sharedBy={group.id === "shared" ? creatorName(chat) : undefined}
                    onAction={actions.run}
                  />
                ))}
              </SidebarMenu>
            </Fragment>
          ))
        )}
      </SidebarContent>
      {actions.dialog}
    </>
  );
}

/**
 * A chat in the list; one shared with the person shows who shared it (W08), unless an agent is at
 * work. With `onAction`, its menu is on a … button that shows on hover, and on a right click.
 */
export function ChatRow({
  chat,
  active,
  sharedBy,
  onAction,
}: {
  chat: Chat;
  active: boolean;
  sharedBy?: string;
  onAction?: (action: ChatAction, chat: Chat) => void;
}) {
  const run = chat.activeRun;
  const waiting = run?.status === "waiting_approval";
  // A lead that stays: its state, "Waiting on 2 of 5", "Needs you", "Working" or "Idle" (features/swarms).
  const standing = standingText(chat);
  const [menuOpen, setMenuOpen] = useState(false);
  // The … button sits where the time is: the time steps aside while it shows.
  const covered = onAction ? cn("group-hover/menu-item:invisible group-focus-within/menu-item:invisible", menuOpen && "invisible") : undefined;
  const row = (
    <>
      <SidebarMenuButton
        isActive={active}
        render={<Link {...at.chat(chat)} />}
        className="[--icon-badge-ring:var(--sidebar)] hover:[--icon-badge-ring:var(--sidebar-accent)] data-active:[--icon-badge-ring:var(--tint)]"
      >
        {run ? (
          // An agent at work: the sea, also while it waits for the person ("Waiting", in amber, then
          // takes the time's place). Queued, it lies flat until the agent starts, as in the Running list.
          <HalftoneSea
            state={run.status === "queued" ? "done" : "working"}
            size="glyph"
            label={waiting ? "An agent is waiting for you" : run.status === "queued" ? "Queued" : "An agent is working"}
          />
        ) : sharedBy !== undefined ? (
          <Avatar size="2xs" className="mx-px" aria-label={sharedBy ? `Shared by ${sharedBy}` : "Shared with you"}>
            <AvatarFallback>{sharedBy ? initials(sharedBy) : "?"}</AvatarFallback>
          </Avatar>
        ) : chat.pinned ? (
          // Pinned: a small pin on the chat icon's corner, its ring in the row's color.
          <IconBadge label="Pinned" badge={<PinBadgeGlyph className={cn("text-muted-foreground", active && "dark:text-foreground")} />}>
            <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
          </IconBadge>
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
        {standing ? (
          <span className={cn("shrink-0 pl-2 text-xs", standing === "Needs you" ? "font-medium text-warning" : "text-muted-foreground", covered)}>{standing}</span>
        ) : waiting ? (
          <span className={cn("shrink-0 pl-2 text-xs font-medium text-warning", covered)}>Waiting</span>
        ) : (
          <span className={cn("shrink-0 pl-2 text-xs text-muted-foreground tabular-nums", covered)}>{shortTimeAgo(chat.updatedAt)}</span>
        )}
      </SidebarMenuButton>
      {onAction ? (
        <ChatRowMenu
          chat={chat}
          onAction={onAction}
          onOpenChange={setMenuOpen}
          className="absolute top-[3px] right-1 opacity-0 group-hover/menu-item:opacity-100 group-focus-within/menu-item:opacity-100 aria-expanded:opacity-100"
        />
      ) : null}
    </>
  );
  if (!onAction) return <SidebarMenuItem>{row}</SidebarMenuItem>;
  return (
    <ContextMenu>
      <ContextMenuTrigger render={<SidebarMenuItem />}>{row}</ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ChatMenuItems chat={chat} onAction={onAction} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * The chat on its own page, `/w/{ws}/chats/{title}-{id}`. Files open beside the same chat in the
 * workbench. The address is read by its id; once the chat loads, an old or missing title in it is
 * put right in place (contracts/web-addresses.md).
 */
function ChatsMain() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const opener = useOpenItem();
  const params = useParams({ strict: false }) as { chat?: string };
  const chatId = idFromSlug(params.chat);
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId) });
  const canonical = chat.data && chat.data.id === chatId ? chatParam(chat.data) : null;
  // Home keeps what you open: the chat opens as a tab in Home's chat column too, in the background.
  const queryClient = useQueryClient();
  const { me } = useActiveWorkspace();
  useEffect(() => {
    if (!chatId) return;
    const running = new Set((queryClient.getQueryData<Chat[]>(chatsListQuery(workspace.id).queryKey) ?? []).filter((each) => each.activeRun).map((each) => each.id));
    keepChatInHome(me.user.id, workspace.id, chatId, running);
  }, [chatId, workspace.id]);
  useEffect(() => {
    if (canonical && params.chat !== canonical) void navigate({ ...at.chat(chat.data!), search: true, replace: true });
  }, [canonical, params.chat]);
  return (
    <ChatPanel
      where="chats"
      workspaceId={workspace.id}
      activeFile={null}
      chatId={chatId}
      setChatId={(id) => void (id ? navigate(at.chat({ id })) : navigate(at.chats()))}
      // A file opens in Files beside this chat; a design full width in Design (shell/open-item.ts).
      openFile={(nodeId) => opener.openNode(nodeId, { chat: chatId })}
    />
  );
}

export const chatsActivity = defineActivity({
  id: "chats",
  label: "Chats",
  icon: ChatsActivityIcon,
  path: "/chats",
  sidePanel: ChatsSidePanel,
  routes: (parent: AnyRoute) => {
    const chats = createRoute({ getParentRoute: () => parent, path: "/chats" });
    return [
      chats.addChildren([
        createRoute({ getParentRoute: () => chats, path: "/", component: ChatsMain }),
        // `{title}-{id}`, or the id alone (contracts/web-addresses.md).
        createRoute({ getParentRoute: () => chats, path: "$chat", component: ChatsMain }),
      ]),
    ];
  },
});
