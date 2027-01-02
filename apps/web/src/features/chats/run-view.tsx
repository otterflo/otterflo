import { partsText } from "@otterflo/agent-registry/step-names";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { toast } from "@otterflo/ui/components/sonner";
import { agentDisplayName, isBuiltInAgent, type AgentLogoProps } from "@/lib/agents";
import { queryKeys } from "@/lib/api/queries";
import type { Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { runTime } from "@/lib/time";
import { RunChangesSummary } from "@/features/github/changes/turn-changes-card";
import { RunPlaceNoteView } from "@/features/run-locations/run-place-rows";
import { approvalQuery } from "@/features/inbox/approval-query";
import { sayWhenOut } from "@/features/inbox/outcome-toast";
import { goingOutWith } from "@/features/plugins/format";
import { runPlaceNote } from "@/features/run-locations/words";
import { useRunners } from "@/features/runners/api";
import { shownWhole } from "@/features/plugins/card-calls";
import { onMacText } from "@/features/runners/macs";
import { RunnerWaitNotice, runnerOf } from "@/features/runners/run-notice";
import { runnerEnding, runnerWait } from "@/features/runners/run-wait";
import { MacWaitCard } from "@/features/runners/runs-on";
import { useMacRun } from "@/features/runners/use-mac-run";
import { runningQuery } from "@/features/runs/api";
import { RunNoticeLine } from "@/features/runs/run-notice-line";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { ChatAgentsCard } from "@/features/swarms/agents-card";
import { splitAroundAgents, startPieceIndex } from "@/features/swarms/reports";
import { RunAnswerActions } from "./answer-actions";
import { ApprovalCard, approvalIcon, ApprovalOutcomeRow, HiddenApprovalCard, HiddenApprovalRow } from "./approval-card";
import { isAskRun } from "./approval-text";
import { usePageThing } from "./beside/about";
import { CardOnPage } from "./card-on-page";
import { ChatItemsProvider, ChatMarkdown } from "./chat-markdown";
import { clockTime, firstName, timeLeft, usageLine } from "./format";
import { HiddenAnswer } from "./hidden-line";
import { HiddenRun } from "./hidden-run";
import { MessageFiles } from "./message-files";
import { PrivateFileAsk } from "./private-file-ask";
import { Reconnecting, RunEnd } from "./run-end";
import { isRunActive, isTerminalStatus, type RunState } from "./run-state";
import type { Approval, ApprovalDecision } from "./run-types";
import { SentInRun } from "./sent-while-working";
import { isPostsRun, postMayHaveLanded } from "./session/posts";
import { useSharedChat } from "./shared-chat";
import { Turn, TurnHead, TurnWork, type TurnPart } from "./turn";
import { TurnMade } from "./turn-made";
import { useNow } from "./use-now";
import { useRun, useRunsStore } from "./use-runs";
import { Checklist } from "./work-line";
import { costText, lineSummary, planText, runPieces, turnLine, turnSteps, type RunPiece } from "./work-lines";

/*
 * One agent run in a chat, as a turn (./turn.tsx): its line, which opens what it did; what it wrote;
 * the cards that wait for an answer, where they came up; what it made or changed; how it ended, when
 * that needs saying; and the actions under its answer. Files, folders and tasks named anywhere in it
 * open in the app. In a workspace whose agents post (contracts/agent-runs.md, "Posts and the
 * session") its posts are what it wrote, and its own notes stand with its steps.
 */

export interface RunViewProps {
  runId: string;
  /** The agent's saved messages: its posts, or what shows until the run's events load or when they can't be read. */
  replies: readonly Message[];
  /** For a run that hasn't said which agent it is yet. */
  fallbackAgent: { id: string; name: string } | null;
  workspaceId: string;
  viewerId: string;
  /** Read the run's events live until it ends: the newest run in the chat. */
  live: boolean;
  /** The approval whose reason field is open (the panel routes ⌘⌫ to it). */
  denyingId: string | null;
  onDenyingChange: (approvalId: string | null) => void;
  /** Opens a workspace path in the editor. */
  openPath: (path: string) => void;
  /**
   * A run its remote runner ended: start it again, the same way, on the same runner. The
   * buttons show only when given, and only to the person the run was for.
   */
  onStartAgain?: (runId: string) => void;
  /** The same, somewhere else: the chat opens its agent menu. */
  onStartElsewhere?: (runId: string) => void;
  /** The run as given, instead of reading it (the dev galleries draw made-up runs). */
  state?: RunState;
  /** Reports of the agents it started, posted in the chat (features/swarms/reports.ts): its agents card folds them. */
  reports?: readonly Message[];
  /** People's messages it got while it worked (./run-messages.ts), oldest first. */
  sent?: readonly Message[];
  /** Opens a message's attached file. */
  openFile?: (nodeId: string) => void;
}

export function RunView({
  runId,
  replies,
  fallbackAgent,
  workspaceId,
  viewerId,
  live,
  denyingId,
  onDenyingChange,
  openPath,
  onStartAgain,
  onStartElsewhere,
  state,
  reports,
  sent = [],
  openFile = () => undefined,
}: RunViewProps) {
  const read = useRun(runId, { follow: live, enabled: !state });
  const run = state ?? read;
  const store = useRunsStore();
  const { workspace } = useActiveWorkspace();
  const { shared } = useSharedChat();
  const [open, setOpen] = useState(false);
  const workId = useId();

  const about = run.run?.agent ?? replies[0]?.author.agent ?? fallbackAgent;
  const agentId = about?.id ?? null;
  const agentName = agentDisplayName({ id: agentId, name: about?.name });
  // Logos go by the list's `logo`, not the id: the run names its agent, the list draws it.
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agent: AgentLogoProps["agent"] = agentList.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const personName = run.run?.startedBy.name ?? replies[0]?.author.name ?? "";
  const personId = run.run?.startedBy.userId ?? replies[0]?.author.userId ?? null;
  const mine = personId === viewerId;
  const active = isRunActive(run);
  const working = active && run.status !== "queued";

  // Sent to a remote runner: while it waits for the runner, and once the runner ended it.
  // Members see no runners: the line names none then.
  const { runners } = useRunners(workspaceId, workspace.role);
  const runnerId = run.run?.sandbox?.kind === "runner" ? (run.run.sandbox.runnerId ?? null) : null;
  const runner = runnerOf(runners, runnerId);
  const status = run.status ?? run.run?.status ?? null;
  const onRunner = Boolean(runnerId) && active;
  const now = useNow(15_000, onRunner);
  const wait = onRunner ? runnerWait({ status, createdAt: run.run?.createdAt, runnerId }, runner, new Date(now)) : null;
  const ending = status === "failed" && !run.endHidden ? runnerEnding(run.error ?? run.run?.error, { onRemoteRunner: Boolean(runnerId) }) : null;
  // On its person's own Mac, and while the Mac sleeps, its person's choice.
  const stepCount = run.blocks.reduce((count, block) => count + (block.kind === "steps" ? block.steps.length : 0), 0);
  const onMac = useMacRun(run.run, active ? status : null, viewerId, stepCount);

  const clock = useNow(1_000, working);
  const running = useQuery({ ...runningQuery(workspaceId), enabled: false });
  const listedCost = running.data?.find((entry) => entry.id === runId)?.costUsd;
  const talksInPosts = isPostsRun(run.run, replies);
  usePostsLand(run, talksInPosts ? (run.run?.chatId ?? replies[0]?.chatId ?? null) : null);

  // `cancel`: a plan card's Cancel, which ends the run (./plan-card.tsx).
  const decide: DecideCard = (approvalId, decision, message, inputs, options) => {
    store
      .decide(runId, approvalId, decision, { message, inputs, cancel: options?.cancel, by: { userId: viewerId, name: "" } })
      .then(() => {
        onDenyingChange(null);
        // That it went out is a step of the turn. That it didn't, or that nobody can tell, is said by itself: the run may be over.
        const answered = store.getRun(runId).approvals[approvalId];
        const plugin = answered?.plugin;
        if (answered && plugin && decision !== "deny") void sayWhenOut(answered, plugin, goingOutWith(plugin, inputs ?? plugin.inputs), { say: { success: () => "", error: toast.error } });
      })
      .catch((error: unknown) => toast.error("Couldn't answer", { description: errorText(error) }));
  };

  if (run.hidden) return <HiddenRun run={run} agentId={agentId} agentName={agentName} personName={personName} viewerId={viewerId} />;

  const loaded = run.lastSeq > 0;
  const stop = () => void store.stop(runId).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: errorText(error) }));
  const pieces = loaded ? runPieces(run) : [];
  const steps = turnSteps(pieces);

  // Its line, and what that opens ------------------------------------------------------------------

  const line =
    turnLine(run, pieces, viewerId, isBuiltInAgent({ id: agentId }) || shared ? null : agentName) ??
    // An answer whose run hasn't loaded: the line has its place already, so nothing moves when it has.
    (!run.run && !loaded && replies.length ? { state: "done" as const, parts: ["Worked"] } : null);
  const startedAt = run.run?.startedAt ?? run.run?.createdAt ?? null;
  const plan = run.run ? planText(run.run) : null;
  const cents = run.usage?.costCents ?? (typeof listedCost === "number" ? listedCost * 100 : run.run?.usage.costCents);
  const used = run.usage ? [plan, usageLine(run.usage)] : [plan ?? costText(cents)];
  const canOpen = steps.length > 0 || Boolean(run.plan?.length && !working);
  const opened = open && canOpen;
  // What it did, in a sentence, without opening it.
  const gist = steps.length && !working ? partsText(lineSummary({ items: steps.filter((step) => step.kind !== "routed") }, viewerId, run.decidedBy)) : null;
  const head = line ? (
    <TurnHead
      line={line}
      // While it waits for someone the time says nothing.
      time={line.state === "working" && working ? runTime(startedAt, clock) : undefined}
      hint={[opened ? null : gist, [clockTime(startedAt), ...used].filter(Boolean).join(" · ")].filter(Boolean).join("\n") || undefined}
      open={opened}
      onToggle={canOpen ? () => setOpen((value) => !value) : undefined}
      controls={workId}
    />
  ) : null;

  // What stands in it, in order --------------------------------------------------------------------

  const parts: TurnPart[] = [];
  const put = (key: string, node: ReactNode) => {
    if (node) parts.push({ key, node });
  };
  const putSent = (key: string, block: Parameters<typeof SentInRun>[0]["block"], message: Message | null) =>
    parts.push({ key, wide: true, node: <SentInRun block={block} message={message} viewerId={viewerId} onOpen={openFile} /> });

  if (opened) {
    const model = run.run ? (agentList.data?.flatMap((entry) => entry.models).find((item) => item.id === run.run!.model.id)?.name ?? run.run.model.id) : null;
    const facts = [
      model,
      isAskRun(run.run) ? "Asks before every change" : null,
      onMac.mac ? onMacText(onMac.mac.name) : run.run?.location && run.run.location.kind !== "cloud" ? `on ${run.run.location.name}` : null,
      shared && personName ? `with ${mine ? "your" : `${firstName(personName)}'s`} access` : null,
      ...used,
      // Posting is its way to answer: this run didn't, so what shows is the last thing it wrote.
      replies.some((reply) => reply.source === "final_answer") ? "posted nothing, so its last words show" : null,
    ].filter((fact): fact is string => Boolean(fact));
    put("work", <TurnWork id={workId} run={run} steps={steps} viewerId={viewerId} facts={facts} />);
  } else if (working && run.plan?.length) {
    // People follow it item by item (contracts/builtin-agent.md, "Checklist").
    put("checklist", <Checklist entries={run.plan} />);
  }

  // Where it ran when that isn't where it was sent, and who pays now; or what it waits for (contracts/run-locations.md).
  const placeNote = (fields: NonNullable<RunState["run"]>) => (
    <RunPlaceNoteView fields={fields} mine={mine} workspaceName={workspace.name} agentName={agentName} harness={fields.agent.harness} />
  );
  if (run.run && !run.run.waiting) put("place", placeNote(run.run));
  // Why it has no repo checkouts, before its work (`run.notice`).
  if (run.notice) put("notice", <RunNoticeLine notice={run.notice} />);

  // The agents it started (features/swarms), live: after the work that started them, else last.
  const agents = <ChatAgentsCard run={run} workspaceId={workspaceId} viewerId={viewerId} openPath={openPath} reports={reports} />;
  const card = (approvalId: string) => {
    const approval = run.approvals[approvalId];
    if (!approval) return;
    put(
      `approval-${approvalId}`,
      <ApprovalBlock
        approval={approval}
        run={run}
        agent={agent}
        agentName={agentName}
        viewerId={viewerId}
        denying={denyingId === approval.id}
        onDenyingChange={(denying) => onDenyingChange(denying ? approval.id : null)}
        onDecide={decide}
        onStop={active ? stop : undefined}
        openPath={openPath}
      />,
    );
  };

  if (talksInPosts || !loaded) {
    const written = [...replies.filter((reply) => reply.role === "assistant"), ...sent].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    // The posts from before its agents started, their card, then the rest.
    const around = splitAroundAgents(written, talksInPosts ? (run.swarm?.startedAt ?? null) : null);
    let last: string | null = null;
    const write = (message: Message) => {
      if (message.role === "user") {
        putSent(message.id, { text: message.content, author: null }, message);
        return;
      }
      const time = clockTime(message.createdAt);
      put(message.id, <Written message={message} time={last && last !== time ? time : null} onOpen={openFile} />);
      last = time;
    };
    around.before.forEach(write);
    put("agents", agents);
    around.after.forEach(write);
    for (const piece of pieces) if (piece.kind === "approval") card(piece.approvalId);
  } else {
    const agentsAt = startPieceIndex(pieces);
    pieces.forEach((piece, index) => {
      if (piece.kind === "text") {
        const block = piece.block;
        put(
          piece.key,
          block.hidden ? (
            <HiddenAnswer sources={block.hidden} dataSources={block.hiddenDataSources} plugins={block.hiddenPlugins} />
          ) : (
            <ChatMarkdown text={block.text} size="chat" writing={active && !block.completed} />
          ),
        );
      } else if (piece.kind === "message") putSent(piece.key, piece.block, sent.find((item) => item.id === piece.block.messageId) ?? null);
      else if (piece.kind === "approval") card(piece.approvalId);
      if (index === agentsAt) put("agents", agents);
    });
    // Messages it got whose events don't say where (an older server).
    for (const message of unplacedSent(sent, pieces)) putSent(message.id, { text: message.content, author: null }, message);
    if (agentsAt === -1) put("agents", agents);
  }

  // What it waits for ------------------------------------------------------------------------------

  // A note that it went elsewhere says where it is: a queued run then needs no second line.
  const noted = Boolean(run.run && !run.run.waiting && runPlaceNote(run.run, { mine, workspaceName: workspace.name }));
  if (onMac.wait) {
    put(
      "waits",
      <MacWaitCard
        wait={onMac.wait}
        choice={onMac.choice}
        onFinishInCloud={onMac.onFinishInCloud}
        finishing={onMac.finishing}
        onWait={onMac.onWait}
        cloudCost={onMac.cloudCost}
        // The box every card in a chat has.
        className="rounded-lg border-line-raised bg-card p-3"
      />,
    );
  } else if (wait) {
    put("waits", <RunnerWaitNotice wait={wait} runner={runner} onStop={mine ? stop : undefined} stopping={run.stopping} stopKeys={live ? "mod+." : undefined} />);
  } else if (active && run.run?.waiting) {
    put("waits", placeNote(run.run));
  } else if (active && run.status === "queued" && !noted && !run.blocks.some((block) => block.kind !== "text" || block.text.trim())) {
    const place = run.run?.location && run.run.location.kind !== "cloud" ? run.run.location.name : null;
    put(
      "waits",
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <RunStatusIcon status="queued" />
        {place ? `Waiting for ${place} to start ${agentName}` : `Queued, waiting for ${agentName} to start`}
      </p>,
    );
  }
  if (active && run.stream === "reconnecting") put("connection", <Reconnecting />);

  // How it ended, what it changed, and what to do with its answer ------------------------------------

  // What it does with Otterflo's own tools shows as it happens; the files it changed once it ended.
  const settled = (run.ended || isTerminalStatus(run.status)) && !run.endHidden;
  const did = pieces.flatMap((piece) => (piece.kind === "done" ? [piece.action] : []));
  const wrote = replies.some((reply) => reply.role === "assistant") || (!talksInPosts && pieces.some((piece) => piece.kind === "text"));
  const made = Boolean(did.length || run.changedFiles.length || run.gitChanges?.length || run.swarm);
  const silent = status !== "finished" || wrote || !loaded ? null : talksInPosts ? `${agentName} finished without posting` : made ? null : `${agentName} finished without an answer`;
  put(
    "end",
    <RunEnd
      run={run}
      viewerId={viewerId}
      ending={ending}
      silent={silent}
      onStartAgain={mine && onStartAgain ? () => onStartAgain(runId) : undefined}
      onStartElsewhere={mine && onStartElsewhere ? () => onStartElsewhere(runId) : undefined}
    />,
  );
  // What its turns changed in each repo (contracts/git-changes.md), from its `git.changes` events.
  const inRepos = run.gitChanges?.length ? (
    <RunChangesSummary runId={runId} chatId={run.run?.chatId ?? null} events={run.gitChanges} personId={personId} viewerId={viewerId} />
  ) : null;
  if (did.length || inRepos || (settled && run.changedFiles.length)) {
    put(
      "made",
      <TurnMade runId={runId} done={did} paths={settled ? run.changedFiles : NO_FILES} files={settled ? (run.run?.fileChanges?.files ?? NO_FILES) : NO_FILES} mine={mine}>
        {inRepos}
      </TurnMade>,
    );
  }
  // It ran on this computer and says which file it needs that git skips: the person can add it right here.
  if (mine && onStartAgain && settled && status === "finished" && onMac.mac && !run.endHidden) {
    put("private-file", <PrivateFileAsk text={lastWords(replies, pieces)} agentName={agentName} runnerId={onMac.mac.runnerId} />);
  }
  put("actions", <RunAnswerActions run={run} replies={replies} openPath={openPath} />);

  const person = mine ? "you" : firstName(personName) || "its person";
  return (
    <ChatItemsProvider>
      <Turn
        agent={{ harness: run.run?.agent.harness ?? agentId, name: agentName }}
        label={`${agentName} for ${person}`}
        about={[personName ? (mine ? "You asked" : `${personName} asked`) : null, onMac.mac ? onMacText(onMac.mac.name) : null].filter(Boolean).join(" · ") || undefined}
        head={head}
        live={working}
        parts={parts}
      />
    </ChatItemsProvider>
  );
}

