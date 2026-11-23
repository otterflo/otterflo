import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, LockKeyIcon, MessageMultiple01Icon } from "@otterflo/ui/lib/icons";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import type { Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, nodeAtPath } from "@/lib/tree/tree-state";
import type { ChatPanelProps } from "@/shell/slots";
import { agentDisplayName } from "@/lib/agents";
import { FileIcon } from "@/features/files/file-icon";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { chatCreatorFromError, chatHistory, chatMembersQuery, chatQuery, messagePagesQuery } from "./api";
import { canAllow } from "./approval-text";
import { ChatHeader } from "./chat-header";
import { ChatMarkdown } from "./chat-markdown";
import { HiddenLine } from "./hidden-line";
import { Composer, type ComposerSubmit } from "./composer";
import { firstName } from "./format";
import { approvalKeyDecision } from "./keys";
import { chatAgents, modelChoices, pickAgent } from "./picker";
import { canStopRun, isRunActive, pendingApprovalFor, whoCanStop } from "./run-state";
import { RunView } from "./run-view";
import { flushQueued, isBusy, messageQueue, postChatMessage, type SendContext, type SendInput } from "./send";
import { ShareDialog } from "./share-dialog";
import { chatRunId, chatTimeline, titleFromMessage } from "./timeline";
import { useRun, useRunsStore } from "./use-runs";

/*
 * The chat (W04 to W07): the files workbench's chat column (the `chatPanel` slot) and the Chats
 * page's main view. The header, the history with each run as it happens, and the composer.
 */

const isString = (value: unknown): value is string => typeof value === "string";
const isModelMemory = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every(isString);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}

