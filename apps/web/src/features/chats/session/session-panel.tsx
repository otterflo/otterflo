import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { Kbd } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { AlertCircleIcon, Cancel01Icon, Copy01Icon, HugeiconsIcon, LockKeyIcon, StopIcon } from "@otterflo/ui/lib/icons";
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import { macOfRun, onMacText } from "@/features/runners/macs";
import { DoneLine } from "@/features/runs/done-line";
import { SummaryText } from "@/features/runs/summary-text";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { AgentsTree } from "@/features/swarms/agents-tree";
import { FollowUpNote } from "@/features/swarms/follow-up-note";
import { agentDisplayName } from "@/lib/agents";
import { routedLine } from "@/lib/effort";
import { WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";
import { isAskRun } from "../approval-text";
import { ChatItemsProvider } from "../chat-markdown";
import { firstName } from "../format";
import { hiddenNames, stepRows } from "../hidden-text";
import { TroubleLine } from "../run-end";
import { isRunActive, type RunState } from "../run-state";
import type { Approval } from "../run-types";
import { SentMessageNote } from "../sent-while-working";
import { useNow } from "../use-now";
import { useRun } from "../use-runs";
import { answerIcon, HiddenStepsRow, NameText, rowMark, StepRow, ThoughtRow, waitingOf, WorkRow } from "../work-line";
import { approvalPath, childSteps, planText, runStatusLine, titleParts } from "../work-lines";
import { SpokenAs } from "../working-word";
import { runCostLine, runSteps, sessionLog, sessionSummary } from "./posts";

/*
 * Every step of a run, in the panel at the right of the chat ("See every step"): what it did, its own
 * notes, the approvals it asked for and how it ended, each as the reader may see them (the API hides
 * the parts of a shared chat they can't open).
 */

export function SessionPanel({
  runId: leadRunId,
  workspaceId,
  viewerId,
  onClose,
  covering,
}: {
  runId: string;
  workspaceId: string;
  viewerId: string;
  onClose: () => void;
  /** Over the chat (too narrow for both, or a narrow screen) rather than beside it. */
  covering: boolean;
}) {
  // A lead's agents in a tree above its steps; picking one shows its own steps here (features/swarms).
  const [picked, setPicked] = useState<{ lead: string; run: string } | null>(null);
  const runId = picked?.lead === leadRunId ? picked.run : leadRunId;
  const run = useRun(runId);
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agentName = agentDisplayName({ id: run.run?.agent.id ?? null, name: run.run?.agent.name });
  const model = run.run ? (agentList.data?.flatMap((entry) => entry.models).find((item) => item.id === run.run!.model.id)?.name ?? run.run.model.id) : null;
  const active = isRunActive(run);
  const now = useNow(1_000, active);
  const mac = macOfRun(run.run);
  const place = mac ? onMacText(mac.name) : run.run?.location && run.run.location.kind !== "cloud" ? `on ${run.run.location.name}` : null;

  const copy = () => {
    void navigator.clipboard
      ?.writeText(sessionLog(run, agentName))
      .then(() => toast.success("Copied the steps"))
      .catch(() => toast.error("Couldn't copy the steps"));
  };

  return (
    <SessionPanelBody
      run={run}
      agentName={agentName}
      model={model}
      place={place}
      viewerId={viewerId}
      covering={covering}
      now={now}
      onClose={onClose}
      onCopy={copy}
      tree={<AgentsTree leadRunId={leadRunId} shownRunId={runId} onPick={(run) => setPicked({ lead: leadRunId, run })} />}
    />
  );
}

/** The line under the agent's name: its model, "Ask" for a run in Ask (contracts/agent-runs.md, "Ask"), whose access, what it used. */
export function sessionMeta(parts: { model: string | null; ask: boolean; access: string | null; cost: string | null }): string[] {
  return [parts.model, parts.ask ? "Ask" : null, parts.access, parts.cost].filter((part): part is string => Boolean(part));
}

/** What SessionPanel shows, from the run's state: no data of its own, so the dev preview can draw it. */
export function SessionPanelBody({
  run,
  agentName,
  model,
  place = null,
  viewerId,
  covering,
  now,
  onClose,
  onCopy,
  tree,
}: {
  run: RunState;
  agentName: string;
  /** The model's name, else its id. */
  model: string | null;
  /** Where it runs, when that isn't Otterflo's own cloud: "on Sam's Mac". */
  place?: string | null;
  viewerId: string;
  covering: boolean;
  now: number;
  onClose: () => void;
  onCopy: () => void;
  /** A lead's agents, above its steps. */
  tree?: ReactNode;
}) {
  const steps = runSteps(run);
  const person = run.run?.startedBy;
  const access = person ? `with ${person.userId === viewerId ? "your" : `${firstName(person.name)}'s`} access` : null;
  const meta = sessionMeta({ model, ask: isAskRun(run.run), access: [place, access].filter(Boolean).join(" ") || null, cost: null });
  const status = standing(run, viewerId, now);

  return (
    <aside data-session-panel aria-label={`${agentName}'s steps`} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header {...windowDragRegion()} className="flex h-(--top-row) shrink-0 items-center gap-1 pr-2.5 pl-4">
        <h2 className="text-sm font-medium text-foreground">Steps</h2>
        <span className="flex-1 pl-1 text-sm text-muted-foreground tabular-nums">{steps.length || ""}</span>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Copy the steps" onClick={onCopy} disabled={!run.lastSeq} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent side="bottom">Copy the steps</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={covering ? "Back to the chat" : "Close the steps"} onClick={onClose} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent side="bottom" className="flex items-center gap-2">
            {covering ? "Back to the chat" : "Close the steps"}
            <Kbd keys="mod+shift+s" size="xs" variant="quiet" />
          </TooltipContent>
        </Tooltip>
        <WindowControlsSlot />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 pb-6">
        {tree}
        <div className="flex min-w-0 gap-2.5">
          <Face agent={{ harness: run.run?.agent.harness ?? run.run?.agent.id, name: agentName }} aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span dir="auto" className="max-w-full min-w-0 truncate text-sm font-medium text-foreground">
                {agentName}
              </span>
              <span className={cn("text-xs", status.mine ? "font-medium text-warning" : "text-muted-foreground")}>{status.words}</span>
            </span>
            {meta.length ? <span className="text-xs text-muted-foreground">{meta.join(" · ")}</span> : null}
          </div>
        </div>

        {run.hidden ? (
          <TroubleLine icon={LockKeyIcon}>Only {person ? firstName(person.name) : "its person"} and the people the chat is shared with can see its steps</TroubleLine>
        ) : run.lastSeq === 0 ? (
          <p className="text-sm text-muted-foreground">{run.stream === "not_found" ? "This run isn't here anymore." : "Loading the steps"}</p>
        ) : (
          <SessionBlocks run={run} viewerId={viewerId} />
        )}

        <SessionEnd run={run} viewerId={viewerId} />
      </div>
    </aside>
  );
}

/** How the run stands: "Paddling for 42s · $0.04", "Waiting for you · Save plan.md", "Worked for 1m 12s", or how it ended. */
function standing(run: RunState, viewerId: string, now: number): { words: ReactNode; mine: boolean } {
  if (run.status === null) return { words: null, mine: false };
  if (run.status === "queued") return { words: "Queued", mine: false };
  if (run.status === "waiting_helpers") return { words: "Waiting for its subagents", mine: false };
  if (run.status === "failed" || run.status === "stopped") return { words: [run.status === "failed" ? "Failed" : "Stopped", runCostLine(run, now)].filter(Boolean).join(" · "), mine: false };
  const card = run.status === "waiting_approval" ? Object.values(run.approvals).findLast((approval) => approval.status === "pending") : undefined;
  const mine = card?.requestedFor.userId === viewerId;
  const line = runStatusLine({
    runId: run.runId,
    active: isRunActive(run),
    startedAt: run.run?.startedAt ?? run.run?.createdAt,
    finishedAt: run.run?.finishedAt,
    now,
    costCents: (run.usage ?? run.run?.usage)?.costCents,
    planText: run.run ? planText(run.run) : null,
    waiting: card ? { mine, who: firstName(card.requestedFor.name) || "an answer", title: card.hidden ? "" : card.title } : null,
  });
  return { words: <SpokenAs spoken={line.spoken}>{line.text}</SpokenAs>, mine };
}

/** The run's steps, notes and approvals, in the order they happened. */
function SessionBlocks({ run, viewerId }: { run: RunState; viewerId: string }) {
  if (!run.blocks.length) {
    return <p className="text-sm text-muted-foreground">{isRunActive(run) ? "No steps yet" : "It took no steps."}</p>;
  }
  // A script's calls stand under the script.
  const calls = childSteps(run);
  return (
    <ChatItemsProvider>
      <ol aria-label="Steps" className="-mx-1.5 flex min-w-0 flex-col">
        {run.blocks.map((block) => {
          if (block.kind === "thought") return <ThoughtRow key={block.key} thought={block} />;
          if (block.kind === "text") {
            if (block.hidden) return <HiddenNote key={block.key} names={hiddenNames(block.hidden, block.hiddenDataSources, block.hiddenPlugins)} />;
            return block.text.trim() ? (
              // Its own words, between the steps they came with.
              <li key={block.key} dir="auto" className="py-1.5 ps-[30px] pe-1.5 text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
                {block.text.trim()}
              </li>
            ) : null;
          }
          if (block.kind === "steps") {
            const own = block.steps.filter((step) => !(step.parentStepId && step.hidden === undefined && calls.parents.has(step.parentStepId)));
            return stepRows(own, (step) => waitingOf(run, step, viewerId) !== null).map((row) =>
              row.type === "hidden" ? (
                <HiddenStepsRow key={row.key} steps={row.steps} place={row.place} run={run} viewerId={viewerId} />
              ) : (
                <StepRow key={row.key} step={row.step} calls={calls.of.get(row.step.stepId)} run={run} viewerId={viewerId} narrow />
              ),
            );
          }
          // A lead's message to this agent, where it came in (features/swarms).
          if (block.kind === "follow_up") return <Between key={block.key}><FollowUpNote block={block} /></Between>;
          // A person's message sent while it worked, where the agent got it (../run-messages.ts).
          if (block.kind === "message") return <Between key={block.key}><SentMessageNote block={block} /></Between>;
          // What it did on its own that can be undone: Undo is for the person it works for, as cards are.
          if (block.kind === "done") return <Between key={block.key}><DoneLine action={block.action} canUndo={run.run?.startedBy.userId === viewerId} /></Between>;
          // An Auto run moved to another model: a quiet line where it did.
          if (block.kind === "routed") {
            return run.run?.auto ? (
              <WorkRow key={block.key} icon={null} dim>
                {routedLine(block.routed)}
              </WorkRow>
            ) : null;
          }
          const approval = run.approvals[block.approvalId];
          return approval ? <ApprovalRow key={block.key} approval={approval} by={run.decidedBy[approval.id]} viewerId={viewerId} /> : null;
        })}
      </ol>
    </ChatItemsProvider>
  );
}

/** What isn't a step, with some air around it. */
const Between = ({ children }: { children: ReactNode }) => <li className="px-1.5 py-1.5">{children}</li>;

/** A part of a shared chat the reader can't see: where it worked, never what it did. */
function HiddenNote({ names }: { names: string | null }) {
  return (
    <WorkRow icon={rowMark(LockKeyIcon)} dim>
      Hidden: used {names || "a folder you can't open"}
    </WorkRow>
  );
}

/** An approval the run asked for: whom it asked, what, and how it went. The answer itself stays in the chat. */
function ApprovalRow({ approval, by, viewerId }: { approval: Approval; by: { userId: string; name: string } | null | undefined; viewerId: string }) {
  const mine = approval.requestedFor.userId === viewerId;
  const answerer = by ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
  const waits = approval.status === "pending";
  const outcome: Record<Approval["status"], string> = {
    pending: "Waiting",
    allowed: answerer ? `Allowed by ${answerer}` : "Allowed",
    denied: answerer ? `Denied by ${answerer}` : "Denied",
    expired: "Nobody answered",
    canceled: "Canceled",
  };
  return (
    <WorkRow icon={rowMark(answerIcon(approval), waits && mine ? "text-warning" : undefined)} meta={outcome[approval.status]} tone={waits && mine ? "waiting" : "quiet"}>
      Asked {mine ? "you" : firstName(approval.requestedFor.name)}:{" "}
      {approval.hidden ? (
        `hidden, used ${hiddenNames(approval.sources, approval.dataSources, approval.plugins) || "a folder you can't open"}`
      ) : (
        <NameText parts={titleParts(approval.title, approvalPath(approval))} />
      )}
    </WorkRow>
  );
}

/** How the run ended: its error, who stopped it, its own summary, and the files it changed. */
function SessionEnd({ run, viewerId }: { run: RunState; viewerId: string }) {
  if (!run.ended && run.status !== "stopped" && run.status !== "failed") return null;
  const hidden = run.endHidden;
  const summary = sessionSummary(run);
  const stopped = run.status === "stopped" && run.stoppedBy;
  if (run.status !== "failed" && !stopped && !hidden && !summary && !run.changedFiles.length) return null;
  return (
    <ChatItemsProvider>
      <div className="flex min-w-0 flex-col gap-2">
        {run.status === "failed" ? (
          <TroubleLine icon={AlertCircleIcon} failed>
            {hidden ? "It failed." : (run.error ?? "It failed.")}
          </TroubleLine>
        ) : null}
        {stopped ? <TroubleLine icon={StopIcon}>Stopped by {stopped.userId === viewerId ? "you" : firstName(stopped.name)}</TroubleLine> : null}
        {hidden ? (
          <TroubleLine icon={LockKeyIcon}>Hidden: used {hiddenNames(hidden, run.endHiddenDataSources, run.endHiddenPlugins) || "a folder you can't open"}</TroubleLine>
        ) : summary ? (
          <p dir="auto" className="text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
            <SummaryText text={summary} />
          </p>
        ) : null}
        {run.changedFiles.length ? (
          <p className={cn("text-sm text-muted-foreground", QUIET_LINKS)}>
            Changed{" "}
            <NameText parts={run.changedFiles.flatMap((path, index) => [index ? ", " : "", { text: path.split("/").pop() || path, path }].filter((part) => part !== ""))} />
          </p>
        ) : null}
      </div>
    </ChatItemsProvider>
  );
}
