import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useRunStopConfirm } from "@/features/swarms/stop-confirm";
import { chatHistory, chatQuery, chatsApi, messagePagesQuery, updateNewestMessages } from "./api";
import { errorText } from "./format";
import { shownRefusal } from "./no-access-view";
import type { QueuedMessage } from "./queue";
import { deliveriesChanged, waitingMessages } from "./run-messages";
import { canStopRun, isRunActive, stopBlock, whoCanStop, type RunState, type StopBlock } from "./run-state";
import { messageQueue } from "./send";
import { chatRunId } from "./timeline";
import { useChatSharing, type ChatSharing } from "./use-chat-sharing";
import { useRun, useRunsStore } from "./use-runs";

/*
 * A chat, for whatever shows it: the chat and its messages, the run it follows and stopping that
 * run, who it is shared with, and its messages that wait for the agent. What answers in it, and
 * sending, belong to the message box (./use-chat-composer.ts).
 */

/** A chat's messages as they load, a page at a time from the newest. */
export interface ChatPaging {
  loading: boolean;
  /** Older messages wait to be asked for (`loadEarlier`). */
  hasEarlier: boolean;
  loadingEarlier: boolean;
  loadEarlier: () => void;
  /** Why the messages couldn't be loaded; null while they can. */
  failed: string | null;
}

export interface OpenChat {
  /** Null: a chat that doesn't exist yet. */
  chatId: string | null;
  /** The chat, once it loaded. */
  chat: Chat | undefined;
  /** Why the person can't open it, kept on screen while the chat is asked for again. */
  refusal: { error: unknown } | null;
  /**
   * The workspace it is in, when that isn't this one: somebody who is in both can have the one's chat
   * in an address of the other. Nothing of it shows here, as while it loads (./chat-panel.tsx puts the
   * address right).
   */
  elsewhere: string | null;
  /** The person made it: they share, rename and focus it. True until the chat says otherwise. */
  owns: boolean;
  /** Shared with the person to view: they can't reply. */
  readOnly: boolean;
  /** The messages loaded so far, oldest first. */
  history: Message[];
  paging: ChatPaging;
  /** The newest run, which Stop, the approval keys and the queue follow, and what it has done. */
  latest: string | null;
  run: RunState;
  /** An agent is at work in the chat. */
  running: boolean;
  /** Stops the run. A lead's asks first, in `stopDialog`, which the screen showing the chat renders. */
  stop: () => void;
  stopDialog: ReactNode;
  /** Why the person can't stop the run, and who can; null when they can. */
  stopDisabledReason: string | null;
  stopBlockedBy: StopBlock | null;
  /** Who's in the chat, who made it, renaming (./use-chat-sharing.ts). */
  sharing: ChatSharing;
  /** Sent while an agent works, until it has them (./run-messages.ts); `removing` holds the ids on their way out. */
  waiting: Message[];
  removing: ReadonlySet<string>;
  removeWaiting: (message: Message) => Promise<void>;
  /** The message that waits here for a run started somewhere else to end (./queue.ts). The message box sends it. */
  queued: QueuedMessage | undefined;
  /** Every message that waits so, the next one first. */
  queue: readonly QueuedMessage[];
  /** Takes back the next one, or this one of them. */
  removeQueued: (message?: QueuedMessage) => void;
}

