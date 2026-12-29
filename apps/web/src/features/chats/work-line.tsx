import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import {
  ArrowRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  HugeiconsIcon,
  Idea01Icon,
  LockKeyIcon,
  MinusSignCircleIcon,
  Tick02Icon,
  UnavailableIcon,
  type IconSvgElement,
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
import { approvalStepParts, groupLabel, planSummary, stepNameOf, stepTextOf, thoughtLabel, type NamePart, type TurnStep } from "./work-lines";

/*
 * What an agent did, line by line (./work-lines.ts has the rules). Files, folders and tasks in a name
 * open as items do in an answer (./item-cards): a plain click here, ⌘ or Ctrl or the middle button in
 * a new tab. A line opens on its raw tool, input and paths, in small, quiet text, for people who want
 * them, and on what a database answered. The steps beside a chat are drawn with these rows, and so is
 * a run that shows outside a chat; in the chat itself a turn opens on plain lines (./turn.tsx).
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

/** A step's name, with the skill it used by its title. */
export function StepName({ step }: { step: StepView }) {
  const words = <NameText parts={stepNameOf(step)} />;
  if (stepKind(step.tool) !== "skill") return words;
  return <SkillStepName input={step.input} live={step.status === "running"} fallback={words} />;
}

/** Whom a step waits for, while a card holds it: "Waiting for you", "Waiting for Alex". */
export function waitingOf(run: RunState, step: StepView, viewerId: string): { mine: boolean; text: string } | null {
  const approvalId = run.stepApproval[step.stepId];
  const approval = approvalId ? run.approvals[approvalId] : undefined;
  if (step.status !== "running" || approval?.status !== "pending") return null;
  const mine = approval.requestedFor.userId === viewerId;
  return { mine, text: mine ? "Waiting for you" : `Waiting for ${firstName(approval.requestedFor.name)}` };
}

/** What came of a step: whom it waits for, its error, who said no, how many rows it got. Its name says the rest. */
export function stepOutcome(run: RunState, step: StepView, viewerId: string): { text: string | null; tone: "quiet" | "waiting" | "failed" } {
  const waiting = waitingOf(run, step, viewerId);
  if (waiting) return { text: waiting.text, tone: waiting.mine ? "waiting" : "quiet" };
  if (step.status === "error") return { text: step.summary || "Failed", tone: "failed" };
  if (step.status === "denied") {
    const approvalId = run.stepApproval[step.stepId];
    const approval = approvalId ? run.approvals[approvalId] : undefined;
    const by = approvalId ? run.decidedBy[approvalId] : null;
    const reason = approval?.message?.trim() || deniedReason(step.summary);
    const who = by?.userId ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
    return { text: who ? `Denied by ${who}${reason ? `: ${reason}` : ""}` : reason ? `Denied: ${reason}` : "Denied", tone: "quiet" };
  }
  if (step.status === "interrupted") return { text: "Stopped", tone: "quiet" };
  if (step.answer && step.status === "ok") return { text: answerMeta(step.answer), tone: "quiet" };
  return { text: null, tone: "quiet" };
}

const TONES = { quiet: "text-muted-foreground", waiting: "font-medium text-warning", failed: "text-destructive" } as const;

/** A click that wasn't on a link inside: it opens and closes the row. */
function toggleOn(onToggle: () => void) {
  return (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    onToggle();
  };
}

/** A row: its mark, its words, what came of it at the right, and its toggle when it opens. */
export function WorkRow({
  icon,
  children,
  meta,
  tone = "quiet",
  open = false,
  onToggle,
  toggleLabel,
  body,
  dim = false,
}: {
  icon: ReactNode;
  children: ReactNode;
  meta?: string | null;
  tone?: keyof typeof TONES;
  open?: boolean;
  onToggle?: () => void;
  toggleLabel?: string;
  body?: ReactNode;
  dim?: boolean;
}) {
  const id = useId();
  return (
    <li className="flex min-w-0 flex-col">
      <div onClick={onToggle ? toggleOn(onToggle) : undefined} className={cn("flex min-h-7 items-start gap-2 rounded-md py-1 pr-0.5 pl-1.5", onToggle && "cursor-default hover:bg-accent")}>
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">{icon}</span>
        <span className={cn("min-w-0 flex-1 text-sm leading-5 wrap-anywhere", dim ? "text-muted-foreground" : "text-foreground")}>{children}</span>
        {meta ? (
          <span className={cn("max-w-[45%] shrink-0 truncate text-xs leading-5", TONES[tone])} title={meta}>
            {meta}
          </span>
        ) : null}
        {onToggle ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={toggleLabel ?? (open ? "Hide the details" : "Show the details")}
            onClick={onToggle}
            className="relative flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
          >
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </button>
        ) : (
          <span className="w-5 shrink-0" />
        )}
      </div>
      {open && body ? <div id={id}>{body}</div> : null}
    </li>
  );
}