const NO_FILES: readonly never[] = [];

/** What it said last: its newest post, else the last thing it wrote. */
function lastWords(replies: readonly Message[], pieces: readonly RunPiece[]): string {
  const reply = replies.findLast((each) => each.role === "assistant");
  const piece = pieces.findLast((each) => each.kind === "text");
  return reply?.content ?? (piece?.kind === "text" && !piece.block.hidden ? piece.block.text : "");
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : "Try again.");

/** A post lands in the chat's messages before its step ends: they are read again then. */
function usePostsLand(run: RunState, chatId: string | null) {
  const queryClient = useQueryClient();
  const previous = useRef(run);
  useEffect(() => {
    if (chatId && postMayHaveLanded(previous.current, run)) void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
    previous.current = run;
  }, [run, chatId, queryClient]);
}

/** A saved message of the agent's: its words and the files on it. A later post says when it came. */
export function Written({ message, time, onOpen }: { message: Message; time: string | null; onOpen: (nodeId: string) => void }) {
  if (message.hidden) return <HiddenAnswer sources={message.sources} dataSources={message.dataSources} plugins={message.plugins} />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {time ? (
        <time dateTime={message.createdAt} className="text-[12px] leading-4 text-muted-foreground">
          {time}
        </time>
      ) : null}
      {message.content.trim() ? <ChatMarkdown text={message.content} size="chat" /> : null}
      <MessageFiles message={message} onOpen={onOpen} />
    </div>
  );
}