/** The chat `chatId`; null answers at once, with no messages and no run, and asks the API for nothing. */
export function useOpenChat(workspaceId: string, chatId: string | null): OpenChat {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const store = useRunsStore();
  const queue = messageQueue(workspaceId);

  const chat = useQuery({
    ...chatQuery(chatId ?? ""),
    enabled: Boolean(chatId),
    retry: false,
    // A chat the person can't open asks again now and then, so an approved request opens it (W46).
    refetchInterval: (query) => (isApiError(query.state.error) && query.state.error.status === 403 ? 15_000 : false),
  });
  // The last refusal, kept on screen while the chat is asked for again (./no-access-view.ts).
  const [lastRefusal, setLastRefusal] = useState<{ chatId: string; error: unknown } | null>(null);
  if (chatId && chat.isError && (lastRefusal?.chatId !== chatId || lastRefusal.error !== chat.error)) {
    setLastRefusal({ chatId, error: chat.error });
  }
  const refusal = shownRefusal(chat, chatId, lastRefusal);
  const elsewhere = chat.data && chat.data.workspaceId !== workspaceId ? chat.data.workspaceId : null;
  const found = elsewhere ? undefined : chat.data;
  const messages = useInfiniteQuery({ ...messagePagesQuery(chatId ?? ""), enabled: Boolean(chatId) && !refusal && !elsewhere, retry: false });

  // The newest run: Stop, the approval keys and the queue follow it.
  const history = useMemo(() => (elsewhere ? [] : chatHistory(messages.data)), [elsewhere, messages.data]);
  const latest = chatRunId(history, found);
  const run = useRun(latest, { follow: true });
  const running = isRunActive(run);
  // Members a chat is shared with see someone else's run but can't stop it (403): Stop is off,
  // and says who can stop it, the chat's creator among them.
  const stoppable = canStopRun(run, { viewerId: me.user.id, chatAccess: found?.access, role: workspace.role });
  // Who's in the chat, who made it, renaming (./use-chat-sharing.ts).
  const sharing = useChatSharing({ chatId, chat: found, workspaceId, viewerId: me.user.id });

  useSyncExternalStore(queue.subscribe, queue.getVersion, queue.getVersion);
  const queued = queue.get(chatId);

  // Messages sent while the agent works (./run-messages.ts): at the bottom until it has them. The
  // run's events say when one is taken, delivered or taken back: the chat reads its messages again.
  const waiting = useMemo(() => waitingMessages(history), [history]);
  const deliveries = useRef(run.deliveries);
  useEffect(() => {
    if (!chatId || !deliveriesChanged(deliveries.current, run.deliveries)) return;
    deliveries.current = run.deliveries;
    void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
  }, [chatId, run.deliveries, queryClient]);
  // A run that ends with messages still waiting: the API sends them on as the chat's next message,
  // which starts the next run, just after the run's last event. Read the chat again then.
  const waitingAtEnd = run.ended && waiting.length > 0;
  useEffect(() => {
    if (!chatId || !waitingAtEnd) return;
    const again = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
    };
    again();
    const timer = setTimeout(again, 2_000);
    return () => clearTimeout(timer);
  }, [chatId, waitingAtEnd, latest, queryClient]);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const removeWaiting = async (message: Message) => {
    setRemoving((ids) => new Set(ids).add(message.id));
    try {
      await chatsApi.removeQueuedMessage(message.chatId, message.id);
      updateNewestMessages(queryClient, message.chatId, (messages) => (messages ?? []).filter((item) => item.id !== message.id));
    } catch (error) {
      // 409: the agent has it already. Either way, the chat as the server has it now.
      toast.error(isApiError(error) && error.status === 409 ? "The agent has it already" : "Couldn't take it back", { description: errorText(error) });
    } finally {
      setRemoving((ids) => {
        const next = new Set(ids);
        next.delete(message.id);
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(message.chatId) });
    }
  };

  // A lead's Stop stops the agents it started too, so it asks first, listing them (features/swarms).
  const stopAgents = useRunStopConfirm(run);
  const stop = () => {
    if (!latest) return;
    stopAgents.request(() => store.stop(latest).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: errorText(error) })));
  };

  return {
    chatId,
    chat: found,
    refusal,
    elsewhere,
    owns: (found?.access ?? "owner") === "owner",
    readOnly: found?.access === "view",
    history,
    paging: {
      loading: messages.isLoading || elsewhere !== null,
      hasEarlier: messages.hasNextPage,
      loadingEarlier: messages.isFetchingNextPage,
      loadEarlier: () => void messages.fetchNextPage(),
      failed: messages.isError ? errorText(messages.error) : null,
    },
    latest,
    run,
    running,
    stop,
    stopDialog: stopAgents.dialog,
    stopDisabledReason: stoppable ? null : whoCanStop(run.run?.startedBy.name, sharing.members?.creator.name),
    stopBlockedBy: stoppable ? null : stopBlock(run.run?.startedBy, sharing.members?.creator),
    sharing,
    waiting,
    removing,
    removeWaiting,
    queued,
    queue: queue.list(chatId),
    removeQueued: (message = queued) => {
      if (message) queue.remove(message.chatId, message);
    },
  };
}
