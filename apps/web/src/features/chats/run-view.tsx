import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { RunList, RunRow, RunStatusIcon } from "@otterflo/ui/components/run-row";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  CancelCircleIcon,
  HugeiconsIcon,
  LockKeyIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, isBuiltInAgent, type AgentLogoProps } from "@/lib/agents";
import type { Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { openingHref, openingOf, useCurrentActivity } from "@/shell/open-item";
import { runningQuery } from "@/features/runs/api";
import { useFilesState } from "@/features/files/files-store";
import { FileIcon } from "@/features/files/file-icon";
import { showsAgentEdit } from "@/features/files/review";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { BudgetStopNotice } from "@/features/spend/ask";
import { useRunners } from "@/features/runners/api";
import { EndedBadge, endingRunnerName, RunnerEndedBody, RunnerWaitNotice, runnerOf } from "@/features/runners/run-notice";
import { ranFor, runnerEnding, runnerWait, type RunnerEnding } from "@/features/runners/run-wait";
import { isMacRun, macPlanText } from "@/features/runners/macs";
import { MacChip, MacWaitCard } from "@/features/runners/runs-on";
import { useMacRun } from "@/features/runners/use-mac-run";
import { RunPlaceNoteView } from "@/features/run-locations/run-place-rows";
import { runPlaceNote } from "@/features/run-locations/words";
import { RunAnswerActions } from "./answer-actions";
import { ApprovalCard, ApprovalOutcomeRow, HiddenApprovalCard, HiddenApprovalRow } from "./approval-card";
import { ChatLine, ForChip, LineHeader } from "./chat-lines";
import { AgentReply } from "@otterflo/ui/components/first-light";
import { ChatItemsProvider, ChatMarkdown } from "./chat-markdown";
import { FileReviewCard, FileReviewCardView, useWaitingFiles, ViewChanges, type FileReviewCardProps } from "./file-review";
import { HiddenAnswer, PlaceList } from "./hidden-line";
import { hiddenEndLead, hiddenPlaces } from "./hidden-text";
import { openHere } from "./item-cards/item-card";
import { useChatItems } from "./item-cards/item-context";
import { baseName, duration, firstName, folderLabel, timeLeft, usageLine } from "./format";
import { isRunActive, pendingApprovals, runEndParts, type RunState } from "./run-state";
import { useSharedChat } from "./shared-chat";
import type { ApprovalDecision } from "./run-types";
import { useNow } from "./use-now";
import { useRun, useRunsStore } from "./use-runs";
import { PlanLine, WorkLineView } from "./work-line";
import { planText, runPieces, runStatusLine, workedLine, type RunPiece } from "./work-lines";
import { SentInRun } from "./sent-while-working";
import { SpokenAs, WorkingWord } from "./working-word";
import { planLimitLine } from "@/features/machines/plan-limit";
import { DoneLine } from "@/features/runs/done-line";
import { RunNoticeLine } from "@/features/runs/run-notice-line";
import { gitPreview } from "@/features/github/git-preview";
import { RunChangesSummary } from "@/features/github/changes/turn-changes-card";
import { RoutedLine } from "./routed-line";
import { SummaryText } from "@/features/runs/summary-text";
import { ChatAgentsCard } from "@/features/swarms/agents-card";
import { startPieceIndex } from "@/features/swarms/reports";

/*
 * One agent run in a chat (W04 to W06, and the approved chat flow): the agent, whose access it
 * works with and how long it has worked, then what it wrote with everything it did between two
 * of its messages folded into one work line (./work-line.tsx), the plan above its work, cards
 * waiting for an answer standing on their own, and, once it ends, the files it changed (each
 * opens in the editor with Keep and Rewind) and what it used. Files, folders and tasks named
 * anywhere in it open in the app.
 *
 * First Light: answers at the reading size, 16 apart. Once a run of the reader's own private
 * chat finishes, its header and work lines fold into one quiet line ("Worked for 42 seconds ›",
 * its cost and tokens in the tooltip) that opens them again, and the files still waiting for the
 * reader's Keep or Rewind stand in a card under the answer (./file-review.tsx).
 */

export interface RunViewProps {
  runId: string;
  /** The agent's saved messages, shown until the run's events load or when they can't be read. */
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
   * A run its remote runner ended (W103): start it again, the same way, on the same runner. The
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
  // A finished run's work, folded under its one line until the reader opens it.
  const [workOpen, setWorkOpen] = useState(false);
  const agentId = run.run?.agent.id ?? replies[0]?.author.agent?.id ?? fallbackAgent?.id ?? null;
  const agentName = agentDisplayName({ id: agentId, name: run.run?.agent.name ?? replies[0]?.author.agent?.name ?? fallbackAgent?.name });
  // Logos go by the list's `logo`, not the id: the run names its agent, the list draws it.
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agent: AgentLogoProps["agent"] = agentList.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const personName = run.run?.startedBy.name ?? replies[0]?.author.name ?? "";
  const personId = run.run?.startedBy.userId ?? replies[0]?.author.userId ?? null;
  const active = isRunActive(run);
  const { shared } = useSharedChat();
  const forViewer = personId === viewerId;

  // A run sent to a remote runner (W103): while it waits for the runner, and once the runner ended it.
  // Members see no runners: the line names none then.
  const { workspace } = useActiveWorkspace();
  const { runners } = useRunners(workspaceId, workspace.role);
  const runnerId = run.run?.sandbox?.kind === "runner" ? (run.run.sandbox.runnerId ?? null) : null;
  const runner = runnerOf(runners, runnerId);
  const status = run.status ?? run.run?.status ?? null;
  const onRunner = Boolean(runnerId) && active;
  const now = useNow(15_000, onRunner);
  const wait = onRunner ? runnerWait({ status, createdAt: run.run?.createdAt, runnerId }, runner, new Date(now)) : null;
  const ending = status === "failed" && !run.endHidden ? runnerEnding(run.error ?? run.run?.error, { onRemoteRunner: Boolean(runnerId) }) : null;
  const runnerName = ending ? endingRunnerName(ending, runner) : null;
  // A run on its person's own Mac (W119): "on Alex's Mac", and while the Mac sleeps, its person's choice.
  const stepCount = run.blocks.reduce((count, block) => count + (block.kind === "steps" ? block.steps.length : 0), 0);
  const onMac = useMacRun(run.run, active ? status : null, viewerId, stepCount);
  // In a shared chat the first step says whose access the agent works with (W28).
  const accessNote = shared && personName ? `with ${forViewer ? "your" : `${firstName(personName)}'s`} access` : null;

  // The header's line: how long it has worked, and what it cost or who pays (W119's plan words).
  const ticking = active && status !== "queued";
  const clock = useNow(1_000, ticking);
  const running = useQuery({ ...runningQuery(workspaceId), enabled: false });
  const listedCost = running.data?.find((entry) => entry.id === runId)?.costUsd;
  const waitingOn = pendingApprovals(run)
    .filter((approval) => !approval.plugin?.waiting)
    .at(-1);
  const statusLine = run.run
    ? runStatusLine({
        runId,
        active: ticking,
        startedAt: run.run.startedAt ?? (ticking ? run.run.createdAt : null),
        finishedAt: run.run.finishedAt,
        now: clock,
        costCents: run.usage?.costCents ?? (typeof listedCost === "number" ? listedCost * 100 : run.run.usage.costCents),
        planText: planText(run.run),
        waiting: waitingOn
          ? { mine: waitingOn.requestedFor.userId === viewerId, who: firstName(waitingOn.requestedFor.name), title: waitingOn.hidden ? "" : waitingOn.title }
          : null,
      })
    : null;
  const statusText =
    statusLine && (ticking || run.ended) ? (
      <span
        // The tokens, for people who want them (what the end of a run used to say). Not a live
        // region: it counts every second.
        title={run.ended ? usageLine(run.usage) || undefined : undefined}
        className={cn("ml-auto min-w-0 truncate text-xs tabular-nums", statusLine.tone === "waiting" ? "font-medium text-warning" : "text-muted-foreground")}
      >
        <SpokenAs spoken={statusLine.spoken}>{statusLine.text}</SpokenAs>
      </span>
    ) : null;

  // `cancel`: a plan card's Cancel, which ends the run (./plan-card.tsx).
  const decide = (approvalId: string, decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => {
    store
      .decide(runId, approvalId, decision, { message, inputs, cancel: options?.cancel, by: { userId: viewerId, name: "" } })
      .then(() => onDenyingChange(null))
      .catch((error: unknown) => toast.error("Couldn't answer", { description: errorText(error) }));
  };

  if (run.hidden) return <HiddenRun run={run} agentName={agentName} personName={personName} />;

  // A finished run in the reader's own chat folds into one line (First Light); shared chats and
  // runs their runner ended keep their header.
  const folds = !shared && !ending && !ticking && run.ended && Boolean(statusLine);
  const showWork = !folds || workOpen;

  const loaded = run.lastSeq > 0;
  const stop = () => void store.stop(runId).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: errorText(error) }));
  // Where it ran when that isn't where it was sent, and who pays now; or what it waits for (contracts/run-locations.md).
  const placeNote = (fields: NonNullable<RunState["run"]>) => (
    <RunPlaceNoteView fields={fields} mine={forViewer} workspaceName={workspace.name} agentName={agentName} harness={fields.agent.harness} />
  );
  // A note that it went elsewhere says where it is: a queued run then needs no second line.
  const noted = Boolean(run.run && !run.run.waiting && runPlaceNote(run.run, { mine: forViewer, workspaceName: workspace.name }));
  const queuedOn = run.run?.location && run.run.location.kind !== "cloud" ? run.run.location.name : null;
  // Everything between two of the agent's messages folds into one work line; the plan sits above
  // the newest one; a card waiting for an answer stands below its line, and folds in once answered.
  const pieces = loaded ? runPieces(run) : [];
  const planAt = pieces.findLastIndex((piece) => piece.kind === "work");
  const firstWork = pieces.find((piece) => piece.kind === "work")?.key;
  // The checklist opens while the agent works, so people follow it item by item (contracts/builtin-agent.md, "Checklist").
  const plan = run.plan?.length ? <PlanLine key="plan" entries={run.plan} defaultOpen={active} /> : null;
  // The agents it started (features/swarms), live: after the line that started them, else last.
  const agentsAt = startPieceIndex(pieces);
  const agents = <ChatAgentsCard key="agents" run={run} workspaceId={workspaceId} viewerId={viewerId} openPath={openPath} reports={reports} />;
  const body = (
    <>
      {run.run && !run.run.waiting ? placeNote(run.run) : null}
      {/* Why it has no repo checkouts, before its work (`run.notice`). */}
      {run.notice ? <RunNoticeLine notice={run.notice} /> : null}
      {loaded ? (
        <>
          {planAt === -1 && showWork ? plan : null}
          {pieces.map((piece, index) => {
            if (piece.kind === "work") {
              const line = showWork ? (
                <WorkLineView key={piece.key} line={piece.line} run={run} viewerId={viewerId} accessNote={piece.key === firstWork ? accessNote : null} />
              ) : null;
              const shown = [index === planAt && showWork ? plan : null, line].filter(Boolean);
              return index === agentsAt ? [...shown, agents] : shown.length === 1 ? shown[0] : shown;
            }
            if (piece.kind === "text") {
              const block = piece.block;
              if (block.hidden) return <HiddenAnswer key={piece.key} sources={block.hidden} dataSources={block.hiddenDataSources} plugins={block.hiddenPlugins} />;
              return <ChatMarkdown key={piece.key} text={block.text} reading />;
            }
            // What it did on its own that can be undone: Undo is for the person it works for, as cards are.
            if (piece.kind === "done") return <DoneLine key={piece.key} action={piece.action} canUndo={forViewer} />;
            // A person's message it got while it worked, where it came in (./run-messages.ts).
            if (piece.kind === "message") {
              const message = sent.find((item) => item.id === piece.block.messageId) ?? null;
              return <SentInRun key={piece.key} block={piece.block} message={message} shared={shared} onOpen={openFile} />;
            }
            if (piece.kind === "routed") return <RoutedLine key={piece.key} text={piece.text} />;
            const approval = run.approvals[piece.approvalId];
            if (!approval) return null;
            return (
              <ApprovalBlock
                key={piece.key}
                approval={approval}
                run={run}
                agent={agent}
                agentName={agentName}
                viewerId={viewerId}
                denying={denyingId === approval.id}
                onDenyingChange={(denying) => onDenyingChange(denying ? approval.id : null)}
                onDecide={(decision, message, inputs, options) => decide(approval.id, decision, message, inputs, options)}
                onStop={active ? stop : undefined}
              />
            );
          })}
        </>
      ) : (
        byTime([...replies, ...sent]).map((reply) =>
            reply.role === "user" ? (
              <SentInRun key={reply.id} block={{ text: reply.content, author: null }} message={reply} shared={shared} onOpen={openFile} />
            ) : reply.hidden ? (
              <HiddenAnswer key={reply.id} sources={reply.sources} dataSources={reply.dataSources} plugins={reply.plugins} />
            ) : (
              <ChatMarkdown key={reply.id} text={reply.content} reading />
            ),
          )
      )}
      {/* Messages it got whose events don't say where (an older server, or events still loading). */}
      {loaded
        ? unplacedSent(sent, pieces).map((message) => (
            <SentInRun key={message.id} block={{ text: message.content, author: null }} message={message} shared={shared} onOpen={openFile} />
          ))
        : null}

      {agentsAt === -1 ? agents : null}

      {onMac.wait ? (
        <MacWaitCard
          wait={onMac.wait}
          choice={onMac.choice}
          onFinishInCloud={onMac.onFinishInCloud}
          finishing={onMac.finishing}
          onWait={onMac.onWait}
          cloudCost={onMac.cloudCost}
        />
      ) : wait ? (
        <RunnerWaitNotice
          wait={wait}
          runner={runner}
          onStop={forViewer ? stop : undefined}
          stopping={run.stopping}
          stopKeys={live ? "mod+." : undefined}
        />
      ) : active && run.run?.waiting ? (
        placeNote(run.run)
      ) : active && run.status === "queued" && !noted && !run.blocks.some((block) => block.kind !== "text" || block.text.trim()) ? (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <RunStatusIcon status="queued" />
          {queuedOn ? `Waiting for ${queuedOn} to start ${agentName}` : `Queued, waiting for ${agentName} to start`}
        </span>
      ) : !loaded && active && run.status !== "queued" ? (
        // Before its events load: the sea says it works (once they do, the work line says what).
        <span className="flex items-center gap-2 text-xs text-tint-foreground">
          <HalftoneSea state="working" size="row" />
          <WorkingWord runId={runId} />
        </span>
      ) : null}

      {active && run.stream === "reconnecting" ? (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Connection lost. Reconnecting
        </span>
      ) : null}

      <RunEnd
        run={run}
        viewerId={viewerId}
        workspaceId={workspaceId}
        openPath={openPath}
        ending={ending}
        onStartAgain={forViewer && onStartAgain ? () => onStartAgain(runId) : undefined}
        onStartElsewhere={forViewer && onStartElsewhere ? () => onStartElsewhere(runId) : undefined}
        // The header (or the folded line's tooltip) says how long it worked and what it cost; a card its runner ended has no such line.
        showUsage={Boolean(ending) || (!statusText && !folds)}
        review={forViewer}
      />
      {/* What its turns changed in each repo (G1, contracts/git-changes.md): its `git.changes` events, or the run's changes once its chat has a branch. */}
      {gitPreview() && (run.gitChanges?.length || run.run?.chatId) ? (
        <RunChangesSummary runId={runId} chatId={run.run?.chatId ?? null} events={run.gitChanges ?? []} personId={personId} viewerId={viewerId} />
      ) : null}
      {/* Copy, the thumbs, ··· and what it used, under a finished answer (First Light, "Conversation"). */}
      <RunAnswerActions run={run} replies={replies} openPath={openPath} />
    </>
  );

  if (shared) {
    // W28: the agent's mark at the left, its name, whose access, and when, like a person's line.
    return (
      <ChatItemsProvider>
        <AgentReply aria-label={`${agentName} for ${forViewer ? "you" : firstName(personName) || "its person"}`}>
          <ChatLine mark={<AgentLogo agent={agent} size={28} builtInMark="sparkle" />} className="[&>div]:gap-4">
            <LineHeader name={agentName} at={run.run?.createdAt ?? replies[0]?.createdAt}>
              {personName ? <ForChip name={personName} isViewer={forViewer} /> : null}
              {onMac.mac && !ending ? <MacChip name={onMac.mac.name} /> : null}
              {ending ? <EndedBadge /> : statusText}
            </LineHeader>
            {body}
          </ChatLine>
        </AgentReply>
      </ChatItemsProvider>
    );
  }
  if (ending) {
    // W103: a run its runner ended is a card of its own, with Start again on ⌘↵ while focus is in it.
    return (
      <ShortcutScope
        render={<article />}
        aria-label={`${agentName} on ${runnerName}, ended`}
        className="flex flex-col rounded-xl border border-destructive/25 bg-background"
      >
        <header className="flex h-10 items-center gap-2 border-b border-border px-3">
          <AgentLogo agent={agent} size={18} builtInMark="sparkle" />
          <span className="text-sm font-semibold text-foreground">{agentName}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">on {runnerName}</span>
          <EndedBadge />
        </header>
        <ChatItemsProvider>
          <div className="flex flex-col gap-4 p-3">{body}</div>
        </ChatItemsProvider>
      </ShortcutScope>
    );
  }
  if (folds && run.run) {
    // "Worked for 42 seconds ›": the header and the work lines, folded into one line that opens them.
    const canOpen = pieces.some((piece) => piece.kind === "work") || Boolean(plan);
    const worked = workedLine({ agentName: isBuiltInAgent(agent) ? null : agentName, startedAt: run.run.startedAt, finishedAt: run.run.finishedAt });
    const details = [planText(run.run), usageLine(run.usage)].filter(Boolean).join(" · ") || undefined;
    const line = (
      <>
        <span className="truncate">{worked}</span>
        {canOpen ? (
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.6} aria-hidden className={cn("size-3.5 shrink-0 transition-transform", workOpen && "rotate-90")} />
        ) : null}
      </>
    );
    return (
      <ChatItemsProvider>
        <AgentReply aria-label={`${agentName} for ${firstName(personName) || "you"}`}>
          <header className="flex h-6 min-w-0 items-center gap-2">
            {canOpen ? (
              <button
                type="button"
                aria-expanded={workOpen}
                title={details}
                onClick={() => setWorkOpen((open) => !open)}
                className="flex min-w-0 items-center gap-1.5 rounded-sm text-xs tracking-[-0.01em] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
              >
                {line}
              </button>
            ) : (
              <span title={details} className="flex min-w-0 items-center gap-1.5 text-xs tracking-[-0.01em] text-muted-foreground">
                {line}
              </span>
            )}
            {onMac.mac ? <MacChip name={onMac.mac.name} /> : null}
            {/* At the right, while something it changed waits for the reader's Keep or Rewind (First Light, "Agent activity"). */}
            {forViewer && !run.endHidden ? <ViewChanges runId={runId} paths={run.changedFiles} openPath={openPath} /> : null}
          </header>
          {body}
        </AgentReply>
      </ChatItemsProvider>
    );
  }
  return (
    <ChatItemsProvider>
      <AgentReply aria-label={`${agentName} for ${firstName(personName) || "you"}`}>
        <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {/* The sea moves while the agent works and lies flat once it is done. */}
          <HalftoneSea state={ticking ? "working" : "done"} size="header" label={ticking ? "Working" : undefined} />
          <span className="min-w-0 truncate text-sm font-medium text-foreground">{agentName}</span>
          {personName ? <span className="shrink-0 text-xs text-muted-foreground">for {firstName(personName)}</span> : null}
          {onMac.mac ? <MacChip name={onMac.mac.name} /> : null}
          {statusText}
        </header>
        {body}
      </AgentReply>
    </ChatItemsProvider>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}

