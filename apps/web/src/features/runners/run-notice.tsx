import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { AlertCircleIcon, ArrowDown01Icon, HugeiconsIcon, RepeatIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RunnerMark } from "./runner-mark";
import { presenceOf } from "./status";
import type { Runner } from "./types";
import type { RunnerEnding, RunnerWait } from "./run-wait";

/*
 * A run and its remote runner: the box that says a run waits for its runner, with the
 * 10 minutes it has left, and the body of a run that ended because of its runner, with Start
 * again and Start elsewhere. Chat run cards and task run cards share them.
 */

/** The runner a run went to, as far as the person can see it: null for members. */
export function runnerOf(runners: readonly Runner[], runnerId: string | null | undefined): Runner | null {
  return runnerId ? (runners.find((runner) => runner.id === runnerId) ?? null) : null;
}

/** The runner's name for a card: the API's message says it, else the list, else "its runner". */
export function endingRunnerName(ending: RunnerEnding, runner: Pick<Runner, "name"> | null): string {
  return ending.runnerName ?? runner?.name ?? "its runner";
}

/**
 * "Waiting for Build server · offline 4 min · starts when it's back", Stop at the
 * right when the person may stop it, then a thin bar of its 10 minutes and when it ends.
 */
export function RunnerWaitNotice({
  wait,
  runner,
  onStop,
  stopping,
  stopKeys,
  className,
}: {
  wait: RunnerWait;
  /** Null for members: the mark is a plain machine. */
  runner: Pick<Runner, "name" | "status" | "lastSeenAt"> | null;
  onStop?: () => void;
  stopping?: boolean;
  /**
   * The key that stops the run where it shows (`mod+.`), as a hint chip only: the chat's composer
   * and the task's header own that key, so the button here doesn't bind it a second time.
   */
  stopKeys?: string;
  className?: string;
}) {
  const presence = runner ? presenceOf(runner) : "offline";
  return (
    <div role="status" className={cn("flex min-w-0 flex-col gap-3 rounded-lg border border-line-raised bg-card p-3", className)}>
      <div className="flex min-w-0 flex-wrap items-start gap-2.5">
        <RunnerMark presence={presence} className="mt-px" />
        <span className="flex min-w-0 flex-[1_1_160px] flex-col gap-1">
          <span className="text-sm font-medium wrap-anywhere text-foreground">{wait.title}</span>
          <span className="text-[12px] leading-4 text-muted-foreground">{wait.detail}</span>
        </span>
        {onStop ? (
          <KeyTooltip keys={stopKeys ?? ""}>
            <Button variant="outline" size="sm" loading={stopping} onClick={onStop} aria-label="Stop the run" className="shrink-0 pl-2">
              <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />
              Stop
            </Button>
          </KeyTooltip>
        ) : null}
      </div>
      {wait.deadline ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <span aria-hidden className="h-1 min-w-24 flex-1 overflow-hidden rounded-full bg-meter-track">
            <span
              className={cn("block h-full rounded-full", wait.tone === "busy" ? "bg-agent" : "bg-line-number")}
              style={{ width: `${Math.round((wait.elapsed ?? 0) * 100)}%` }}
            />
          </span>
          <span className="text-[12px] leading-4 text-muted-foreground">{wait.deadline}</span>
        </div>
      ) : null}
    </div>
  );
}

/** The "Ended" badge in a run card's header. */
export function EndedBadge() {
  return <span className="inline-flex h-[18px] shrink-0 items-center rounded-sm bg-tag-red px-1.5 text-2xs font-medium text-destructive">Ended</span>;
}

/**
 * The API's sentence with the red mark, what ran and for how long, then Start
 * again (⌘↵, only while focus is in here) and Start elsewhere. A removed runner can't take the run
 * again, so only Start elsewhere shows then.
 */
export function RunnerEndedBody({
  error,
  ending,
  context,
  onStartAgain,
  onStartElsewhere,
  starting,
}: {
  error: string;
  ending: RunnerEnding;
  /** "DEV-212 · ran 6 min before it ended". */
  context?: ReactNode;
  onStartAgain?: () => void;
  onStartElsewhere?: () => void;
  starting?: boolean;
}) {
  const again = ending.canStartAgain ? onStartAgain : undefined;
  return (
    <ShortcutScope className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-start gap-2.5 text-sm">
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="wrap-anywhere text-foreground">{error}</p>
          {context ? <p className="text-[12px] leading-4 wrap-anywhere text-muted-foreground">{context}</p> : null}
        </div>
      </div>
      {again || onStartElsewhere ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {again ? (
            <Button shortcut="mod+enter" loading={starting} onClick={again}>
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Start again
            </Button>
          ) : null}
          {onStartElsewhere ? (
            <Button variant={again ? "outline" : "default"} onClick={onStartElsewhere}>
              Start elsewhere
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </ShortcutScope>
  );
}