export function ChatPanel({
  workspaceId,
  activeFile,
  openFile,
  chatId,
  setChatId,
  where = "files",
}: ChatPanelProps & {
  /** Beside the files (the workbench's column) or on the Chats page, wider and with a page scope. */
  where?: "files" | "chats";
}) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const store = useRunsStore();
  const tree = useTreeState();
  const platform = useKbdPlatform();
  const queue = messageQueue(workspaceId);

  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId), retry: false });
  const messages = useInfiniteQuery({ ...messagePagesQuery(chatId ?? ""), enabled: Boolean(chatId) && !chat.isError, retry: false });
  // Shared with the settings screens (the same queries); coding agents come and go as workers
  // report their images, so a minute's staleness is fine.
  const settings = useQuery({ ...agentSettingsQuery(workspaceId), staleTime: 60_000 });
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const providers = useQuery({ ...modelProvidersQuery(workspaceId), staleTime: 60_000, retry: false });

  // The agent and model: picked here, else the chat's, else the last one used, else the default.
  const agents = useMemo(() => chatAgents(agentList.data), [agentList.data]);
  const [picked, setPicked] = useState<{ chatId: string | null; agentId: string } | null>(null);
  const [lastAgent, setLastAgent] = useStoredState<string | null>(
    `otterflo.chats.agent.${workspaceId}`,
    null,
    (value): value is string | null => value === null || isString(value),
  );
  const pickedHere = picked && picked.chatId === chatId ? picked.agentId : null;
  const agent = pickAgent(agents, [pickedHere, chat.data?.agentId, chatId ? null : lastAgent, settings.data?.defaultAgent]);
  const agentName = agent ? agentDisplayName(agent) : "the agent";
  const models = useMemo(() => modelChoices(agent, providers.data, settings.data?.defaultModel), [agent, providers.data, settings.data]);
  const [modelMemory, setModelMemory] = useStoredState<Record<string, string>>(`otterflo.chats.models.${workspaceId}`, {}, isModelMemory);
  const model = (agent && models.find((choice) => choice.key === modelMemory[agent.id])) || models[0] || null;

  // The newest run: Stop, the approval keys and the queue follow it.
  const history = useMemo(() => chatHistory(messages.data), [messages.data]);
  const latest = chatRunId(history, chat.data);
  const run = useRun(latest, { follow: true });
  const running = isRunActive(run);
  // Members a chat is shared with see someone else's run but can't stop it (403): Stop is off,
  // and says who can stop it, the chat's creator among them.
  const stoppable = canStopRun(run, { viewerId: me.user.id, chatAccess: chat.data?.access, role: workspace.role });
  const chatMembers = useQuery({ ...chatMembersQuery(chatId ?? ""), enabled: Boolean(chatId) && !stoppable, retry: false });
  const myApproval = pendingApprovalFor(run, me.user.id);
  const [denyingId, setDenyingId] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  useSyncExternalStore(queue.subscribe, queue.getVersion);
  const queued = queue.get(chatId);

  const sendContext: SendContext = { workspaceId, queryClient, store, me: { userId: me.user.id, name: me.user.name }, agentName };
  const sendContextRef = useRef(sendContext);
  sendContextRef.current = sendContext;

  // A message queued behind a run that ended without this tab hearing it (a reload) goes out now.
  // After a 409 it waits for the run that was going: following that run makes its end send the
  // message (the runs store's `ended`), so nothing here retries, let alone in a loop.
  useEffect(() => {
    if (!chatId || !queued || queued.error) return;
    if ((queued.attempts ?? 0) === 0) {
      if (run.ended) void flushQueued(sendContextRef.current, chatId);
      return;
    }
    if (queued.waitFor && !store.getRun(queued.waitFor).ended) store.follow(queued.waitFor);
  }, [chatId, queued, run.ended, store]);

  // Another chat: nothing half-done carries over.
  useEffect(() => setDenyingId(null), [chatId]);

  const send = async ({ content, attachments }: ComposerSubmit) => {
    if (!agent) {
      toast.error("No agent can answer here yet", { description: "An owner or admin can set one up in Settings." });
      throw new Error("No agent");
    }
    const input: SendInput = {
      content,
      attachments: attachments.map((nodeId) => ({ nodeId })),
      agent: { id: agent.id, ...(model ? { model: model.model } : {}) },
    };
    if (chatId && running) {
      queue.add({ chatId, input });
      return;
    }
    try {
      const result = await postChatMessage(sendContext, chatId, input);
      if (!chatId) {
        setLastAgent(agent.id);
        setChatId(result.chatId);
      }
    } catch (error) {
      if (chatId && isBusy(error)) {
        // A run started somewhere else first: this one waits for it.
        queue.add({ chatId, input });
        void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
        return;
      }
      toast.error("Couldn't send the message", { description: errorText(error) });
      throw error;
    }
  };

  const stop = () => {
    if (!latest) return;
    store.stop(latest).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: errorText(error) }));
  };

  const openPath = useCallback(
    (path: string) => {
      const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
      if (node) openFile(node.id);
      else toast("That file isn't in the workspace any more.");
    },
    [tree, openFile],
  );

  // ⌘↵, ⌥⌘↵ and ⌘⌫ reach the waiting card from anywhere in the chat, such as the composer.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A card hidden from the person takes Deny (⌘⌫) only: `canAllow` keeps Allow off.
    if (!myApproval || run.deciding[myApproval.id]) return;
    const target = event.target as HTMLElement;
    const decision = approvalKeyDecision(event.nativeEvent, {
      inApprovalCard: Boolean(target.closest?.("[data-approval-card]")),
      fieldText: isEditableTarget(target) ? ((target as HTMLInputElement | HTMLTextAreaElement).value ?? "") : null,
      platform,
      // An input the API cut short can't be allowed: the person hasn't seen all of it.
      allowable: canAllow(myApproval),
    });
    if (!decision) return;
    event.preventDefault();
    event.stopPropagation();
    if (decision === "deny") {
      setDenyingId(myApproval.id);
      return;
    }
    store
      .decide(latest!, myApproval.id, decision, { by: { userId: me.user.id, name: me.user.name } })
      .catch((error: unknown) => toast.error("Couldn't answer", { description: errorText(error) }));
  };

  const firstMessage = history.find((message) => message.role === "user");
  const title = chat.data?.title ?? (firstMessage ? titleFromMessage(firstMessage.content) : chatId ? "" : "New chat");
  const wide = where === "chats";
  const column = wide ? "mx-auto w-full max-w-[760px]" : "";
  const readOnly = chat.data?.access === "view";

  const missing = chatId && chat.isError;
  const content = (
    <>
      <ChatHeader
        workspaceId={workspaceId}
        chatId={missing ? null : chatId}
        title={missing ? "Chat" : title}
        where={where}
        canShare={Boolean(chatId) && !missing && (chat.data?.access ?? "owner") === "owner"}
        onShare={() => setSharing(true)}
        onNewChat={() => setChatId(null)}
        onOpenChat={(id) => setChatId(id)}
      />

      {missing ? (
        <NoChat error={chat.error} onNewChat={() => setChatId(null)} />
      ) : (
        <>
          <MessageScroller chatId={chatId} version={`${history.length}:${run.lastSeq}:${queued ? 1 : 0}`}>
            <div className={cn("flex flex-col gap-5 px-6 pt-7 pb-6", column)}>
              {chatId && messages.isLoading ? <p className="text-xs text-muted-foreground">Loading the chat</p> : null}
              {messages.isError ? (
                <p className="text-xs text-destructive">Couldn't load this chat. {errorText(messages.error)}</p>
              ) : null}
              {chatTimeline(history).map((item) => {
                if (item.kind === "user") return <UserMessage key={item.key} message={item.message} onOpen={openFile} />;
                if (item.kind === "agent") {
                  return (
                    <article key={item.key} className="flex flex-col gap-2.5">
                      <span className="text-sm font-semibold">{item.message.author.agent?.name ?? "Agent"}</span>
                      {item.message.hidden ? <HiddenLine sources={item.message.sources} /> : <ChatMarkdown text={item.message.content} />}
                    </article>
                  );
                }
                return (
                  <RunView
                    key={item.key}
                    runId={item.runId}
                    replies={item.replies}
                    fallbackAgent={agent ? { id: agent.id, name: agentName } : null}
                    workspaceId={workspaceId}
                    viewerId={me.user.id}
                    live={item.runId === latest}
                    denyingId={denyingId}
                    onDenyingChange={setDenyingId}
                    openPath={openPath}
                  />
                );
              })}
              {queued ? (
                <QueuedMessage
                  content={queued.input.content}
                  error={queued.error}
                  agentName={agentName}
                  onRemove={() => queue.remove(queued.chatId)}
                  onRetry={() => void flushQueued(sendContext, queued.chatId)}
                />
              ) : null}
            </div>
          </MessageScroller>

          <div className="shrink-0 pb-4">
            <div className={cn("px-6", column)}>
              <Composer
                draftKey={chatId ?? "new"}
                activeFile={activeFile}
                agents={agents}
                agent={agent}
                onAgentChange={(agentId) => {
                  setPicked({ chatId, agentId });
                  if (!chatId) setLastAgent(agentId);
                }}
                models={models}
                model={model}
                onModelChange={(key) => agent && setModelMemory((previous) => ({ ...previous, [agent.id]: key }))}
                running={running}
                stopping={run.stopping}
                onStop={stop}
                stopDisabledReason={stoppable ? null : whoCanStop(run.run?.startedBy.name, chatMembers.data?.creator.name)}
                onSend={send}
                disabled={readOnly}
                disabledReason="You can read this chat, not reply"
                placeholder={history.length ? "Reply, or type @ to add a file" : "Ask an agent, or type @ to add a file"}
              />
            </div>
          </div>
        </>
      )}

      {chatId && !missing ? (
        <ShareDialog
          open={sharing}
          onOpenChange={setSharing}
          chatId={chatId}
          chatTitle={title || "Chat"}
          workspaceId={workspaceId}
          viewerId={me.user.id}
        />
      ) : null}
    </>
  );

  // On the Chats page the chat is the page's scope. Beside the files it has none of its own:
  // Stop (⌘.) binds to the workbench's page scope, so it works from the editor too. The column
  // still takes focus on click, so the approval keys above hear keys after a click in the chat.
  const className = "flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none";
  return wide ? (
    <ShortcutScope page render={<section aria-label="Chat" />} onKeyDown={onKeyDown} className={className}>
      {content}
    </ShortcutScope>
  ) : (
    <section aria-label="Chat" tabIndex={-1} onKeyDown={onKeyDown} className={className}>
      {content}
    </section>
  );
}