function ApprovalBlock({
  approval,
  run,
  agent,
  agentName,
  viewerId,
  denying,
  onDenyingChange,
  onDecide,
  onStop,
}: {
  approval: NonNullable<RunState["approvals"][string]>;
  run: RunState;
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => void;
  /** Stops the run (a hidden card that waits for the reader offers Stop). */
  onStop?: () => void;
}) {
  const now = useNow(1_000, approval.status === "pending" && Boolean(approval.expiresAt));
  const expired = approval.status === "pending" && Boolean(approval.expiresAt) && timeLeft(approval.expiresAt, now) === null;
  // A card hidden from this reader shows nothing of what it asks, asked or answered. When it
  // waits for them, they can still deny it (⌘⌫); Allow stays off, and Stop works as ever.
  if (approval.hidden) {
    const waitsForViewer = approval.status === "pending" && !expired && approval.requestedFor.userId === viewerId;
    return waitsForViewer ? (
      <HiddenApprovalCard
        approval={approval}
        agentName={agentName}
        deciding={run.deciding[approval.id]}
        denying={denying}
        onDenyingChange={onDenyingChange}
        onDecide={onDecide}
        onStop={onStop}
        stopping={run.stopping}
      />
    ) : (
      <HiddenApprovalRow approval={approval} by={run.decidedBy[approval.id]} viewerId={viewerId} expired={expired} />
    );
  }
  if (approval.status !== "pending" || expired) {
    return <ApprovalOutcomeRow approval={approval} by={run.decidedBy[approval.id]} viewerId={viewerId} expired={expired} />;
  }
  return (
    <ApprovalCard
      approval={approval}
      run={run.run}
      agent={agent}
      agentName={agentName}
      viewerId={viewerId}
      deciding={run.deciding[approval.id]}
      denying={denying}
      onDenyingChange={onDenyingChange}
      onDecide={onDecide}
    />
  );
}

