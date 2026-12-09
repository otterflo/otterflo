import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute, useNavigate, useParams, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { ChatsActivityIcon } from "@otterflo/ui/lib/activity-icons";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, chatParam, idFromSlug } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { useOpenItem } from "@/shell/use-open-item";
import { keepChatInHome } from "@/features/home/home-keeps";
import { chatQuery, chatsListQuery } from "./api";
import { ChatPanel } from "./chat-panel";
import { ChatsSidePanel } from "./side-panel";

/*
 * Chats (W04's chat on a page of its own): the person's chats in the side panel (./side-panel.tsx:
 * Pinned, Recent, Shared with you, Archived, on the frame every activity has). The main view is the
 * chat, wider, with ⌘. and the approval keys answering page-wide.
 */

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
