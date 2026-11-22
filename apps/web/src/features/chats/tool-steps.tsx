import { Spinner } from "@otterflo/ui/components/spinner";
import {
  Cancel01Icon,
  Clock01Icon,
  HugeiconsIcon,
  LockKeyIcon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { firstName } from "./format";
import type { RunState, StepView } from "./run-state";

/*
 * Tool steps (W04 to W06, board 05 "Tool step states"): one quiet list per stretch of work, 28px
 * rows inside a 1px frame. A plain title, then what came of it at the right: a green check when
 * it worked, the orange spinner while it runs, a yellow clock while it waits for someone, a red
 * cross when it failed, a grey ⊘ when someone said no.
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

/** The person's reason in a denied step's summary ("Denied: Priya Shah denied this: not now"), if any. */
export function deniedReason(summary: string | null): string | null {
  if (!summary) return null;
  const reason = summary
    .replace(/^Denied[:.]?\s*/i, "")
    .replace(/^.{1,80}? denied this[:.]?\s*/i, "")
    .trim();
  return reason || null;
}

export function ToolSteps({ steps, run, viewerId }: { steps: readonly StepView[]; run: RunState; viewerId: string }) {
  return (
    <ol aria-label="Steps" className="flex flex-col rounded-lg border border-border py-1">
      {steps.map((step) => {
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
          // "Denied: Priya Shah denied this: not this file" reads better as "Denied by you: not this file".
          const reason = approval?.message?.trim() || deniedReason(step.summary);
          const who = by?.userId ? (by.userId === viewerId ? "you" : firstName(by.name)) : null;
          meta = who ? `Denied by ${who}${reason ? `: ${reason}` : ""}` : reason ? `Denied: ${reason}` : "Denied";
        } else if (step.status === "interrupted") {
          // The run's own line says who stopped it.
          meta = null;
        }

        if (step.hidden !== undefined) {
          return (
            <li key={step.stepId} className="flex h-7 shrink-0 items-center gap-2.5 px-2.5">
              <StepIcon step={step} waiting={false} />
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                Hidden{step.hidden ? `: used ${step.hidden}` : ""}
              </span>
            </li>
          );
        }
        return (
          <li key={step.stepId} className="flex h-7 shrink-0 items-center gap-2.5 px-2.5">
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
          </li>
        );
      })}
    </ol>
  );
}