/** How the run ended: the reason it failed or stopped, the files it changed, what it used. */
function RunEnd({
  run,
  viewerId,
  workspaceId,
  openPath,
  ending,
  onStartAgain,
  onStartElsewhere,
  showUsage = true,
  review = false,
}: {
  run: RunState;
  viewerId: string;
  workspaceId: string;
  openPath: (path: string) => void;
  /** Its remote runner ended it (W103): the reason comes with Start again and Start elsewhere. */
  ending?: RunnerEnding | null;
  onStartAgain?: () => void;
  onStartElsewhere?: () => void;
  /** The tokens, cost and time line; off where the run's header says them. */
  showUsage?: boolean;
  /** The run was for the reader: its files waiting for their Keep or Rewind show in a card. */
  review?: boolean;
}) {
  // A failed run shows what it got done the same way a finished one does (runEndParts).
  const end = runEndParts(run);
  if (!end) return null;
  if (end.hidden) return <HiddenRunEnd run={run} hidden={end.hidden} dataSources={end.hiddenDataSources} plugins={end.hiddenPlugins} durationMs={end.durationMs} />;

  return (
    <div className="flex flex-col gap-2">
      {end.error && ending ? (
        <RunnerEndedBody
          error={end.error}
          ending={ending}
          context={endedContext(run)}
          onStartAgain={onStartAgain}
          onStartElsewhere={onStartElsewhere}
        />
      ) : end.error ? (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="mt-px size-4 shrink-0" />
          <span>{end.error}</span>
        </p>
      ) : null}
      {end.planLimit ? <p className="pl-6 text-xs text-muted-foreground">{planLimitLine(end.planLimit)}</p> : null}
      {end.stopped ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <RunStatusIcon status="stopped" />
          <span>
            <SummaryText text={stoppedLine(run, viewerId)} />
          </span>
        </p>
      ) : null}
      {/* A budget stopped it: its person can ask to carry on (features/spend, W44). */}
      {end.stopped ? <BudgetStopNotice runId={run.runId} summary={run.summary} startedBy={run.run?.startedBy.userId} viewerId={viewerId} /> : null}
      {end.summary ? (
        <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
          <SummaryText text={end.summary} />
        </p>
      ) : null}
      {end.conflicts.length > 0 ? (
        <p className="flex items-start gap-2 text-xs text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            Not saved, because someone else changed {end.conflicts.length === 1 ? "it" : "them"} during the run:{" "}
            {end.conflicts.map(baseName).join(", ")}
          </span>
        </p>
      ) : null}
      {end.changedFiles.length > 0 ? (
        <ChangedFiles paths={end.changedFiles} workspaceId={workspaceId} openPath={openPath} runId={review ? run.runId : null} />
      ) : null}
      {end.usage && showUsage ? <span className="text-xs text-muted-foreground">{end.usage}</span> : null}
    </div>
  );
}

