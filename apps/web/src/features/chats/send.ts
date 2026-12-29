import type { QueryClient } from "@tanstack/react-query";
import { personKey } from "@/lib/person-storage";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message, PostMessageInput } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { chatsApi, updateNewestMessages } from "./api";
import { MessageQueue, type QueuedMessage } from "./queue";
import { sendOnce } from "./send-once";
import type { RunState } from "./run-state";
import { isActiveRunStatus, type Run } from "./run-types";
import type { RunsStore } from "./runs-store";
import { latestRunId, titleFromMessage } from "./timeline";

/*
 * Sending a message: a new chat is made first (titled from the message), the message is posted
 * with the agent that should answer, and the run it starts is followed from its first event. One for
 * the chat's people (`answer: false`) names no agent and starts nothing.
 */

/** The chat endpoints sending uses; tests pass fakes. */
export interface SendApi {
  createChat(workspaceId: string, title?: string, options?: { focusId?: string | null }): Promise<Chat>;
  postMessage(chatId: string, input: PostMessageInput): Promise<Message>;
  listChats(workspaceId: string): Promise<Chat[]>;
  listMessages(chatId: string): Promise<Message[]>;
  getRun(runId: string): Promise<Run>;
}

export interface SendContext {
  workspaceId: string;
  queryClient: QueryClient;
  store: Pick<RunsStore, "seed" | "follow" | "getRun">;
  me: { userId: string; name: string };
  /** The agent's display name, for the run before its first event. */
  agentName: string;
  /** Default: the app's chat endpoints. */
  api?: SendApi;
  /** The focus (a teamspace's or a project's folder) a chat made here starts with (./focus-api.ts); left out for none. */
  focusId?: string | null;
}

export type SendInput = PostMessageInput & { agent: NonNullable<PostMessageInput["agent"]> };

/** A message for the people in the chat: it names no agent. */
export type PeopleInput = PostMessageInput & { answer: false; agent?: undefined };

/**
 * Posts a message; makes the chat first when `chatId` is null. Returns the chat and the message.
 * `onChatMade` hears of a chat made here before the message went out, so a refused message is sent
 * again to that chat, not to another new one.
 */
export async function postChatMessage(
  context: SendContext,
  chatId: string | null,
  input: SendInput | PeopleInput,
  onChatMade?: (chatId: string) => void,
): Promise<{ chatId: string; message: Message }> {
  const { workspaceId, queryClient, store } = context;
  const api = context.api ?? chatsApi;
  let id = chatId;
  if (!id) {
    const title = titleFromMessage(input.content);
    const chat = await (context.focusId ? api.createChat(workspaceId, title, { focusId: context.focusId }) : api.createChat(workspaceId, title));
    id = chat.id;
    queryClient.setQueryData<Chat>(queryKeys.chat(chat.id), chat);
    updateNewestMessages(queryClient, chat.id, () => []);
    queryClient.setQueryData<Chat[]>(queryKeys.chats(workspaceId), (chats) => (chats ? [chat, ...chats] : chats));
    onChatMade?.(chat.id);
  }
  const target = id;
  const message = await sendOnce({ api, queryClient, me: context.me, chatId: target }, input.content, () => api.postMessage(target, input));
  updateNewestMessages(queryClient, id, (messages) =>
    messages && !messages.some((item) => item.id === message.id) ? [...messages, message] : (messages ?? [message]),
  );
  if (message.runId && input.agent) {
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

/** The signed-in person's queued messages in a workspace, kept in this tab's session so a reload doesn't lose them. */
export function messageQueue(workspaceId: string): MessageQueue {
  const key = personKey(`otterflo.chats.queue.${workspaceId}`);
  let queue = queues.get(key);
  if (!queue) {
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
    queues.set(key, queue);
  }
  return queue;
}

/**
 * The run going in a chat, if the API can say: the chat list's `activeRun`, else the chat's
 * newest run when it is still active.
 */
export async function findRunningRun(context: SendContext, chatId: string): Promise<string | null> {
  const api = context.api ?? chatsApi;
  try {
    const chats = await api.listChats(context.workspaceId);
    context.queryClient.setQueryData<Chat[]>(queryKeys.chats(context.workspaceId), chats);
    const listed = chats.find((chat) => chat.id === chatId);
    if (listed?.activeRun) return listed.activeRun.id;
    // A server that lists `activeRun` and says none: nothing is running any more.
    if (listed && "activeRun" in listed) return null;
  } catch {
    // Fall back to the chat's messages.
  }
  try {
    const messages = await api.listMessages(chatId);
    updateNewestMessages(context.queryClient, chatId, () => messages);
    const runId = latestRunId(messages);
    if (!runId) return null;
    const run = await api.getRun(runId);
    return isActiveRunStatus(run.status) ? run.id : null;
  } catch {
    return null;
  }
}

/** Retries after a 409 with no run to wait on, backing off: 2 s, 4 s, … 30 s. */
export function retryDelay(attempts: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, attempts - 1));
}

const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleRetry(context: SendContext, chatId: string, attempts: number): void {
  const key = `${context.workspaceId}:${chatId}`;
  const pending = retryTimers.get(key);
  if (pending) clearTimeout(pending);
  retryTimers.set(
    key,
    setTimeout(() => {
      retryTimers.delete(key);
      void flushQueued(context, chatId);
    }, retryDelay(attempts)),
  );
}

/**
 * Sends the message waiting in a chat, now that its run ended. When the API answers 409 (another
 * run went first), the message waits for that run to end: its events (`ended`) send it again. If
 * no running run can be found, it tries again later, backing off, never in a loop.
 */
export async function flushQueued(context: SendContext, chatId: string): Promise<void> {
  const queue = messageQueue(context.workspaceId);
  const waiting: QueuedMessage | undefined = queue.take(chatId);
  if (!waiting) return;
  try {
    await postChatMessage(context, chatId, waiting.input);
  } catch (error) {
    if (!isBusy(error)) {
      queue.restore(waiting, { error: error instanceof Error ? error.message : "Couldn't send it." });
      return;
    }
    const attempts = (waiting.attempts ?? 0) + 1;
    const runId = await findRunningRun(context, chatId);
    queue.restore(waiting, { attempts, waitFor: runId });
    const running: RunState | null = runId ? context.store.getRun(runId) : null;
    if (runId && !running?.ended) {
      // Its end sends the message (the runs store tells the chat when a run ends).
      context.store.follow(runId);
    } else {
      scheduleRetry(context, chatId, attempts);
    }
  }
}
