import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message, PostMessageInput } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { chatsApi } from "./api";
import { MessageQueue, type QueuedMessage } from "./queue";
import type { RunsStore } from "./runs-store";
import { titleFromMessage } from "./timeline";

/*
 * Sending a message: a new chat is made first (titled from the message), the message is posted
 * with the agent that should answer, and the run it starts is followed from its first event.
 */

export interface SendContext {
  workspaceId: string;
  queryClient: QueryClient;
  store: RunsStore;
  me: { userId: string; name: string };
  /** The agent's display name, for the run before its first event. */
  agentName: string;
}

export type SendInput = PostMessageInput & { agent: NonNullable<PostMessageInput["agent"]> };

/** Posts a message; makes the chat first when `chatId` is null. Returns the chat and the message. */
export async function postChatMessage(context: SendContext, chatId: string | null, input: SendInput): Promise<{ chatId: string; message: Message }> {
  const { workspaceId, queryClient, store } = context;
  let id = chatId;
  if (!id) {
    const chat = await chatsApi.createChat(workspaceId, titleFromMessage(input.content));
    id = chat.id;
    queryClient.setQueryData<Chat>(queryKeys.chat(chat.id), chat);
    queryClient.setQueryData<Message[]>(queryKeys.messages(chat.id), []);
    queryClient.setQueryData<Chat[]>(queryKeys.chats(workspaceId), (chats) => (chats ? [chat, ...chats] : chats));
  }
  const message = await chatsApi.postMessage(id, input);
  queryClient.setQueryData<Message[]>(queryKeys.messages(id), (messages) =>
    messages && !messages.some((item) => item.id === message.id) ? [...messages, message] : (messages ?? [message]),
  );
  if (message.runId) {
    store.seed(message.runId, {
      agent: { id: input.agent.id, name: context.agentName, harness: input.agent.id },
      startedBy: { userId: context.me.userId, name: context.me.name },
      kind: "chat",
      chatId: id,
      taskId: null,
      workspaceId,
    });
    store.follow(message.runId);
  }
  // The chat moves to the top of the list, with its new agent and run.
  void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: queryKeys.chat(id) });
  return { chatId: id, message };
}

/** Whether the API refused because a run is still going in the chat. */
export function isBusy(error: unknown): boolean {
  return isApiError(error, "conflict") || (isApiError(error) && error.status === 409);
}

const queues = new Map<string, MessageQueue>();

/** The workspace's queued messages, kept in this tab's session so a reload doesn't lose them. */
export function messageQueue(workspaceId: string): MessageQueue {
  let queue = queues.get(workspaceId);
  if (!queue) {
    const key = `otterflo.chats.queue.${workspaceId}`;
    queue = new MessageQueue({
      load: () => {
        try {
          const raw = globalThis.sessionStorage?.getItem(key);
          const parsed: unknown = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? (parsed as QueuedMessage[]) : [];
        } catch {
          return [];
        }
      },
      save: (messages) => {
        try {
          if (messages.length) globalThis.sessionStorage?.setItem(key, JSON.stringify(messages));
          else globalThis.sessionStorage?.removeItem(key);
        } catch {
          // Private windows and full storage: the queue lives for this page only.
        }
      },
    });
    queues.set(workspaceId, queue);
  }
  return queue;
}

/** Sends the message waiting in a chat, now that its run ended. A chat still busy keeps it. */
export async function flushQueued(context: SendContext, chatId: string): Promise<void> {
  const queue = messageQueue(context.workspaceId);
  const waiting: QueuedMessage | undefined = queue.take(chatId);
  if (!waiting) return;
  try {
    await postChatMessage(context, chatId, waiting.input);
  } catch (error) {
    // Still busy (another run started first): it waits for that one. Anything else waits for a retry.
    queue.restore(waiting, isBusy(error) ? undefined : error instanceof Error ? error.message : "Couldn't send it.");
  }
}