/**
 * How a run ended, for a reader it used folders or data sources they can't see (W28, W31): that it
 * finished or failed, and how long it took, with its summary, error and changed files hidden.
 */
function HiddenRunEnd({
  run,
  hidden,
  dataSources,
  plugins,
  durationMs,
}: {
  run: RunState;
  hidden: readonly string[];
  dataSources: readonly string[] | null;
  plugins: readonly string[] | null;
  durationMs: number | null;
}) {
  const status = run.status === "failed" ? "failed" : run.status === "stopped" ? "stopped" : "finished";
  const lead = hiddenEndLead(status, durationMs !== null && durationMs >= 1000 ? duration(durationMs) : null);
  const places = hiddenPlaces(hidden, dataSources, plugins);
  return (
    <p className="flex min-h-4.5 flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-0.5 text-xs">
      {status === "failed" ? (
        <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-destructive" />
      ) : status === "stopped" ? (
        <RunStatusIcon status="stopped" />
      ) : (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
      )}
      <span className="shrink-0 text-foreground">{lead}</span>
      <span className="shrink-0 text-muted-foreground">·</span>
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      {status === "failed" ? (
        <>
          <span className="shrink-0 text-muted-foreground">Error hidden, it used</span>
          <PlaceList places={places} />
        </>
      ) : (
        <span className="text-muted-foreground">Summary and changed files hidden</span>
      )}
    </p>
  );
}

