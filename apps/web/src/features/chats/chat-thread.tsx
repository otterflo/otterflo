import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { DayLine } from "@otterflo/ui/components/day-line";
import { ChatThread as Thread } from "@otterflo/ui/components/first-light";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName, isBuiltInAgent } from "@/lib/agents";
import type { Message } from "@/lib/api/types";
import { dayTitle } from "@/lib/time";
import { ChatBranchStrip } from "@/features/github/chat-branches";
import { RoutineMessage } from "@/features/routines/chat-message";
import { isRoutineMessage } from "@/features/routines/messages";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { ChatAskedMessages } from "@/features/spend/ask";
import type { ChatAsk } from "@/features/spend/requests";
import { MessageAnswerActions } from "./answer-actions";
import { chatKeys, chatMembersQuery } from "./api";
import { AskAgent, nameInBox } from "./ask-agent";
import { ChatNames, isOwnMessage, LoadEarlier, PersonMessage, StartOfHistory } from "./chat-lines";
import { ChatMarkdown } from "./chat-markdown";
import { draftsOf } from "./drafts";
import { HiddenAnswer } from "./hidden-line";
import { KnowledgeNoteLine, type KnowledgeNote } from "./knowledge-notes";
import { chatNames } from "./mention-text";
import { MessageScroller } from "./message-scroller";
import type { QueuedMessage } from "./queue";
import { canRemoveWaiting } from "./run-messages";
import { RunView } from "./run-view";
import { MessageInQueue, WaitingMessage } from "./sent-while-working";
import { CouldNotRead } from "./thread-states";
import { ThreadVoice } from "./thread-voice";
import { chatTimeline, dayLines, itemAt, unansweredBy, withNotes, type TimelineItem } from "./timeline";
import { Turn, TurnHead } from "./turn";
import type { ChatPaging } from "./use-open-chat";
import { useRun } from "./use-runs";

/*
 * A chat's messages: the history with each run as it happens, what agents saved in between, the
 * branches its runs pushed to, and at the bottom the messages that wait to go out.
 * What it draws comes in as props (./use-open-chat.ts has most of it); its lines load their own
 * runs, files and branches.
 */

export interface ChatThreadProps {
  workspaceId: string;
  /** Null: a chat that doesn't exist yet, with nothing in it. */
  chatId: string | null;
  viewer: { id: string; name: string };
  /** The messages loaded so far, oldest first, and the ones before them. */
  history: readonly Message[];
  paging: ChatPaging;
  /** What Otterflo remembered and the skills agents saved here, as lines among the messages. */
  notes: readonly KnowledgeNote[];
  /** Shared with others: the history has a start, and agents say whose access they work with. */
  shared: boolean;
  creator: { userId: string; name: string } | null;
  /** When the chat was made; null until it loads. */
  createdAt: string | null;
  /** Shared with the person to view: nothing here to take back, start again or ask for. */
  readOnly: boolean;
  /** The person may open pull requests for the chat's branches. */
  canActOnBranches: boolean;
  /** The newest run, which can start again. */
  latest: string | null;
  /** The agent a message here goes to: a run's name until its own is known. */
  agent: { id: string; name: string } | null;
  /** The approval the person is writing a No for. */
  denyingId: string | null;
  onDenyingChange: (approvalId: string | null) => void;
  openFile: (nodeId: string) => void;
  openPath: (path: string) => void;
  onStartAgain: (runId: string) => void;
  onStartElsewhere: (runId: string) => void;
  /** Sent while an agent works, until it has them; `removing` holds the ids on their way out. */
  waiting: readonly Message[];
  removing: ReadonlySet<string>;
  onRemoveWaiting: (message: Message) => void;
  /** Messages that wait here for the run at work to end, the next one first (./queue.ts). */
  queued: readonly QueuedMessage[];
  onEditQueued: (message: QueuedMessage) => void;
  onRemoveQueued: (message: QueuedMessage) => void;
  /** Sends the first one again, after it failed. */
  onRetryQueued: () => void;
  /** Messages that wait for an OK to go over a budget. */
  asks: readonly ChatAsk[];
  onEditAsked: (text: string) => void;
}

