import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, LockKeyIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import type { StepView } from "./run-state";

/**
 * How a step went, 16 wide, with the words for a screen reader: the halftone while it runs, a check, a
 * red cross when it failed, ⊘ when someone said no. A clock while a card holds it, amber only for the
 * person who can answer.
 */
export function StepIcon({ step, waiting = null }: { step: Pick<StepView, "status" | "hidden">; waiting?: { mine: boolean } | null }) {
  if (step.hidden !== undefined) {
    return <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
  if (waiting) {
    return <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-label="Waiting" className={waiting.mine ? "size-4 shrink-0 text-warning" : "size-4 shrink-0 text-muted-foreground"} />;
  }
  switch (step.status) {
    case "running":
      return <WorkingDots label="Doing now" />;
    case "ok":
      return <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Done" className="size-4 shrink-0 text-muted-foreground" />;
    case "error":
      return <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} aria-label="Failed" className="size-4 shrink-0 text-destructive" />;
    case "denied":
      return <HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.75} aria-label="Denied" className="size-4 shrink-0 text-muted-foreground" />;
    case "interrupted":
      return (
        <span role="img" className="flex w-4 shrink-0 justify-center" aria-label="Stopped">
          <span className="size-2.5 rounded-[2px] bg-line-number" />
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