type DecideCard = (approvalId: string, decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => void;

/**
 * A write's card with every call it would make. An event that doesn't hold them, as an older server wrote
 * them, says only what the first one is, and what can't be read can't go out: the API has the rest.
 */
function useEveryCall(asked: Approval, waits: boolean): { approval: Approval; reading: boolean } {
  const missing = waits && Boolean(asked.plugin && !shownWhole(asked.plugin));
  const { data, isLoading } = useQuery({ ...approvalQuery(asked.id), enabled: missing, staleTime: Infinity, refetchInterval: false });
  const plugin = missing ? data?.plugin : null;
  return { approval: plugin && shownWhole(plugin) ? { ...asked, plugin } : asked, reading: missing && isLoading };
}

/** A card where it came up. The one that waits for the reader is marked, so the chat can bring them to it (./message-scroller.tsx). */
function ApprovalBlock({
  approval: asked,
  run,
  agent,
  agentName,
  viewerId,
  denying,
  onDenyingChange,
  onDecide,
  onStop,
  openPath,
}: {
  approval: Approval;
  run: RunState;
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: DecideCard;
  /** Stops the run (a hidden card that waits for the reader offers Stop). */
  onStop?: () => void;
  openPath: (path: string) => void;
}) {
  const now = useNow(1_000, asked.status === "pending" && Boolean(asked.expiresAt));
  const onPage = usePageThing();
  const waits = asked.status === "pending" && !(asked.expiresAt && timeLeft(asked.expiresAt, now) === null);
  const { approval, reading } = useEveryCall(asked, waits);
  const by = run.decidedBy[approval.id];
  if (!waits) {
    const answered = { approval, by, viewerId, expired: approval.status === "pending" };
    // A card hidden from this reader shows nothing of what it asked.
    return approval.hidden ? <HiddenApprovalRow {...answered} /> : <ApprovalOutcomeRow {...answered} />;
  }
  if (reading) return null;
  const mine = approval.requestedFor.userId === viewerId;
  const answer = {
    deciding: run.deciding[approval.id],
    denying,
    onDenyingChange,
    onDecide: (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) =>
      onDecide(approval.id, decision, message, inputs, options),
  };
  // Waiting for them, a hidden card can still be denied (⌘⌫); Allow stays off, and Stop works as ever.
  if (approval.hidden && !mine) return <HiddenApprovalRow approval={approval} by={by} viewerId={viewerId} />;
  // The page beside shows it whole. Its No is written here when the chat's own key asked for it.
  if (!approval.hidden && !denying && onPage?.kind === "approval" && onPage.id === approval.id) {
    return <CardOnPage approval={approval} icon={approvalIcon(approval, agent)} viewerId={viewerId} />;
  }
  return (
    <div data-waits-for-you={mine ? "" : undefined} className="min-w-0">
      {approval.hidden ? (
        <HiddenApprovalCard approval={approval} agentName={agentName} {...answer} onStop={onStop} stopping={run.stopping} />
      ) : (
        <ApprovalCard approval={approval} run={run.run} agent={agent} agentName={agentName} viewerId={viewerId} {...answer} openPath={openPath} />
      )}
    </div>
  );
}

/** The messages a run got that none of its pieces places. */
function unplacedSent(sent: readonly Message[], pieces: readonly RunPiece[]): Message[] {
  const placed = new Set(pieces.flatMap((piece) => (piece.kind === "message" ? [piece.block.messageId] : [])));
  return sent.filter((message) => !placed.has(message.id));
}
