import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { HugeiconsIcon, MessageMultiple01Icon, RemoveCircleIcon } from "@otterflo/ui/lib/icons";
import { useRunning } from "@/features/runs/use-running";
import { chatStands, type ChatRun } from "@/features/side-panel/chat-line";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { chatsListQuery } from "./api";
import { RECENT_SHOWN, showChat } from "./beside/moves";
import { chatName } from "./chat-actions";
import { hasNews, recentChatsStore, useRecentChats, type RecentChats } from "./recent-chats";

/*
 * The chats the person had open in this browser, in the menu of the chat's title: the last ones
 * first, each a click away, with the sea while an agent is on it and a dot when it has something
 * new. ⌃Tab goes through the same list.
 */

/** The recent chats the menu lists: those still in the person's list, but the one on screen. */
export function recentShown(state: RecentChats, chats: readonly Chat[], onScreen: string | null): Chat[] {
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  return state.chats.flatMap(({ id }) => (id === onScreen ? [] : (byId.get(id) ?? []))).slice(0, RECENT_SHOWN);
}

/**
 * The mark of an agent in a chat: the sea moves while it works, and while it waits for the person
 * reading. Still while it waits for somebody else or hasn't had its turn. Null without an agent.
 */
export function agentMark(chat: Pick<Chat, "id" | "activeRun">, running: readonly ChatRun[] | null, readerId: string): { moves: boolean; label: string } | null {
  const { working, queued, waitsFor } = chatStands(chat, running, readerId);
  if (working) return { moves: true, label: "An agent is working" };
  if (waitsFor === "you") return { moves: true, label: "An agent is waiting for you" };
  if (waitsFor) return { moves: false, label: `An agent is waiting for ${waitsFor.name}` };
  if (queued) return { moves: false, label: "Queued" };
  // For whom it waits is in the list of runs, which isn't here yet.
  return chat.activeRun ? { moves: false, label: "An agent is waiting" } : null;
}

export function RecentMenuItems({ chatId }: { chatId: string | null }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const state = useRecentChats(me.user.id, workspace.id);
  const chats = useQuery(chatsListQuery(workspace.id)).data ?? [];
  const running = useRunning();
  const recent = recentShown(state, chats, chatId);
  return (
    <DropdownMenuGroup>
      {recent.length ? <DropdownMenuLabel>Recent</DropdownMenuLabel> : null}
      {recent.map((chat) => {
        const mark = agentMark(chat, running.loaded ? running.rows : null, me.user.id);
        return (
          <DropdownMenuItem key={chat.id} onClick={() => showChat(chat.id, { focus: true })}>
            <ColorIcon name="chats" size={16} />
            <span className="min-w-0 flex-1 truncate" title={chatName(chat)}>
              {chatName(chat)}
            </span>
            {mark ? (
              <HalftoneSea state={mark.moves ? "working" : "done"} size="glyph" label={mark.label} />
            ) : hasNews(state, chat.id, chat.updatedAt, chatId) ? (
              <span role="img" aria-label="New in this chat" className="size-[7px] shrink-0 rounded-full bg-primary" />
            ) : null}
          </DropdownMenuItem>
        );
      })}
      {recent.length ? <DropdownMenuSeparator /> : null}
      <DropdownMenuItem onClick={() => void navigate(at.chats())}>
        <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} />
        All chats
      </DropdownMenuItem>
      {recent.length ? (
        <DropdownMenuItem onClick={() => recentChatsStore(me.user.id, workspace.id).clear(chatId)}>
          <HugeiconsIcon icon={RemoveCircleIcon} strokeWidth={1.5} />
          Clear recent
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  );
}