export function ChatThread({
  workspaceId,
  chatId,
  viewer,
  history,
  paging,
  notes,
  shared,
  creator,
  createdAt,
  readOnly,
  canActOnBranches,
  latest,
  agent,
  denyingId,
  onDenyingChange,
  openFile,
  openPath,
  onStartAgain,
  onStartElsewhere,
  waiting,
  removing,
  onRemoveWaiting,
  queued,
  onEditQueued,
  onRemoveQueued,
  onRetryQueued,
  asks,
  onEditAsked,
}: ChatThreadProps) {
  const agentName = agent ? agent.name : "the agent";
  // Whoever works now, which isn't always the one a message here goes to. The panel follows its run; this only listens.
  const atWork = useRun(latest, { enabled: false }).run?.agent;
  const names = useChatNames(workspaceId, chatId);
  const now = new Date();
  const items = withNotes(chatTimeline(history), notes);
  const days = dayLines(
    [
      ...items.map((item) => ({ key: item.key, at: itemAt(item) })),
      ...waiting.map((message) => ({ key: message.id, at: message.createdAt })),
      ...queued.map((_, index) => ({ key: `queued-${index}`, at: now.toISOString() })),
    ],
    now,
  );
  // The line that says who started the chat names the first day too.
  const startDay = !paging.hasEarlier && shared && creator && createdAt && history.length > 0 ? dayTitle(createdAt, now) : null;
  const saidDay = startDay !== null && items[0] && days.get(items[0].key) === startDay ? items[0].key : null;
  const dayOver = (key: string) => (key !== saidDay && days.has(key) ? <DayLine>{days.get(key)}</DayLine> : null);

  // An agent answers who names it here: the reader's last words, while nobody answered them, can still go to it.
  const canAsk = shared && !readOnly && chatId && agent && !waiting.length && !queued.length ? agent : null;
  const unanswered = canAsk ? unansweredBy(items, viewer.id) : null;

  const draw = (item: TimelineItem) => {
    if (item.kind === "note") return <KnowledgeNoteLine workspaceId={workspaceId} item={item.note as KnowledgeNote} />;
    if (item.kind === "user") {
      // A routine's own message (its instruction and what fired it), posted for its owner.
      if (isRoutineMessage(item.message.author)) return <RoutineMessage message={item.message} viewerId={viewer.id} />;
      return (
        <PersonMessage message={item.message} mine={isOwnMessage(item.message, viewer.id)} onOpen={openFile}>
          {canAsk && item.key === unanswered ? <AskAgent name={canAsk.name} onAsk={() => nameInBox(draftsOf(workspaceId), chatId!, canAsk.name)} /> : null}
        </PersonMessage>
      );
    }
    if (item.kind === "agent") {
      // An answer without a run to tell of: whose it is, and the words.
      const builtIn = isBuiltInAgent(item.message.author.agent);
      const name = agentDisplayName({ id: item.message.author.agent?.id ?? null, name: item.message.author.agent?.name ?? "Agent" });
      return (
        <Turn
          agent={{ harness: builtIn ? "otterflo" : null, name }}
          label={name}
          head={builtIn || shared ? null : <TurnHead line={{ state: "done", parts: [name] }} />}
          live={false}
          parts={[
            {
              key: "words",
              node: item.message.hidden ? (
                <HiddenAnswer sources={item.message.sources} dataSources={item.message.dataSources} plugins={item.message.plugins} />
              ) : (
                <ChatMarkdown text={item.message.content} size="chat" />
              ),
            },
            { key: "actions", node: <MessageAnswerActions message={item.message} /> },
          ]}
        />
      );
    }
    return (
      <RunView
        runId={item.runId}
        replies={item.replies}
        reports={item.reports}
        fallbackAgent={agent}
        workspaceId={workspaceId}
        viewerId={viewer.id}
        live={item.runId === latest}
        denyingId={denyingId}
        onDenyingChange={onDenyingChange}
        openPath={openPath}
        onStartAgain={item.runId === latest && !readOnly ? onStartAgain : undefined}
        onStartElsewhere={item.runId === latest && !readOnly ? onStartElsewhere : undefined}
        sent={item.sent}
        openFile={openFile}
      />
    );
  };

  // Which of the messages a retry reads: the ones before these, or the chat itself.
  const queryClient = useQueryClient();
  const [askedAt, setAskedAt] = useState(-1);
  const loadEarlier = () => {
    setAskedAt(history.length);
    paging.loadEarlier();
  };
  const readAgain = () => void queryClient.refetchQueries({ queryKey: chatKeys.messagePages(chatId ?? "") });
  const failed = paging.failed === null ? null : history.length === 0 ? "chat" : askedAt === history.length ? "earlier" : "newer";
  const loading = Boolean(chatId) && paging.loading;

  // What came last, for its place on screen and for who only hears it. A message that waits here is the reader's own.
  const last = history.at(-1);
  const newest = last ? { id: last.id, at: last.createdAt, mine: last.role === "user" && isOwnMessage(last, viewer.id), message: last } : null;
  const held = queued.at(-1);
  return (
    <>
      <MessageScroller chatId={chatId} newest={held ? { id: `queued:${held.input.content}`, at: now.toISOString(), mine: true } : newest} loading={loading}>
        <ChatNames value={names}>
          <Thread className="pt-5 pb-6">
            {paging.hasEarlier ? (
              <LoadEarlier loading={paging.loadingEarlier} onLoad={loadEarlier} />
            ) : startDay !== null && creator ? (
              <StartOfHistory creatorName={creator.name} viewerIsCreator={creator.userId === viewer.id} day={startDay} />
            ) : null}
            {failed === "chat" ? <CouldNotRead what="load this chat" reason={paging.failed!} onRetry={readAgain} /> : null}
            {failed === "earlier" ? <CouldNotRead what="load the earlier messages" reason={paging.failed!} onRetry={loadEarlier} /> : null}
            {items.map((item, index) => (
              <Fragment key={item.key}>
                {dayOver(item.key)}
                {/* Lines in a row sit together, as one group under what they came from. */}
                {item.kind === "note" ? <div className={cn(items[index - 1]?.kind === "note" && !days.has(item.key) && "-mt-3")}>{draw(item)}</div> : draw(item)}
              </Fragment>
            ))}
            {/* The branches its runs pushed to, with Open pull request (contracts/github.md, "Chats"). */}
            {chatId && history.length > 0 ? <ChatBranchStrip chatId={chatId} canAct={canActOnBranches} /> : null}
            {/* Sent while the agent worked, until it has them: labeled, and its sender may take one back. */}
            {waiting.map((message) => (
              <Fragment key={message.id}>
                {dayOver(message.id)}
                <WaitingMessage
                  message={message}
                  mine={isOwnMessage(message, viewer.id)}
                  canRemove={canRemoveWaiting(message, viewer.id, readOnly)}
                  removing={removing.has(message.id)}
                  onRemove={() => onRemoveWaiting(message)}
                  onOpen={openFile}
                />
              </Fragment>
            ))}
            {queued.map((message, index) => (
              <Fragment key={`queued-${index}`}>
                {dayOver(`queued-${index}`)}
                <MessageInQueue
                  message={message}
                  first={index === 0}
                  agentName={atWork ? agentDisplayName(atWork) : agentName}
                  onEdit={() => onEditQueued(message)}
                  onCancel={() => onRemoveQueued(message)}
                  onRetry={onRetryQueued}
                />
              </Fragment>
            ))}
            {!readOnly ? <ChatAskedMessages workspaceId={workspaceId} asks={asks} onEdit={onEditAsked} /> : null}
            {failed === "newer" ? <CouldNotRead what="check for new messages" reason={paging.failed!} onRetry={readAgain} /> : null}
          </Thread>
        </ChatNames>
      </MessageScroller>
      <ThreadVoice chatId={chatId} runId={latest} newest={newest} viewerId={viewer.id} fallbackAgent={agentName} />
    </>
  );
}

/** Whom the messages here can name: the chat's people and the workspace's agents, as both load for the chat anyway. */
function useChatNames(workspaceId: string, chatId: string | null) {
  const members = useQuery({ ...chatMembersQuery(chatId ?? ""), enabled: Boolean(chatId), retry: false });
  const agents = useQuery(workspaceAgentsQuery(workspaceId));
  return useMemo(() => chatNames(members.data, agents.data ?? []), [members.data, agents.data]);
}