/** The sign before a row, as large as its line. */
export const rowMark = (icon: IconSvgElement, className = "text-muted-foreground") => (
  <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0", className)} />
);

export function ThoughtRow({ thought }: { thought: ThoughtBlock }) {
  const [open, setOpen] = useState(false);
  if (thought.hidden) {
    // Hidden from this reader where its words would be: that it thought, never what.
    return (
      <WorkRow icon={rowMark(LockKeyIcon)} meta="Hidden" dim>
        {thoughtLabel(thought)}
      </WorkRow>
    );
  }
  const text = thought.text.trim();
  return (
    <WorkRow
      icon={thought.done ? rowMark(Idea01Icon) : <WorkingDots label="" />}
      open={open}
      onToggle={text ? () => setOpen((value) => !value) : undefined}
      toggleLabel={open ? "Hide the thinking" : "Read the thinking"}
      body={
        <p dir="auto" className="mb-1.5 ml-[30px] text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {text}
        </p>
      }
      dim
    >
      {thoughtLabel(thought)}
    </WorkRow>
  );
}

/** A step's raw facts, small and quiet: its tool, the agent's title, the paths, the input and the result. */
function StepDetails({ step, run, viewerId, narrow }: { step: StepView; run: RunState; viewerId: string; narrow: boolean }) {
  const input = step.input && Object.keys(step.input).length ? JSON.stringify(step.input, null, 2) : null;
  return (
    <div className="mb-1.5 ml-[30px] flex min-w-0 flex-col gap-0.5 pr-2 text-[11px] leading-4 text-muted-foreground" data-step-details={step.stepId}>
      <span>
        {step.tool.server ? `${step.tool.server} · ` : ""}
        {step.tool.name}
      </span>
      {step.title && step.title !== step.tool.name ? <span className="wrap-anywhere">“{step.title}”</span> : null}
      {step.paths?.map((path) => (
        <span key={path} className="break-all">
          {path}
        </span>
      ))}
      {input ? <pre className="max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">{input}</pre> : null}
      {step.summary ? <span className="wrap-anywhere">→ {step.summary}</span> : null}
      {step.answer ? <StepAnswerView answer={step.answer} forWho={maskedFor(run.run?.startedBy, viewerId)} compact={narrow} className="pt-1" /> : null}
    </div>
  );
}

const CALLS = "mb-1 ml-3.5 flex flex-col border-l border-border pl-1.5";

