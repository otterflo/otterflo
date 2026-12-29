import { useQuery, useQueryClient } from "@tanstack/react-query";
import { chatQuery, chatsApi } from "@/features/chats/api";
import { api } from "@/lib/api";
import type { Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Author } from "@/lib/storage/types";

/** The chat a change was asked for in, and the message that asked. */
export interface Asked {
  chatId: string;
  /** What the chat is called. Null while it has no name. */
  chat: string | null;
  /** The message, on one line. Empty when it was only files. */
  words: string;
}

/**
 * What the reader asked for when an agent made a change for them. Null for a change by hand, by a routine
 * or for a task, for anyone else's (their chats are theirs), and for one that can't be read.
 */
export function useAsked(author: Pick<Author, "userId" | "runId"> | null): Asked | null {
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const runId = author?.userId === me.user.id ? (author.runId ?? null) : null;
  const { data } = useQuery({
    queryKey: ["changes", workspace.id, "asked", runId] as const,
    queryFn: async (): Promise<Asked | null> => {
      const { chatId, routineId } = await chatsApi.getRun(runId!);
      if (!chatId || routineId) return null;
      const [chat, messages] = await Promise.all([
        queryClient.fetchQuery({ ...chatQuery(chatId), staleTime: 60_000 }),
        api.request<Message[]>("GET", `/v1/chats/${encodeURIComponent(chatId)}/messages?${new URLSearchParams({ run: runId!, limit: "20" })}`),
      ]);
      const asking = messages.find(({ role, author: by }) => role === "user" && by.userId === me.user.id);
      return { chatId, chat: chat.title?.trim() || null, words: (asking?.content ?? "").replace(/\s+/g, " ").trim() };
    },
    enabled: runId !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });
  return data ?? null;
}
