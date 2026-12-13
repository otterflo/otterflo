import { useState, type MouseEvent, type ReactNode } from "react";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import {
  ArrowRight01Icon,
  CheckListIcon,
  Clock01Icon,
  HugeiconsIcon,
  Idea01Icon,
  LockKeyIcon,
  MinusSignCircleIcon,
  Cancel01Icon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { answerMeta, maskedFor } from "@/features/sources/step-answer";
import { StepAnswerView } from "@/features/sources/step-answer-view";
import { SkillStepName } from "@/features/skills/step-name";
import { stepKind } from "@otterflo/agent-registry/step-names";
import { firstName } from "./format";
import { PlaceChip } from "./hidden-line";
import { hiddenStepsLead } from "./hidden-text";
import { useChatItems } from "./item-cards/item-context";
import { PathItem, TaskItem } from "./item-cards/item-resolve";
import type { RunState, StepView, ThoughtBlock } from "./run-state";
import type { Approval, PlanEntry } from "./run-types";
import { deniedReason, StepIcon } from "./tool-steps";
import { SpokenAs } from "./working-word";
import {
  approvalStepParts,
  groupLabel,
  lineSummary,
  liveLabel,
  planSummary,
  stepCountLabel,
  stepNameOf,
  thoughtLabel,
  type NamePart,
  type WorkItem,
  type WorkLine,
} from "./work-lines";

/*
 * The work line between the agent's messages (./work-lines.ts has the rules): one bordered line,
 * the halftone sea and the step the agent is on while it works, a check and what it did once it
 * wrote, opening on every step. Files, folders and tasks in a name open as items do in an answer
 * (./item-cards): a plain click here, ⌘ or Ctrl or the middle button in a new tab. An opened step
 * shows its raw tool, input and paths in small, quiet text, for people who want them.
 */

/** One item named in words: a link when the reader can open it, the words as written when not. */
function InlineItem({ part }: { part: Extract<NamePart, object> }) {
  const items = useChatItems();
  const words = <>{part.text}</>;
  if (!items) return words;
  if (part.taskId) return <TaskItem taskId={part.taskId} shape="text" fallback={words} label={part.text} />;
  if (part.path) return <PathItem path={part.path} shape="text" fallback={words} label={part.text} />;
  return words;
}

/** A name in parts, its files, folders and tasks as links. */
export function NameText({ parts }: { parts: readonly NamePart[] }) {
  return (
    <>
      {parts.map((part, index) => (typeof part === "string" ? <span key={index}>{part}</span> : <InlineItem key={index} part={part} />))}
    </>
  );
}

/** A click that wasn't on a link inside: it opens and closes the row. */
function toggleOn(onToggle: () => void) {
  return (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    onToggle();
  };
}

function Chevron({ open, label, onToggle, className }: { open: boolean; label: string; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      onClick={onToggle}
      className={cn("flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground", className)}
    >
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
    </button>
  );
}

/** The run's work between two of its messages, as one line. */
export function WorkLineView({
  line,
  run,
  viewerId,
  accessNote,
  defaultOpen = false,
}: {
  line: WorkLine;
  run: RunState;
  viewerId: string;
  /** In a shared chat, on the run's first step: "with Alex's access". */
  accessNote?: string | null;
  /** Start opened on its steps (a gallery's specimen); people open it themselves. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = () => setOpen((value) => !value);
  const live = line.live ? liveLabel(line, viewerId, run.runId) : null;
  const label = live ? live.parts : lineSummary(line, viewerId, run.decidedBy);
  const count = stepCountLabel(line.stepCount);
  const stopped = !line.live && line.items.some((item) => item.kind === "step" && item.step.status === "interrupted");
  // A failed step never reads as done: the line takes the failed state's mark.
  const failed = !line.live && line.items.some((item) => item.kind === "step" && item.step.status === "error");
  const canOpen = line.items.length > 0;
  return (
    <div
      data-work-line={line.live ? "live" : "done"}
      // A finished line recedes into the transcript. Keep the activity cue while work is live.
      className={cn("min-w-0 rounded-lg", line.live && "bg-tint/50")}
    >
      <div
        onClick={canOpen ? toggleOn(toggle) : undefined}
        className={cn("flex min-h-7 items-start gap-1.5 rounded-md py-1", line.live && "px-2 py-1.5", canOpen && "cursor-pointer hover:bg-accent/60")}
      >
        <span className={cn("flex h-5 w-5.5 shrink-0 items-center justify-center", !line.live && !stopped && !failed && "sr-only")}>
          {line.live ? (
            <HalftoneSea state="working" size="row" label={live?.tone === "waiting" ? "Waiting" : "Working"} />
          ) : stopped ? (
            <span aria-label="Stopped" className="size-2.5 rounded-[2px] bg-muted-foreground/70" />
          ) : failed ? (
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-label="A step failed" className="size-4 text-destructive" />
          ) : (
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Done" className="size-4 text-success" />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 text-xs leading-5",
            line.live ? "flex-1 truncate" : "text-muted-foreground",
            live?.tone === "waiting" ? "font-medium text-warning" : line.live && "text-foreground",
          )}
        >
          <SpokenAs spoken={live?.spoken}>
            <NameText parts={label} />
          </SpokenAs>
        </span>
        {count ? <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">{count}</span> : null}
        {canOpen ? <Chevron open={open} label={open ? "Hide the steps" : "Show every step"} onToggle={toggle} className="focus-visible:ring-2 focus-visible:ring-ring" /> : null}
      </div>
      {open ? (
        <ol aria-label="Steps" className="mt-1 flex flex-col border-l border-border px-1.5 py-1">
          {line.items.map((item, index) => (
            <WorkItemRow key={item.key} item={item} run={run} viewerId={viewerId} accessNote={index === firstStepIndex(line.items) ? accessNote : null} />
          ))}
        </ol>
      ) : null}
    </div>
  );
}

const firstStepIndex = (items: readonly WorkItem[]) => items.findIndex((item) => item.kind === "step" || item.kind === "group");

function WorkItemRow({ item, run, viewerId, accessNote }: { item: WorkItem; run: RunState; viewerId: string; accessNote?: string | null }) {
  switch (item.kind) {
    case "thought":
      return <ThoughtRow thought={item.thought} />;
    case "step":
      return <StepRow step={item.step} calls={item.children} run={run} viewerId={viewerId} accessNote={accessNote} />;
    case "group":
      return <GroupRow steps={item.steps} run={run} viewerId={viewerId} />;
    case "hidden":
      return <HiddenRow steps={item.steps} place={item.place} run={run} viewerId={viewerId} />;
    case "approval":
      return <ApprovalRow approval={item.approval} run={run} viewerId={viewerId} />;
  }
}

/** A row: its mark, its words, what came of it at the right, and its toggle when it opens. */
function Row({
  icon,
  children,
  meta,
  metaTone = "text-muted-foreground",
  open,
  onToggle,
  toggleLabel,
  body,
  dim = false,
}: {
  icon: ReactNode;
  children: ReactNode;
  meta?: string | null;
  metaTone?: string;
  open?: boolean;
  onToggle?: () => void;
  toggleLabel?: string;
  body?: ReactNode;
  dim?: boolean;
}) {
  return (
    <li className="flex flex-col">
      <div onClick={onToggle ? toggleOn(onToggle) : undefined} className={cn("flex min-h-7 items-start gap-2.5 rounded-md py-1 pr-0.5 pl-1.5", onToggle && "cursor-pointer hover:bg-accent/60")}>
        <span className="flex h-5 w-5.5 shrink-0 items-center justify-center">{icon}</span>
        <span className={cn("min-w-0 flex-1 text-sm leading-5", dim ? "text-muted-foreground" : "text-foreground")}>{children}</span>
        {meta ? (
          <span className={cn("max-w-[45%] shrink-0 truncate pt-px text-xs leading-5", metaTone)} title={meta}>
            {meta}
          </span>
        ) : null}
        {onToggle ? <Chevron open={Boolean(open)} label={toggleLabel ?? (open ? "Hide" : "Show more")} onToggle={onToggle} /> : <span className="w-5 shrink-0" />}
      </div>
      {open && body ? body : null}
    </li>
  );
}

function ThoughtRow({ thought }: { thought: ThoughtBlock }) {
  const [open, setOpen] = useState(false);
  if (thought.hidden) {
    // Hidden from this reader where its words would be: that it thought, never what.
    return (
      <Row icon={<HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />} meta="Hidden" dim>
        {thoughtLabel(thought)}
      </Row>
    );
  }
  const text = thought.text.trim();
  return (
    <Row
      icon={thought.done ? <HugeiconsIcon icon={Idea01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" /> : <HalftoneSea state="working" size="glyph" label="Thinking" />}
      open={open}
      onToggle={text ? () => setOpen((value) => !value) : undefined}
      toggleLabel={open ? "Hide the thinking" : "Read the thinking"}
      body={<p className="mb-1.5 ml-9 text-sm leading-5 whitespace-pre-wrap text-muted-foreground italic">{text}</p>}
      dim
    >
      {thoughtLabel(thought)}
    </Row>
  );
}

/** Who a step waits for, while a card holds it: "Waiting for you", "Waiting for Alex". */
function waitingOf(run: RunState, step: StepView, viewerId: string): string | null {
  const approvalId = run.stepApproval[step.stepId];
  const approval = approvalId ? run.approvals[approvalId] : undefined;
  if (step.status !== "running" || approval?.status !== "pending") return null;
  return approval.requestedFor.userId === viewerId ? "Waiting for you" : `Waiting for ${firstName(approval.requestedFor.name)}`;
}

/** What came of a step, at its row's right: whom it waits for, its error, who denied it. Its name says the rest. */
function stepMeta(run: RunState, step: StepView, viewerId: string): { text: string | null; tone: string } {
  const waiting = waitingOf(run, step, viewerId);
  if (waiting) return { text: waiting, tone: "font-medium text-warning" };
  if (step.status === "error") return { text: step.summary || "Failed", tone: "text-destructive" };
  if (step.status === "denied") {
    const approvalId = run.stepApproval[step.stepId];
    const approval = approvalId ? run.approvals[approvalId] : undefined;
    const by = approvalId ? run.decidedBy[approvalId] : null;
    const reason = approval?.message?.trim() || deniedReason(step.summary);
    const who = by?.userId ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
    return { text: who ? `Denied by ${who}${reason ? `: ${reason}` : ""}` : reason ? `Denied: ${reason}` : "Denied", tone: "text-muted-foreground" };
  }
  if (step.answer && step.status === "ok") return { text: answerMeta(step.answer), tone: "text-muted-foreground" };
  return { text: null, tone: "text-muted-foreground" };
}

/** A step's raw facts, small and quiet: its tool, the agent's title, the paths, the input and the result. */
function StepDetails({ step, run, viewerId }: { step: StepView; run: RunState; viewerId: string }) {
  const input = step.input && Object.keys(step.input).length ? JSON.stringify(step.input, null, 2) : null;
  return (
    <div className="mb-1.5 ml-9 flex min-w-0 flex-col gap-0.5 pr-2 text-[11px] leading-4 text-muted-foreground" data-step-details={step.stepId}>
      <span>
        {step.tool.server ? `${step.tool.server} · ` : ""}
        {step.tool.name}
      </span>
      {step.title && step.title !== step.tool.name ? <span className="break-words">“{step.title}”</span> : null}
      {step.paths?.map((path) => (
        <span key={path} className="break-all">
          {path}
        </span>
      ))}
      {input ? <pre className="max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">{input}</pre> : null}
      {step.summary ? <span className="break-words">→ {step.summary}</span> : null}
      {step.answer ? <StepAnswerView answer={step.answer} forWho={maskedFor(run.run?.startedBy, viewerId)} className="pt-1" /> : null}
    </div>
  );
}

/** A step, and the calls it made when it is a script: they open under it, like a group's steps. */
function StepRow({ step, calls, run, viewerId, accessNote }: { step: StepView; calls?: StepView[]; run: RunState; viewerId: string; accessNote?: string | null }) {
  // A database query opens on what it returned, as it did before the line folded.
  const [open, setOpen] = useState(step.answer?.tool === "query_source");
  const waiting = Boolean(waitingOf(run, step, viewerId));
  const meta = stepMeta(run, step, viewerId);
  return (
    <Row
      icon={<StepIcon step={step} waiting={waiting} />}
      meta={meta.text ?? accessNote ?? null}
      metaTone={meta.tone}
      open={open}
      onToggle={() => setOpen((value) => !value)}
      toggleLabel={open ? "Hide the details" : "Show the details"}
      body={
        <>
          <StepDetails step={step} run={run} viewerId={viewerId} />
          {calls?.length ? (
            <ol aria-label="Calls in this step" className="mb-1 ml-[18px] flex flex-col border-l border-border pl-1.5">
              {calls.map((call) => (
                <StepRow key={call.stepId} step={call} run={run} viewerId={viewerId} />
              ))}
            </ol>
          ) : null}
        </>
      }
      dim={step.status === "denied" || step.status === "interrupted"}
    >
      {stepKind(step.tool) === "skill" ? (
        <SkillStepName input={step.input} live={step.status === "running"} fallback={<NameText parts={stepNameOf(step)} />} />
      ) : (
        <NameText parts={stepNameOf(step)} />
      )}
    </Row>
  );
}

function GroupRow({ steps, run, viewerId }: { steps: StepView[]; run: RunState; viewerId: string }) {
  const [open, setOpen] = useState(false);
  const running = steps.some((step) => step.status === "running");
  const failed = steps.filter((step) => step.status === "error").length;
  return (
    <Row
      icon={
        running ? (
          <HalftoneSea state="working" size="glyph" label="Running" />
        ) : failed ? (
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-label="A step failed" className="size-4 text-destructive" />
        ) : (
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Done" className="size-4 text-success" />
        )
      }
      meta={failed ? `${failed} failed` : null}
      metaTone="text-destructive"
      open={open}
      onToggle={() => setOpen((value) => !value)}
      toggleLabel={open ? "Hide these steps" : "Show these steps"}
      body={
        <ol className="mb-1 ml-[18px] flex flex-col border-l border-border pl-1.5">
          {steps.map((step) => (
            <StepRow key={step.stepId} step={step} run={run} viewerId={viewerId} />
          ))}
        </ol>
      }
    >
      <NameText parts={groupLabel(steps)} />
    </Row>
  );
}

/** Hidden steps say where they worked, never what they did (W28). */
function HiddenRow({ steps, place, run, viewerId }: { steps: StepView[]; place: Extract<WorkItem, { kind: "hidden" }>["place"]; run: RunState; viewerId: string }) {
  const first = steps[0]!;
  const waiting = waitingOf(run, first, viewerId);
  return (
    <Row icon={<StepIcon step={{ ...first, hidden: undefined }} waiting={Boolean(waiting)} />} meta={waiting} metaTone="font-medium text-warning">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-muted-foreground">{hiddenStepsLead(steps.length, place)}</span>
        {place.kind === "unplaced" ? null : <PlaceChip place={place} className="min-w-0" />}
      </span>
    </Row>
  );
}

/** An answered card, folded in as a step: "You allowed once: save plan.md". */
function ApprovalRow({ approval, run, viewerId }: { approval: Approval; run: RunState; viewerId: string }) {
  const icon =
    approval.status === "allowed" ? Tick02Icon : approval.status === "denied" ? UnavailableIcon : approval.status === "expired" ? Clock01Icon : MinusSignCircleIcon;
  return (
    <Row
      icon={<HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-4", approval.status === "allowed" ? "text-success" : "text-muted-foreground")} />}
      dim={approval.status !== "allowed"}
    >
      <NameText parts={approvalStepParts(approval, run.decidedBy[approval.id], viewerId)} />
    </Row>
  );
}

/** The agent's plan in one line above its work: "Plan · 2 of 4 · Read the brand voice", opening to the checklist. */
export function PlanLine({ entries, defaultOpen = false }: { entries: readonly PlanEntry[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const summary = planSummary(entries);
  return (
    <div data-plan-line className="rounded-lg border border-border bg-background text-sm">
      <div onClick={toggleOn(() => setOpen((value) => !value))} className="flex min-h-8 cursor-pointer items-center gap-2 py-1.5 pr-2 pl-3">
        <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-semibold text-foreground">Plan</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {summary.done} of {summary.total}
        </span>
        {summary.current ? (
          <>
            <span aria-hidden className="shrink-0 text-muted-foreground">
              ·
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground">{summary.current}</span>
          </>
        ) : (
          <span className="flex-1" />
        )}
        <Chevron open={open} label={open ? "Hide the plan" : "Show the plan"} onToggle={() => setOpen((value) => !value)} />
      </div>
      {open ? (
        <ul aria-label="Plan" className="flex flex-col gap-0.5 border-t border-border px-3 py-2">
          {entries.map((entry, index) => (
            <li key={index} className={cn("flex items-start gap-2.5 leading-5", entry.status === "in_progress" ? "text-foreground" : "text-muted-foreground")}>
              <span
                aria-label={entry.status === "completed" ? "Done" : entry.status === "in_progress" ? "In progress" : "To do"}
                className={cn(
                  "mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border-[1.5px]",
                  entry.status === "completed" ? "border-primary bg-primary text-primary-foreground" : entry.status === "in_progress" ? "border-primary" : "border-border",
                )}
              >
                {entry.status === "completed" ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} aria-hidden className="size-2.5" /> : null}
              </span>
              <span className={cn("min-w-0", entry.status === "completed" && "line-through decoration-border")}>{entry.content}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
