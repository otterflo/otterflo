import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { AlertCircleIcon, ArrowDown01Icon, Clock01Icon, HugeiconsIcon, RepeatIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RunnerMark } from "./runner-mark";
import { presenceOf } from "./status";
import type { Runner } from "./types";
import type { RunnerEnding, RunnerWait } from "./run-wait";

/*
 * A run and its remote runner (W103): the box that says a run waits for its runner, with the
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
 * W103, left: "Waiting for Build server · offline 4 min · starts when it's back", Stop at the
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
    <div role="status" className={cn("flex flex-col gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5", className)}>
      <div className="flex items-center gap-2.5">
        <RunnerMark name={runner?.name ?? "runner"} presence={presence} size="lg" className="size-8 rounded-md [&>svg]:size-4" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{wait.title}</span>
          <span className="truncate text-xs text-muted-foreground">{wait.detail}</span>
        </span>
        {onStop ? (
          <Button variant="outline" size="sm" loading={stopping} onClick={onStop} aria-label="Stop the run" className="shrink-0 pl-2">
            <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />
            Stop
            {stopKeys ? <Kbd aria-hidden keys={stopKeys} variant="quiet" size="sm" /> : null}
          </Button>
        ) : null}
      </div>
      {wait.deadline ? (
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={cn("block h-full rounded-full", wait.tone === "busy" ? "bg-agent" : "bg-muted-foreground/60")}
              style={{ width: `${Math.round((wait.elapsed ?? 0) * 100)}%` }}
            />
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{wait.deadline}</span>
        </div>
      ) : null}
    </div>
  );
}

/** The "Ended" badge in a run card's header. */
export function EndedBadge() {
  return <span className="inline-flex h-[18px] shrink-0 items-center rounded-sm bg-destructive/10 px-1.5 text-2xs font-medium text-destructive">Ended</span>;
}

/**
 * W103, middle: the API's sentence with the red mark, what ran and for how long, then Start
 * again (⌘↵, while focus is in the card) and Start elsewhere. A removed runner can't take the run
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
    <div className="flex flex-col gap-2">
      <p className="flex items-start gap-2 text-sm text-foreground">
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <span>{error}</span>
      </p>
      {context ? (
        <p className="flex items-center gap-1.5 pl-6 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{context}</span>
        </p>
      ) : null}
      {again || onStartElsewhere ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-6">
          {again ? (
            <Button size="sm" shortcut="mod+enter" loading={starting} onClick={again}>
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Start again
            </Button>
          ) : null}
          {onStartElsewhere ? (
            <Button size="sm" variant={again ? "outline" : "default"} onClick={onStartElsewhere}>
              Start elsewhere
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