/** "Ran 6 min before it ended", or "Never started" for a run no runner picked up. */
function endedContext(run: RunState): string | null {
  const ran = ranFor(run.run?.startedAt, run.run?.finishedAt);
  if (ran) return ran.charAt(0).toUpperCase() + ran.slice(1);
  return run.run && !run.run.startedAt ? "Never started" : null;
}

function stoppedLine(run: RunState, viewerId: string): string {
  const summary = run.summary ?? "";
  // A budget stop says why in its summary; a person's stop says who.
  if (/limit/i.test(summary)) return summary;
  if (run.stoppedBy) return run.stoppedBy.userId === viewerId ? "Stopped by you" : `Stopped by ${firstName(run.stoppedBy.name)}`;
  return summary || "Stopped";
}

/**
 * The files a run changed. Each opens in the editor, where Keep and Rewind wait for the agent's
 * changes: a real link, so ⌘ or Ctrl or the middle button opens it in a new tab. A file that is
 * gone stays words.
 */
function ChangedFiles({
  paths,
  workspaceId,
  openPath,
  runId = null,
}: {
  paths: readonly string[];
  workspaceId: string;
  openPath: (path: string) => void;
  /** The reader's own run: its files waiting for their Keep or Rewind show in the review card, the rest as chips. */
  runId?: string | null;
}) {
  // The tree a gallery gives (./item-cards), else the live one.
  const live = useTreeState();
  const items = useChatItems();
  const tree = items?.tree ?? live;
  const files = useFilesState(workspaceId);
  const { workspace } = useActiveWorkspace();
  // Where each opens from the activity the tab shows (shell/open-item.ts): a design in Files stays in Files.
  const from = useCurrentActivity();
  const waiting = useWaitingFiles(runId, paths);
  const waitingPaths = new Set(waiting.map((file) => file.path));
  const chips = paths.filter((path) => !waitingPaths.has(path));
  const card: FileReviewCardProps = {
    files: waiting,
    tree,
    hrefOf: (row) => openingHref(workspace.slug, openingOf(from, { kind: "node", node: row.node }, { tree, chat: items?.chatId })),
    onOpen: (row) => openPath(row.path),
  };
  return (
    <>
      {waiting.length === 0 ? null : items?.review ? (
        // A gallery's files: drawn, not kept or rewound.
        <FileReviewCardView {...card} onKeep={() => {}} onRewind={() => {}} />
      ) : (
        <FileReviewCard {...card} />
      )}
      {chips.length > 0 ? <ChangedChips paths={chips} tree={tree} files={files} workspaceSlug={workspace.slug} from={from} chatId={items?.chatId} openPath={openPath} /> : null}
    </>
  );
}

