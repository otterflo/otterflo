import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { Message } from "@/lib/api/types";
import { postOnce, wentAfterAll, type Doubt } from "@/lib/http/post-once";
import { chatHistory, chatKeys } from "./api";

/* A message goes out once: one whose answer got lost is looked for in its chat (lib/http/post-once.ts). */

interface Where {
  api: { listMessages(chatId: string): Promise<Message[]> };
  queryClient: QueryClient;
  me: { userId: string };
  chatId: string;
}

const keyOf = ({ chatId }: Where) => `chat.${chatId}`;

/** When the newest message this page knows of was written: 0 in an empty chat, null when they haven't loaded. */
function newestKnown({ queryClient, chatId }: Where): number | null {
  const pages = queryClient.getQueryData<InfiniteData<Message[]>>(chatKeys.messagePages(chatId));
  return pages ? Math.max(0, ...chatHistory(pages).map(({ createdAt }) => Date.parse(createdAt) || 0)) : null;
}

/** The person's own message with these words, written since. Throws when the chat can't be read. */
const findIn =
  ({ api, me, chatId }: Where) =>
  async ({ words, after }: Doubt): Promise<Message | null> =>
    (await api.listMessages(chatId)).findLast(({ role, author, content, createdAt }) => role === "user" && author.userId === me.userId && !author.agent && content.trim() === words && Date.parse(createdAt) > after) ?? null;

/** Sends a message with `post`, or finds the one that went out without an answer. */
export const sendOnce = (where: Where, content: string, post: () => Promise<Message>): Promise<Message> =>
  postOnce({ key: keyOf(where), words: content.trim(), after: newestKnown(where), post, find: findIn(where) });

/** A message the page was loaded again over that did go out, for the box that still has its words. */
export const sentAfterAll = (where: Where) => wentAfterAll(keyOf(where), findIn(where));
