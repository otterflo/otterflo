import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Clock01Icon,
  ComputerTerminal01Icon,
  Copy01Icon,
  Database01Icon,
  File01Icon,
  Globe02Icon,
  HugeiconsIcon,
  LockKeyIcon,
  Message01Icon,
  PencilEdit02Icon,
  Search01Icon,
  SecurityCheckIcon,
  Tick02Icon,
  UnavailableIcon,
  Wrench01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { initials } from "@/lib/api/use-workspace";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { AgentsTree } from "@/features/swarms/agents-tree";
import { FollowUpNote } from "@/features/swarms/follow-up-note";
import { SentMessageNote } from "../sent-while-working";
import { answerMeta, maskedFor } from "@/features/sources/step-answer";
import { StepAnswerView } from "@/features/sources/step-answer-view";
import { SummaryText } from "@/features/runs/summary-text";
import { baseName, firstName } from "../format";
import { hiddenNames } from "../hidden-text";
import { isRunActive, type RunState, type StepView } from "../run-state";
import type { Approval } from "../run-types";
import { useNow } from "../use-now";
import { useRun } from "../use-runs";
import { ChatItemsProvider } from "../chat-markdown";
import { NameText } from "../work-line";
import { stepNameOf, thoughtLabel } from "../work-lines";
import { WorkingWord } from "../working-word";
import { runCostLine, runSteps, sessionLog, sessionSummary, stepKind, type StepKind } from "./posts";
import { Kbd } from "@otterflo/ui/components/kbd";
import { WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";
import { routedLine } from "@/lib/effort";
import { isAskRun } from "../approval-text";
import { RoutedLine } from "../routed-line";
import { DoneLine } from "@/features/runs/done-line";

/*
 * A run's session (W47, "Session, steps open"), in the panel at the right of the chat: how the
 * agent got to its posts. Its steps, its own notes, the approvals it asked for and how it ended,
 * each as the reader may see them (the API hides the parts of a shared chat they can't open).
 */

const KIND_ICONS: Record<StepKind, IconSvgElement> = {
  read: File01Icon,
  query: Database01Icon,
  edit: PencilEdit02Icon,
  search: Search01Icon,
  post: Message01Icon,
  command: ComputerTerminal01Icon,
  web: Globe02Icon,
  other: Wrench01Icon,
};

export function SessionPanel({
  runId: leadRunId,
  workspaceId,
  viewerId,
  openPath,
  onClose,
  covering,
}: {
  runId: string;
  workspaceId: string;
  viewerId: string;
  openPath: (path: string) => void;
  onClose: () => void;
  /** Over the chat (too narrow for both, or a narrow screen) rather than beside it. */
  covering: boolean;
}) {
  // A lead's agents in a tree above its steps; picking one shows its own session here (features/swarms).
  const [picked, setPicked] = useState<{ lead: string; run: string } | null>(null);
  const runId = picked?.lead === leadRunId ? picked.run : leadRunId;
  const run = useRun(runId);
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agentId = run.run?.agent.id ?? null;
  const agentName = agentDisplayName({ id: agentId, name: run.run?.agent.name });
  const agent: AgentLogoProps["agent"] = agentList.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const model = run.run ? (agentList.data?.flatMap((entry) => entry.models).find((item) => item.id === run.run!.model.id)?.name ?? run.run.model.id) : null;
  const active = isRunActive(run);
  const now = useNow(1_000, active);

  const copy = () => {
    void navigator.clipboard
      ?.writeText(sessionLog(run, agentName))
      .then(() => toast.success("Copied the steps"))
      .catch(() => toast.error("Couldn't copy the steps"));
  };

  return (
    <SessionPanelBody
      run={run}
      agent={agent}
      agentName={agentName}
      model={model}
      viewerId={viewerId}
      covering={covering}
      now={now}
      onClose={onClose}
      onCopy={copy}
      openPath={openPath}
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
  agent,
  agentName,
  model,
  viewerId,
  covering,
  now,
  onClose,
  onCopy,
  openPath,
  tree,
}: {
  run: RunState;
  agent: AgentLogoProps["agent"];
  agentName: string;
  /** The model's name, else its id. */
  model: string | null;
  viewerId: string;
  covering: boolean;
  now: number;
  onClose: () => void;
  onCopy: () => void;
  openPath: (path: string) => void;
  /** A lead's agents, above its steps. */
  tree?: ReactNode;
}) {
  const steps = runSteps(run);
  const person = run.run?.startedBy;
  const meta = sessionMeta({ model, ask: isAskRun(run.run), access: person ? `with ${person.userId === viewerId ? "your" : `${firstName(person.name)}'s`} access` : null, cost: runCostLine(run, now) });

  return (
    <aside
      data-session-panel
      aria-label={`${agentName}'s steps`}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-background px-2", covering && "pt-1")}
    >
      <header {...windowDragRegion()} className="flex h-10 shrink-0 items-center gap-1.5 pl-2">
        <span className="text-sm font-semibold text-foreground">Steps</span>
        <span className="flex-1 text-sm text-muted-foreground tabular-nums">{steps.length || ""}</span>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copy the steps" onClick={onCopy} disabled={!run.lastSeq} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Copy log</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={covering ? "Back to the chat" : "Close the steps"} onClick={onClose} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} className="text-muted-foreground" />
          </TooltipTrigger>
          <TooltipContent className="flex items-center gap-2">
            {covering ? "Back to the chat" : "Close"}
            <Kbd keys="mod+shift+s" size="xs" variant="quiet" />
          </TooltipContent>
        </Tooltip>
        <WindowControlsSlot />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pt-1 pb-4">
        {tree}
        <div className="flex flex-col gap-1 px-1">
          <div className="flex min-w-0 items-center gap-2">
            <AgentLogo agent={agent} size={20} builtInMark="sparkle" />
            <span className="truncate text-sm font-semibold text-foreground">{agentName}</span>
            {person ? <ForChip name={person.name} mine={person.userId === viewerId} /> : null}
            <span
              className={cn(
                "ml-auto shrink-0 text-xs",
                run.status === "waiting_approval" ? "font-medium text-warning" : run.status === "running" ? "text-tint-foreground" : "text-muted-foreground",
              )}
            >
              {statusWord(run)}
            </span>
          </div>
          {meta.length ? <span className="text-xs text-muted-foreground">{meta.join(" · ")}</span> : null}
        </div>

        {run.hidden ? (
          <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            Only {person ? firstName(person.name) : "its person"} and the people the chat is shared with can see its steps
          </p>
        ) : run.lastSeq === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{run.stream === "not_found" ? "This run isn't here any more." : "Loading the steps"}</p>
        ) : (
          <SessionBlocks run={run} viewerId={viewerId} />
        )}

        <SessionEnd run={run} viewerId={viewerId} openPath={openPath} />
      </div>
    </aside>
  );
}

/** "for Alex", with their initials (W47's chip). */
export function ForChip({ name, mine }: { name: string; mine: boolean }) {
  return (
    <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm border border-border pr-1.5 pl-[3px]">
      <Avatar size="2xs" aria-hidden>
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="text-2xs font-medium text-foreground">for {mine ? "you" : firstName(name)}</span>
    </span>
  );
}

function statusWord(run: RunState): ReactNode {
  switch (run.status) {
    case "queued":
      return "Queued";
    case "running":
      return <WorkingWord runId={run.runId} />;
    case "waiting_approval":
      return "Waiting";
    case "waiting_helpers":
      return "Waiting for its subagents";
    case "finished":
      return "Finished";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    default:
      return "";
  }
}

/** The run's steps, notes and approvals, in the order they happened. */
function SessionBlocks({ run, viewerId }: { run: RunState; viewerId: string }) {
  if (!run.blocks.length) {
    return <p className="px-1 text-xs text-muted-foreground">{isRunActive(run) ? "No steps yet" : "It took no steps."}</p>;
  }
  return (
    <ChatItemsProvider>
    <div className="flex flex-col gap-2">
      {run.blocks.map((block) => {
        if (block.kind === "thought") {
          // "Thought for 4s", and what it thought, unless that is hidden from the reader.
          if (block.hidden) return <HiddenNote key={block.key} sources={block.hidden} />;
          return (
            <p key={block.key} className="flex flex-col gap-0.5 py-0.5 pl-1 text-xs leading-4 text-muted-foreground">
              <span className="font-medium">{thoughtLabel(block)}</span>
              {block.text.trim() ? <span className="line-clamp-4 break-words whitespace-pre-wrap italic">{block.text.trim()}</span> : null}
            </p>
          );
        }
        if (block.kind === "text") {
          if (block.hidden) return <HiddenNote key={block.key} sources={block.hidden} />;
          return block.text.trim() ? (
            <p key={block.key} className="border-l-2 border-border py-0.5 pl-2.5 text-xs leading-4 break-words whitespace-pre-wrap text-muted-foreground">
              {block.text.trim()}
            </p>
          ) : null;
        }
        if (block.kind === "steps") {
          return (
            <ol key={block.key} aria-label="Steps" className="flex flex-col rounded-md border border-border bg-sidebar py-1">
              {block.steps.map((step) => (
                <StepRow
                  key={step.stepId}
                  step={step}
                  waiting={Boolean(run.stepApproval[step.stepId] && run.approvals[run.stepApproval[step.stepId]!]?.status === "pending")}
                  forWho={maskedFor(run.run?.startedBy, viewerId)}
                />
              ))}
            </ol>
          );
        }
        // A lead's message to this agent, where it came in (features/swarms).
        if (block.kind === "follow_up") return <FollowUpNote key={block.key} block={block} />;
        // A person's message sent while it worked, where the agent got it (../run-messages.ts).
        if (block.kind === "message") return <SentMessageNote key={block.key} block={block} />;
        // What it did on its own that can be undone: Undo is for the person it works for, as cards are.
        if (block.kind === "done") {
          return <DoneLine key={block.key} action={block.action} canUndo={run.run?.startedBy.userId === viewerId} className="px-1" />;
        }
        // An Auto run moved to another model: a quiet line where it did.
        if (block.kind === "routed") return run.run?.auto ? <RoutedLine key={block.key} text={routedLine(block.routed)} className="truncate px-1 text-xs text-muted-foreground" /> : null;
        const approval = run.approvals[block.approvalId];
        return approval ? <ApprovalRow key={block.key} approval={approval} by={run.decidedBy[approval.id]} viewerId={viewerId} /> : null;
      })}
    </div>
    </ChatItemsProvider>
  );
}

function HiddenNote({ sources }: { sources: readonly string[] }) {
  return (
    <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      Hidden{sources.length ? `: used ${sources.join(", ")}` : ""}
    </p>
  );
}

function StatusIcon({ step, waiting }: { step: StepView; waiting: boolean }) {
  if (step.hidden !== undefined) return <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-label="Hidden" className="size-3.5 shrink-0 text-muted-foreground" />;
  if (waiting) return <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} aria-label="Waiting" className="size-3.5 shrink-0 text-warning" />;
  switch (step.status) {
    case "running":
      return (
        <span className="flex w-3.5 shrink-0 justify-center">
          <HalftoneSea state="working" size="glyph" label="Running" />
        </span>
      );
    case "ok":
      return <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Done" className="size-3.5 shrink-0 text-success" />;
    case "error":
      return <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-label="Failed" className="size-3.5 shrink-0 text-warning" />;
    case "denied":
      return <HugeiconsIcon icon={UnavailableIcon} strokeWidth={2} aria-label="Denied" className="size-3.5 shrink-0 text-muted-foreground" />;
    case "interrupted":
      return (
        <span className="flex w-3.5 shrink-0 justify-center" aria-label="Stopped">
          <span className="size-2 rounded-[2px] bg-muted-foreground/70" />
        </span>
      );
  }
}

/**
 * One step: what came of it, what it did, its title, and its summary at the right (W47's rows). A
 * database step opens on what it returned (W40's answer, narrower).
 */
function StepRow({ step, waiting, forWho }: { step: StepView; waiting: boolean; forWho: string }) {
  const [open, setOpen] = useState(false);
  if (step.hidden !== undefined) {
    return (
      <li className="flex h-[26px] items-center gap-2 px-2.5">
        <StatusIcon step={step} waiting={false} />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">Hidden: used {step.hidden || "a folder you can't open"}</span>
      </li>
    );
  }
  const kind = stepKind(step);
  const answer = step.status === "ok" ? step.answer : undefined;
  const summary = waiting ? "Waiting for an answer" : step.status === "interrupted" ? "Stopped" : answer ? answerMeta(answer) : step.summary;
  const row = (
    <>
      <StatusIcon step={step} waiting={waiting} />
      <HugeiconsIcon icon={KIND_ICONS[kind]} strokeWidth={2} aria-hidden className={cn("size-3.25 shrink-0", kind === "edit" ? "text-agent" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={`${step.tool.server ? `${step.tool.server} · ` : ""}${step.tool.name}: ${step.title}`}>
        <NameText parts={stepNameOf(step)} />
      </span>
      {summary ? (
        <span
          title={summary}
          className={cn(
            "max-w-[45%] shrink-0 truncate text-right text-xs",
            step.status === "error" || waiting ? "text-warning" : kind === "edit" && step.status === "ok" ? "text-agent-foreground" : "text-muted-foreground",
          )}
        >
          {summary}
        </span>
      ) : null}
    </>
  );
  if (!answer) return <li className="flex min-h-[26px] items-center gap-2 px-2.5 py-1">{row}</li>;
  return (
    <li className="flex flex-col">
      <div className="flex min-h-[26px] items-center gap-2 py-1 pr-1 pl-2.5">
        {row}
        <Button
          variant="ghost"
          size="icon-sm"
          className="-ml-1 size-5 shrink-0 text-muted-foreground"
          aria-expanded={open}
          aria-label={open ? "Hide what it returned" : "Show what it returned"}
          onClick={() => setOpen((value) => !value)}
        >
          <HugeiconsIcon icon={open ? ArrowUp01Icon : ArrowDown01Icon} strokeWidth={1.75} className="size-3.5" />
        </Button>
      </div>
      {open ? <StepAnswerView answer={answer} forWho={forWho} compact className="pr-2.5 pb-2 pl-[30px]" /> : null}
    </li>
  );
}

/** An approval the run asked for: whom it asked, what, and how it went. The answer itself stays in the chat. */
function ApprovalRow({ approval, by, viewerId }: { approval: Approval; by: { userId: string; name: string } | null | undefined; viewerId: string }) {
  const who = approval.requestedFor.userId === viewerId ? "you" : firstName(approval.requestedFor.name);
  const answerer = by ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
  const outcome: Record<Approval["status"], string> = {
    pending: "Waiting",
    allowed: answerer ? `Allowed by ${answerer}` : "Allowed",
    denied: answerer ? `Denied by ${answerer}` : "Denied",
    expired: "Nobody answered",
    canceled: "Canceled",
  };
  return (
    <div className="flex min-h-[26px] items-center gap-2 rounded-md border border-border px-2.5 py-1">
      <HugeiconsIcon
        icon={approval.status === "pending" ? Clock01Icon : SecurityCheckIcon}
        strokeWidth={2}
        aria-hidden
        className={cn("size-3.5 shrink-0", approval.status === "pending" ? "text-warning" : "text-muted-foreground")}
      />
      <span className="min-w-0 flex-1 truncate text-xs text-foreground">
        Asked {who}: {approval.hidden ? `hidden, used ${hiddenNames(approval.sources, approval.dataSources, approval.plugins) || "a folder you can't open"}` : approval.title}
      </span>
      <span className={cn("shrink-0 text-xs", approval.status === "denied" ? "text-destructive" : "text-muted-foreground")}>{outcome[approval.status]}</span>
    </div>
  );
}

/** How the run ended: its error, who stopped it, its own summary, and the files it changed. */
function SessionEnd({ run, viewerId, openPath }: { run: RunState; viewerId: string; openPath: (path: string) => void }) {
  if (!run.ended && run.status !== "stopped" && run.status !== "failed") return null;
  const hidden = run.endHidden;
  const summary = sessionSummary(run);
  return (
    <div className="flex flex-col gap-2 px-1">
      {run.status === "failed" ? (
        <p className="flex items-start gap-2 text-xs text-destructive">
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>{hidden ? "It failed." : (run.error ?? "It failed.")}</span>
        </p>
      ) : null}
      {run.status === "stopped" && run.stoppedBy ? (
        <p className="text-xs text-muted-foreground">Stopped by {run.stoppedBy.userId === viewerId ? "you" : firstName(run.stoppedBy.name)}</p>
      ) : null}
      {hidden ? (
        <HiddenNote sources={hidden} />
      ) : summary ? (
        <p className="text-xs leading-4 break-words whitespace-pre-wrap text-foreground">
          <SummaryText text={summary} />
        </p>
      ) : null}
      {run.changedFiles.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="pr-0.5 text-xs text-muted-foreground">Changed</span>
          {run.changedFiles.map((path) => (
            <button
              key={path}
              type="button"
              onClick={() => openPath(path)}
              title={path}
              className="flex h-[22px] max-w-56 items-center gap-1.5 rounded-sm border border-border bg-muted px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:border-border-focus"
            >
              <HugeiconsIcon icon={File01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{baseName(path)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