/** The run's other changed files, as chips that open them. */
function ChangedChips({
  paths,
  tree,
  files,
  workspaceSlug,
  from,
  chatId,
  openPath,
}: {
  paths: readonly string[];
  tree: ReturnType<typeof useTreeState>;
  files: ReturnType<typeof useFilesState>;
  workspaceSlug: string;
  from: ReturnType<typeof useCurrentActivity>;
  chatId: string | null | undefined;
  openPath: (path: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="pr-0.5 text-xs text-muted-foreground">Changed</span>
      {paths.map((path) => {
        const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
        const gone = tree.loaded && !node;
        const review = node ? showsAgentEdit(node, files.kept[node.id] ?? null) : false;
        const chip =
          "flex h-[22px] max-w-64 items-center gap-1.5 rounded-sm border border-border bg-muted pr-1.5 pl-1.5 text-sm text-foreground no-underline transition-colors outline-none hover:bg-accent focus-visible:border-border-focus";
        return (
          <Tooltip key={path}>
            <TooltipTrigger
              render={
                node ? (
                  <a
                    href={openingHref(workspaceSlug, openingOf(from, { kind: "node", node }, { tree, chat: chatId }))}
                    data-changed-file={path}
                    onClick={(event) => openHere(event, () => openPath(path))}
                    className={chip}
                  />
                ) : (
                  <span data-changed-file={path} aria-disabled={gone || undefined} className={cn(chip, "text-muted-foreground hover:bg-muted")} />
                )
              }
            >
              <FileIcon name={baseName(path)} strokeWidth={1.75} className="size-3.5 shrink-0" />
              <span className="truncate">{baseName(path)}</span>
              {review ? <span aria-label="Waiting for Keep or Rewind" className="size-1.5 shrink-0 rounded-full bg-agent" /> : null}
            </TooltipTrigger>
            <TooltipContent side="top">
              {gone ? "Not in the workspace any more" : review ? `Review in ${folderLabel(path) || "the editor"}` : folderLabel(path) || path}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Someone else's chat run, seen by an owner or admin: that it exists, its status and cost, and Stop. */
function HiddenRun({ run, agentName, personName }: { run: RunState; agentName: string; personName: string }) {
  const store = useRunsStore();
  const status = run.status ?? "queued";
  const active = isRunActive(run);
  const cost = run.run?.usage.costCents;
  return (
    <RunList>
      <RunRow
        agentName={agentName}
        startedFor={firstName(personName)}
        status={status === "waiting_helpers" ? "running" : status}
        activity={`Only ${firstName(personName) || "its person"} can see what it does`}
        meta={
          active ? (
            <Button
              size="sm"
              variant="ghost"
              loading={run.stopping}
              onClick={() =>
                void store.stop(run.runId).catch((error: unknown) => toast.error("Couldn't stop the run", { description: errorText(error) }))
              }
            >
              Stop
            </Button>
          ) : isMacRun(run.run) ? (
            macPlanText(run.run)
          ) : typeof cost === "number" && cost > 0 ? (
            `$${(cost / 100).toFixed(2)}`
          ) : undefined
        }
      />
    </RunList>
  );
}

/** Messages oldest first, as the chat has them. */
function byTime(messages: readonly Message[]): Message[] {
  return [...messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** The messages a run got that none of its pieces places. */
function unplacedSent(sent: readonly Message[], pieces: readonly RunPiece[]): Message[] {
  const placed = new Set(pieces.flatMap((piece) => (piece.kind === "message" ? [piece.block.messageId] : [])));
  return sent.filter((message) => !placed.has(message.id));
}