/** A step, and the calls it made when it is a script: they open under it, like a group's steps. */
export function StepRow({ step, calls, run, viewerId, narrow = false }: { step: StepView; calls?: readonly StepView[]; run: RunState; viewerId: string; narrow?: boolean }) {
  // Where there is room, a database query opens on what it returned.
  const [open, setOpen] = useState(!narrow && step.answer?.tool === "query_source");
  const outcome = stepOutcome(run, step, viewerId);
  // What came back, unless its name says it already ("Updated CS-34").
  const came = narrow && step.summary && !stepTextOf(step).toLowerCase().includes(step.summary.toLowerCase()) ? step.summary : null;
  return (
    <WorkRow
      icon={<StepIcon step={step} waiting={waitingOf(run, step, viewerId)} />}
      meta={outcome.text ?? came}
      tone={outcome.tone}
      open={open}
      onToggle={() => setOpen((value) => !value)}
      body={
        <>
          <StepDetails step={step} run={run} viewerId={viewerId} narrow={narrow} />
          {calls?.length ? (
            <ol aria-label="Calls in this step" className={CALLS}>
              {calls.map((call) => (
                <StepRow key={call.stepId} step={call} run={run} viewerId={viewerId} narrow={narrow} />
              ))}
            </ol>
          ) : null}
        </>
      }
      dim={step.status === "denied" || step.status === "interrupted"}
    >
      <StepName step={step} />
    </WorkRow>
  );
}

function GroupRow({ steps, run, viewerId }: { steps: readonly StepView[]; run: RunState; viewerId: string }) {
  const [open, setOpen] = useState(false);
  const running = steps.some((step) => step.status === "running");
  const failed = steps.filter((step) => step.status === "error").length;
  return (
    <WorkRow
      icon={running ? <WorkingDots label="" /> : failed ? rowMark(Cancel01Icon, "text-destructive") : rowMark(Tick02Icon)}
      meta={failed ? `${failed} failed` : null}
      tone="failed"
      open={open}
      onToggle={() => setOpen((value) => !value)}
      toggleLabel={open ? "Hide these steps" : "Show these steps"}
      body={
        <ol className={CALLS}>
          {steps.map((step) => (
            <StepRow key={step.stepId} step={step} run={run} viewerId={viewerId} />
          ))}
        </ol>
      }
    >
      <NameText parts={groupLabel(steps)} />
    </WorkRow>
  );
}

/** Hidden steps say where they worked, never what they did. */
export function HiddenStepsRow({ steps, place, run, viewerId }: { steps: readonly StepView[]; place: Extract<TurnStep, { kind: "hidden" }>["place"]; run: RunState; viewerId: string }) {
  const waiting = waitingOf(run, steps[0]!, viewerId);
  return (
    <WorkRow icon={rowMark(LockKeyIcon)} meta={waiting?.text} tone={waiting?.mine ? "waiting" : "quiet"} dim>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="shrink-0">{hiddenStepsLead(steps.length, place)}</span>
        {place.kind === "unplaced" ? null : <PlaceChip place={place} className="min-w-0" />}
      </span>
    </WorkRow>
  );
}

const ANSWERED = { allowed: Tick02Icon, denied: UnavailableIcon, expired: Clock01Icon, canceled: MinusSignCircleIcon, pending: Clock01Icon } as const;

/** The sign of an answered card. */
export const answerIcon = (approval: Pick<Approval, "status">) => ANSWERED[approval.status];

/** An answered card, folded in as a step: "You allowed once: save plan.md". */
function AnsweredRow({ approval, run, viewerId }: { approval: Approval; run: RunState; viewerId: string }) {
  return (
    <WorkRow icon={rowMark(answerIcon(approval))} dim={approval.status !== "allowed"}>
      <NameText parts={approvalStepParts(approval, run.decidedBy[approval.id], viewerId)} />
    </WorkRow>
  );
}

