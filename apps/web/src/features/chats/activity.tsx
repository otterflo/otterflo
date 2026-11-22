import { useQuery } from "@tanstack/react-query";
import { createRoute, Link, useNavigate, useParams, type AnyRoute } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import {
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarTitle,
} from "@otterflo/ui/components/sidebar";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, MessageCircleIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { defineActivity } from "@/shell/activity";
import { chatsListQuery } from "./api";
import { ChatPanel } from "./chat-panel";
import { shortTimeAgo } from "./format";

/*
 * Chats (W04's chat on a page of its own): the person's chats in the side panel, newest first,
 * with an orange spinner where an agent is at work and a dot where one waits for them. The main
 * view is the chat, wider, with ⌘. and the approval keys answering page-wide.
 */

function ChatsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chatId?: string };
  const chats = useQuery(chatsListQuery(workspace.id));
  return (
    <>
      <SidebarHeader>
        <SidebarTitle>
          Chats
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="New chat" onClick={() => void navigate({ to: "/chats" })} />}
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
        ) : (
          <SidebarMenu aria-label="Chats">
            {(chats.data ?? []).map((chat) => (
              <ChatRow key={chat.id} chat={chat} active={chat.id === params.chatId} />
            ))}
          </SidebarMenu>
        )}
      </SidebarContent>
    </>
  );
}

function ChatRow({ chat, active }: { chat: Chat; active: boolean }) {
  const run = chat.activeRun;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={active} render={<Link to="/chats/$chatId" params={{ chatId: chat.id }} />}>
        {run?.status === "waiting_approval" ? (
          <span className="flex size-4 shrink-0 items-center justify-center" aria-label="An agent is waiting for you">
            <span className="size-1.5 rounded-full bg-agent" />
          </span>
        ) : run ? (
          <span className="flex size-4 shrink-0 items-center justify-center">
            <Spinner className="size-3" />
          </span>
        ) : (
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate">{chat.title ?? "New chat"}</span>
        <span className="shrink-0 pl-2 text-xs text-muted-foreground tabular-nums">{shortTimeAgo(chat.updatedAt)}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** The chat on its own page. Files open beside the same chat in the workbench. */
function ChatsMain() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chatId?: string };
  const chatId = params.chatId ?? null;
  return (
    <ChatPanel
      where="chats"
      workspaceId={workspace.id}
      activeFile={null}
      chatId={chatId}
      setChatId={(id) => void (id ? navigate({ to: "/chats/$chatId", params: { chatId: id } }) : navigate({ to: "/chats" }))}
      openFile={(nodeId) => void navigate({ to: "/", search: { file: nodeId, ...(chatId ? { chat: chatId } : {}) } })}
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
        createRoute({ getParentRoute: () => chats, path: "$chatId", component: ChatsMain }),
      ]),
    ];
  },
});
