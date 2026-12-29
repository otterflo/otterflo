import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Chat } from "@/lib/api/types";
import { chatsListQuery } from "../api";
import { recentChatsStore } from "../recent-chats";
import { useChatInView } from "./use-chat-beside";

/*
 * Keeps what this browser remembers of the chats (../recent-chats.ts) in step with the list of
 * chats: which are still the person's alone, what they have seen of the one on screen, and which an
 * agent finished in while it wasn't.
 */
export function useWatchedChats(): Chat[] | undefined {
  const { me, workspace } = useActiveWorkspace();
  const recent = recentChatsStore(me.user.id, workspace.id);
  const chats = useQuery(chatsListQuery(workspace.id)).data;
  const inView = useChatInView();

  useEffect(() => {
    if (chats) recent.sync(chats);
  }, [chats, recent]);

  const updatedAt = chats?.find((chat) => chat.id === inView)?.updatedAt;
  useEffect(() => {
    if (inView && updatedAt) recent.see(inView, updatedAt);
  }, [inView, updatedAt, recent]);

  // A run that was going in the list and isn't any more ended.
  const working = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!chats) return;
    const before = working.current;
    working.current = new Set(chats.filter((chat) => chat.activeRun).map((chat) => chat.id));
    for (const id of before) if (!working.current.has(id) && id !== inView && chats.some((chat) => chat.id === id)) recent.news(id);
  }, [chats]);
  // Another workspace's chats are other chats.
  useEffect(() => () => void (working.current = new Set()), [workspace.id]);

  return chats;
}