/**
 * The history scrolls on its own and stays at the newest message while the person is there; if
 * they scrolled up to read, new text doesn't pull them down.
 */
function MessageScroller({ chatId, version, children }: { chatId: string | null; version: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  /** When the person last scrolled by hand (wheel, touch, keys, the scrollbar). */
  const touched = useRef(0);

  useLayoutEffect(() => {
    pinned.current = true;
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [chatId]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [version]);

  useEffect(() => {
    const element = scroller.current;
    const inner = content.current;
    if (!element || !inner) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={scroller}
      // The panel keeps its own place (pinned to the newest), so the browser's scroll anchoring stays out of it.
      className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
      onWheel={() => (touched.current = Date.now())}
      onTouchMove={() => (touched.current = Date.now())}
      onPointerDown={() => (touched.current = Date.now())}
      onKeyDown={() => (touched.current = Date.now())}
      onScroll={(event) => {
        // Only the person scrolling lets go of the bottom; the panel's own scrolls (as text
        // streams in, or as history loads above) never do.
        const element = event.currentTarget;
        if (element.scrollHeight - element.scrollTop - element.clientHeight < 64) pinned.current = true;
        else if (Date.now() - touched.current < 1_000) pinned.current = false;
      }}
    >
      <div ref={content}>{children}</div>
    </div>
  );
}

/** A person's message (W04): a grey bubble at the right, with the files it carried. */
function UserMessage({ message, onOpen }: { message: Message; onOpen: (nodeId: string) => void }) {
  const tree = useTreeState();
  const attachments = message.attachments as Array<{ nodeId?: string; hidden?: boolean; name?: string }>;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="max-w-[440px] rounded-xl border border-border bg-muted px-3 py-2 text-sm leading-[18px] break-words whitespace-pre-wrap text-foreground">
        {message.content}
      </div>
      {attachments.length > 0 ? (
        <div className="flex max-w-[440px] flex-wrap justify-end gap-1.5">
          {attachments.map((attachment, index) => {
            if (attachment.hidden || !attachment.nodeId) {
              return (
                <span key={index} className="flex h-[22px] items-center gap-1.5 rounded-sm border border-border px-1.5 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  Hidden{attachment.name ? `: in ${attachment.name}` : ""}
                </span>
              );
            }
            const node = getNode(tree, attachment.nodeId);
            const name = node?.name ?? "File";
            return (
              <button
                key={attachment.nodeId}
                type="button"
                disabled={tree.loaded && !node}
                onClick={() => onOpen(attachment.nodeId!)}
                className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:border-border-focus disabled:text-muted-foreground"
              >
                <FileIcon name={name} mediaType={node?.mediaType} strokeWidth={1.75} className="size-3.5 shrink-0" />
                <span className="truncate">{tree.loaded && !node ? "Deleted file" : name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** A message waiting for the run to end, in the person's bubble, faded. */
function QueuedMessage({
  content,
  error,
  agentName,
  onRemove,
  onRetry,
}: {
  content: string;
  error: string | undefined;
  agentName: string;
  onRemove: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="max-w-[440px] rounded-xl border border-dashed border-border-focus/60 bg-muted/50 px-3 py-2 text-sm leading-[18px] break-words whitespace-pre-wrap text-muted-foreground">
        {content}
      </div>
      <div className="flex items-center gap-1.5 text-xs">
        {error ? (
          <>
            <span className="text-destructive">Couldn't send: {error}</span>
            <Button size="sm" variant="ghost" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : (
          <span className="flex items-center gap-1 text-muted-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Sends when {agentName} finishes
          </span>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Don't send it" onClick={onRemove}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
}

/** A chat that isn't here (404) or isn't shared with the person (403, naming whom to ask). */
function NoChat({ error, onNewChat }: { error: unknown; onNewChat: () => void }) {
  const creator = chatCreatorFromError(error);
  const notFound = isApiError(error, "not_found");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3.5 px-6 pb-16 text-center">
      <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
        <HugeiconsIcon icon={creator ? LockKeyIcon : MessageMultiple01Icon} strokeWidth={1.5} aria-hidden className="size-4.5" />
      </span>
      <div className="flex flex-col items-center gap-1">
        <h2 className="text-md font-semibold">
          {creator ? `${creator.name || "Its creator"} hasn't shared this chat with you` : notFound ? "This chat isn't here" : "Couldn't open this chat"}
        </h2>
        <p className="max-w-80 text-xs text-muted-foreground">
          {creator
            ? `Ask ${firstName(creator.name) || "them"} to share it.`
            : notFound
              ? "It was deleted, or it belongs to someone else."
              : errorText(error)}
        </p>
      </div>
      <Button variant="outline" onClick={onNewChat}>
        New chat
      </Button>
    </div>
  );
}
