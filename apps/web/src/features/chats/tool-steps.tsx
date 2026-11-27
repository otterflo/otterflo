import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Clock01Icon,
  HugeiconsIcon,
  LockKeyIcon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { answerMeta, maskedFor, type StepAnswer } from "@/features/sources/step-answer";
import { StepAnswerView } from "@/features/sources/step-answer-view";
import { firstName } from "./format";
import { PlaceChip } from "./hidden-line";
import { hiddenStepsLead, stepRows } from "./hidden-text";
import type { RunState, StepView } from "./run-state";

/*
 * Tool steps (W04 to W06, board 05 "Tool step states"): one quiet list per stretch of work, 28px
 * rows inside a 1px frame. A plain title, then what came of it at the right: a green check when
 * it worked, the orange spinner while it runs, a yellow clock while it waits for someone, a red
 * cross when it failed, a gray ⊘ when someone said no. A database step (W40) opens on what it
 * returned: the SQL and the rows, masked as the run's person got them.
 */

function StepIcon({ step, waiting }: { step: StepView; waiting: boolean }) {
  if (step.hidden !== undefined) {
    return <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
  if (waiting) return <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-label="Waiting" className="size-4 shrink-0 text-warning" />;
  switch (step.status) {
    case "running":
      return (
        <span className="flex w-4 shrink-0 justify-center">
          <Spinner className="size-3.5" />
        </span>
      );
    case "ok":
      return <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Done" className="size-4 shrink-0 text-success" />;
    case "error":
      return <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-label="Failed" className="size-4 shrink-0 text-destructive" />;
    case "denied":
      return <HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.75} aria-label="Denied" className="size-4 shrink-0 text-muted-foreground" />;
    case "interrupted":
      return (
        <span className="flex w-4 shrink-0 justify-center" aria-label="Stopped">
          <span className="size-2.5 rounded-[2px] bg-muted-foreground/70" />
        </span>
      );
  }
}

/** The person's reason in a denied step's summary ("Denied: Alex Morgan denied this: not now"), if any. */
export function deniedReason(summary: string | null): string | null {
  if (!summary) return null;
  const reason = summary
    .replace(/^Denied[:.]?\s*/i, "")
    .replace(/^.{1,80}? denied this[:.]?\s*/i, "")
    .trim();
  return reason || null;
}

/** Who a step waits for, when an approval holds it: "Waiting for you", "Waiting for Alex". */
function waitingLine(run: RunState, step: StepView, viewerId: string): string | null {
  const approvalId = run.stepApproval[step.stepId];
  const approval = approvalId ? run.approvals[approvalId] : undefined;
  if (step.status !== "running" || approval?.status !== "pending") return null;
  return approval.requestedFor.userId === viewerId ? "Waiting for you" : `Waiting for ${firstName(approval.requestedFor.name)}`;
}

export function ToolSteps({
  steps,
  run,
  viewerId,
  accessNote,
}: {
  steps: readonly StepView[];
  run: RunState;
  viewerId: string;
  /** In a shared chat, on the first step of a run: "with Alex's access". */
  accessNote?: string | null;
}) {
  const rows = stepRows(steps, (step) => waitingLine(run, step, viewerId) !== null);
  const firstShown = rows.find((row) => row.type === "step")?.key;
  return (
    <ol aria-label="Steps" className="flex flex-col rounded-lg border border-border py-1">
      {rows.map((row) => {
        if (row.type === "hidden") {
          // Hidden steps say where they worked, never what they did (W28).
          const first = row.steps[0]!;
          const waiting = row.waiting ? waitingLine(run, first, viewerId) : null;
          return (
            <li key={row.key} className="flex h-7 shrink-0 items-center gap-2.5 px-2.5">
              <StepIcon step={{ ...first, hidden: undefined }} waiting={Boolean(waiting)} />
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
                <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <span className="shrink-0 text-muted-foreground">{hiddenStepsLead(row.steps.length, row.place)}</span>
                <PlaceChip place={row.place} className="min-w-0" />
              </span>
              {waiting ? <span className="shrink-0 truncate text-xs font-medium text-warning">{waiting}</span> : null}
            </li>
          );
        }
        const step = row.step;
        const approvalId = run.stepApproval[step.stepId];
        const approval = approvalId ? run.approvals[approvalId] : undefined;
        const waiting = step.status === "running" && approval?.status === "pending";
        const by = approvalId ? run.decidedBy[approvalId] : null;

        let meta: string | null = step.summary;
        let tone = "text-muted-foreground";
        if (waiting && approval) {
          meta = approval.requestedFor.userId === viewerId ? "Waiting for you" : `Waiting for ${firstName(approval.requestedFor.name)}`;
          tone = "font-medium text-warning";
        } else if (step.status === "error") {
          tone = "text-destructive";
        } else if (step.status === "denied") {
          // "Denied: Alex Morgan denied this: not this file" reads better as "Denied by you: not this file".
          const reason = approval?.message?.trim() || deniedReason(step.summary);
          const who = by?.userId ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
          meta = who ? `Denied by ${who}${reason ? `: ${reason}` : ""}` : reason ? `Denied: ${reason}` : "Denied";
        } else if (step.status === "interrupted") {
          // The run's own line says who stopped it.
          meta = null;
        }
        if (step.answer && step.status === "ok") meta = answerMeta(step.answer);
        if (!meta && accessNote && row.key === firstShown) meta = accessNote;

        const content = (
          <>
            <StepIcon step={step} waiting={waiting} />
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sm",
                step.status === "running" && !waiting ? "text-agent-foreground" : "text-foreground",
                (step.status === "denied" || step.status === "interrupted") && "text-muted-foreground",
              )}
              title={step.title}
            >
              {step.title}
            </span>
            {meta ? (
              <span className={cn("max-w-[45%] shrink-0 truncate text-xs", tone)} title={meta}>
                {meta}
              </span>
            ) : null}
          </>
        );
        if (step.answer) {
          return <AnswerStep key={step.stepId} answer={step.answer} row={content} forWho={maskedFor(run.run?.startedBy, viewerId)} />;
        }
        return (
          <li key={step.stepId} className="flex h-7 shrink-0 items-center gap-2.5 px-2.5">
            {content}
          </li>
        );
      })}
    </ol>
  );
}

/** A step with a database answer: its row, a toggle, and the answer under it. A query starts open. */
function AnswerStep({ answer, row, forWho }: { answer: StepAnswer; row: ReactNode; forWho: string }) {
  const [open, setOpen] = useState(answer.tool === "query_source");
  return (
    <li className="flex flex-col">
      <div className="flex h-7 shrink-0 items-center gap-2.5 pr-1 pl-2.5">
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
      {open ? <StepAnswerView answer={answer} forWho={forWho} className="pt-0.5 pr-2.5 pb-2 pl-9" /> : null}
    </li>
  );
}