/** Everything a run did, each line with its raw facts behind it: where the steps have no page of their own. */
export function WorkRows({ steps, run, viewerId, className }: { steps: readonly TurnStep[]; run: RunState; viewerId: string; className?: string }) {
  return (
    <ol aria-label="Steps" className={cn("flex min-w-0 flex-col border-l-2 border-border pl-1.5", className)}>
      {steps.map((step) => {
        switch (step.kind) {
          case "thought":
            return <ThoughtRow key={step.key} thought={step.thought} />;
          case "step":
            return <StepRow key={step.key} step={step.step} calls={step.children} run={run} viewerId={viewerId} />;
          case "group":
            return <GroupRow key={step.key} steps={step.steps} run={run} viewerId={viewerId} />;
          case "hidden":
            return <HiddenStepsRow key={step.key} steps={step.steps} place={step.place} run={run} viewerId={viewerId} />;
          case "approval":
            return <AnsweredRow key={step.key} approval={step.approval} run={run} viewerId={viewerId} />;
          case "routed":
            return (
              <WorkRow key={step.key} icon={null} dim>
                {step.text}
              </WorkRow>
            );
        }
      })}
    </ol>
  );
}

/** Past this many the ones that are done fold away, so the one it is on stays in view. */
const LONG_CHECKLIST = 8;

const SAYS: Record<PlanEntry["status"], string> = { completed: "Done", in_progress: "Doing now", pending: "To do" };

function EntryMark({ status }: { status: PlanEntry["status"] }) {
  return (
    <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
      {status === "completed" ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.2} aria-hidden className="size-3.5" />
      ) : (
        <span aria-hidden className={cn("size-3 rounded-full border-[1.5px]", status === "in_progress" ? "border-primary" : "border-border-focus")} />
      )}
      <span className="sr-only">{SAYS[status]}: </span>
    </span>
  );
}

/** What the agent set out to do, item by item: done, doing now, to do. */
export function Checklist({ entries, className }: { entries: readonly PlanEntry[]; className?: string }) {
  const [all, setAll] = useState(false);
  const first = entries.findIndex((entry) => entry.status !== "completed");
  const done = first === -1 ? entries.length : first;
  const folded = !all && entries.length > LONG_CHECKLIST && done > 1 ? done : 0;
  return (
    <ul aria-label="Checklist" data-checklist="" className={cn("flex min-w-0 flex-col gap-1 text-[14px] leading-5 text-muted-foreground", className)}>
      {folded ? (
        <li className="flex min-w-0 gap-2.5">
          <EntryMark status="completed" />
          <button type="button" onClick={() => setAll(true)} className="outline-none hover:text-foreground focus-visible:text-foreground pointer-coarse:-my-3 pointer-coarse:py-3">
            {folded} done
          </button>
        </li>
      ) : null}
      {entries.slice(folded).map((entry, index) => (
        <li key={folded + index} aria-current={entry.status === "in_progress" ? "step" : undefined} className={cn("flex min-w-0 gap-2.5", entry.status === "in_progress" && "text-foreground")}>
          <EntryMark status={entry.status} />
          <span dir="auto" className="min-w-0 wrap-anywhere">
            {entry.content}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A checklist in one line, where there is no room for all of it: "2 of 4 · Write the draft ›", opening in place. */
export function PlanLine({ entries, className }: { entries: readonly PlanEntry[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const content = useId();
  const { done, total, current } = planSummary(entries);
  return (
    <div data-plan-line="" className={cn("flex min-w-0 flex-col gap-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? content : undefined}
        aria-label={`Checklist, ${done} of ${total} done${current ? `. ${current}` : ""}`}
        onClick={() => setOpen((value) => !value)}
        className="relative flex max-w-full min-w-0 items-center gap-1.5 self-start text-left text-sm text-muted-foreground outline-none after:absolute after:-inset-1 hover:text-foreground focus-visible:text-foreground pointer-coarse:after:-inset-y-3"
      >
        <span className="shrink-0 tabular-nums">
          {done} of {total}
        </span>
        {current ? (
          <>
            <span aria-hidden>·</span>
            <span dir="auto" className="min-w-0 truncate">
              {current}
            </span>
          </>
        ) : null}
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      {open ? (
        <div id={content}>
          <Checklist entries={entries} />
        </div>
      ) : null}
    </div>
  );
}
