import { useQuery } from "@tanstack/react-query";
import { createRoute, Link, useNavigate, useParams, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import {
  SidebarContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarTitle,
} from "@otterflo/ui/components/sidebar";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, MessageCircleIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, chatParam, idFromSlug } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { chatQuery, chatsListQuery, membersQuery } from "./api";
import { ChatPanel } from "./chat-panel";
import { shortTimeAgo } from "./format";

/*
 * Chats (W04's chat on a page of its own): the person's chats in the side panel, newest first,
 * with the halftone sea where an agent is at work, and "Waiting" in amber where one waits for them.
 * The main view is the chat, wider, with ⌘. and the approval keys answering page-wide.
 */

function ChatsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chat?: string };
  const openId = idFromSlug(params.chat);
  const chats = useQuery(chatsListQuery(workspace.id));
  const members = useQuery(membersQuery(workspace.id));
  // W08's side panel: chats others shared with the person, then their own.
  const shared = (chats.data ?? []).filter((chat) => chat.access && chat.access !== "owner");
  const own = (chats.data ?? []).filter((chat) => !chat.access || chat.access === "owner");
  const creatorName = (chat: Chat) => members.data?.find((member) => member.userId === chat.createdBy)?.name ?? "";
  return (
    <>
      <SidebarHeader>
        <SidebarTitle>
          Chats
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => void navigate(at.chats())} />}
            >
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>New chat</TooltipContent>
          </Tooltip>
        </SidebarTitle>
      </SidebarHeader>
      <SidebarContent className="px-2 pb-2">
        {chats.isLoading ? (
          <div className="flex flex-col gap-px" aria-busy="true" aria-label="Loading chats">
            {Array.from({ length: 5 }, (_, index) => (
              <SidebarMenuSkeleton key={index} showIcon />
            ))}
          </div>
        ) : chats.isError ? (
          <p className="px-1.5 pt-2 text-xs text-muted-foreground">Can't load your chats.</p>
        ) : (chats.data ?? []).length === 0 ? (
          <p className="px-1.5 pt-2 text-xs text-muted-foreground">No chats yet. Ask an agent something to start one.</p>
        ) : shared.length === 0 ? (
          <SidebarMenu aria-label="Chats">
            {own.map((chat) => (
              <ChatRow key={chat.id} chat={chat} active={chat.id === openId} />
            ))}
          </SidebarMenu>
        ) : (
          <>
            <SidebarGroupLabel>Shared with you</SidebarGroupLabel>
            <SidebarMenu aria-label="Shared with you">
              {shared.map((chat) => (
                <ChatRow key={chat.id} chat={chat} active={chat.id === openId} sharedBy={creatorName(chat)} />
              ))}
            </SidebarMenu>
            {own.length > 0 ? (
              <>
                <SidebarGroupLabel>Your chats</SidebarGroupLabel>
                <SidebarMenu aria-label="Your chats">
                  {own.map((chat) => (
                    <ChatRow key={chat.id} chat={chat} active={chat.id === openId} />
                  ))}
                </SidebarMenu>
              </>
            ) : null}
          </>
        )}
      </SidebarContent>
    </>
  );
}

/** A chat in the list; one shared with the person shows who shared it (W08), unless an agent is at work. */
export function ChatRow({ chat, active, sharedBy }: { chat: Chat; active: boolean; sharedBy?: string }) {
  const run = chat.activeRun;
  const waiting = run?.status === "waiting_approval";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={active} render={<Link {...at.chat(chat)} />}>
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
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
        {waiting ? (
          <span className="shrink-0 pl-2 text-xs font-medium text-warning">Waiting</span>
        ) : (
          <span className="shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{shortTimeAgo(chat.updatedAt)}</span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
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
  const params = useParams({ strict: false }) as { chat?: string };
  const chatId = idFromSlug(params.chat);
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId) });
  const canonical = chat.data && chat.data.id === chatId ? chatParam(chat.data) : null;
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
      openFile={(nodeId) => void navigate({ ...at.file({ id: nodeId }), search: chatId ? { chat: chatId } : {} })}
    />
  );
}

export const chatsActivity = defineActivity({
  id: "chats",
  label: "Chats",
  icon: MessageCircleIcon,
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
