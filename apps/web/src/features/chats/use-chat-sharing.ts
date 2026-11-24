import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { teamsQuery } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { applyRenamedChat, chatMembersQuery, chatsApi } from "./api";
import type { ChatRename } from "./chat-header";
import type { SharedChatView } from "./shared-chat";

/*
 * A chat's sharing as its panel needs it (W28 to W36): who's in it and who made it, whether it is
 * shared (people's lines then show names), who shared it with the reader, and renaming for its
 * creator, with "Saving" while it goes and a toast with Retry when it fails.
 */

/**
 * Saves a chat's new title (W33): on success the chat and its row in the list take it; on failure
 * nothing changes, so the chat keeps its old name (W36), and the error comes back for the toast.
 */
export async function saveChatTitle(
  queryClient: QueryClient,
  workspaceId: string,
  chatId: string,
  title: string | null,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    applyRenamedChat(queryClient, workspaceId, await chatsApi.renameChat(chatId, title));
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Whether a chat reads as shared: shared with the reader, or shared by them with anyone. */
export function isSharedChat(chat: Pick<Chat, "access" | "memberCount"> | null | undefined, members?: number): boolean {
  if (!chat) return false;
  if (chat.access && chat.access !== "owner") return true;
  return (chat.memberCount ?? 0) > 0 || (members ?? 0) > 0;
}

export function useChatSharing({
  chatId,
  chat,
  workspaceId,
  viewerId,
}: {
  chatId: string | null;
  chat: Chat | undefined;
  workspaceId: string;
  viewerId: string;
}) {
  const queryClient = useQueryClient();
  const members = useQuery({ ...chatMembersQuery(chatId ?? ""), enabled: Boolean(chatId && chat), retry: false });
  // Hidden parts name folders by their team's square (./hidden-line.tsx reads the teams from here).
  useQuery({ ...teamsQuery(workspaceId), staleTime: 60_000 });
  const access = chat?.access ?? "owner";
  const creator = members.data?.creator ?? null;
  const shared = isSharedChat(chat, members.data?.members.length);

  // The title on its way to the API, for this chat only ("" clears it). One rename at a time.
  const [saving, setSaving] = useState<{ chatId: string; title: string } | null>(null);
  const inFlight = useRef<string | null>(null);
  const save = useCallback(
    (title: string | null) => {
      if (!chatId || inFlight.current === chatId) return;
      inFlight.current = chatId;
      setSaving({ chatId, title: title ?? "" });
      const attempt = async () => {
        const saved = await saveChatTitle(queryClient, workspaceId, chatId, title);
        inFlight.current = null;
        setSaving((current) => (current && current.chatId === chatId ? null : current));
        // W36: it keeps its old name, and Retry sends the same title again.
        if (!saved.ok) toast.error("Couldn't rename the chat", { description: "It keeps its old name", action: { label: "Retry", onClick: () => save(title) } });
      };
      void attempt();
    },
    [chatId, queryClient, workspaceId],
  );

  const rename: ChatRename | null =
    chatId && chat && access === "owner" ? { saving: saving && saving.chatId === chatId ? saving.title : null, save } : null;

  const context = useMemo<SharedChatView>(
    () => ({ shared, viewerId, creator: creator ? { userId: creator.userId, name: creator.name } : null }),
    [shared, viewerId, creator],
  );

  return {
    members,
    creator,
    shared,
    /** "Shared by Priya", for everyone but the creator. */
    sharedBy: chat && access !== "owner" ? (creator?.name ?? null) : null,
    rename,
    context,
  };
}
