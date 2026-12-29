import type { ReactNode } from "react";
import { Alert02Icon, AlertCircleIcon, ArrowReloadHorizontalIcon, HugeiconsIcon, LockKeyIcon, StopIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { type PlanLimit, planLimitLine } from "@/features/machines/plan-limit";
import { RunnerEndedBody } from "@/features/runners/run-notice";
import { ranFor, type RunnerEnding } from "@/features/runners/run-wait";
import { SummaryText } from "@/features/runs/summary-text";
import { BudgetStopNotice } from "@/features/spend/ask";
import { baseName, duration, firstName } from "./format";
import { HiddenAnswer, PlaceList } from "./hidden-line";
import { hiddenEndLead, hiddenPlaces } from "./hidden-text";
import { runEndParts, type RunEndParts, type RunState } from "./run-state";

/*
 * How a run ended, when that isn't just its answer: it failed, someone stopped it, a budget or a
 * plan's limit did, or a file of someone else's was newer than its own. These lines never fold away.
 */

/** Something that went wrong or stopped, in words. Red is for what failed. */
export function TroubleLine({ icon, failed = false, note, children }: { icon: IconSvgElement; failed?: boolean; note?: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 items-start gap-2 text-sm", failed ? "text-destructive" : "text-muted-foreground")}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        {children}
        {note ? <span className="block text-muted-foreground">{note}</span> : null}
      </div>
    </div>
  );
}

/** While the run's events don't reach this tab. The run itself goes on. */
export function Reconnecting() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
      Connection lost. Reconnecting
    </p>
  );
}

export function RunEnd({
  run,
  viewerId,
  ending,
  silent = null,
  onStartAgain,
  onStartElsewhere,
}: {
  run: RunState;
  viewerId: string;
  /** Its remote runner ended it: the reason comes with Start again and Start elsewhere. */
  ending: RunnerEnding | null;
  /** Said when it finished and left nothing to see: "Otterflo finished without an answer". */
  silent?: string | null;
  onStartAgain?: () => void;
  onStartElsewhere?: () => void;
}) {
  const end = runEndParts(run);
  if (!end) return null;
  if (end.hidden) return <HiddenEnd run={run} end={end} />;
  if (!end.error && !end.stopped && !end.summary && !end.conflicts.length && !silent) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {end.error && ending ? (
        <div className="min-w-0 rounded-lg border border-line-raised bg-card p-3">
          <RunnerEndedBody error={end.error} ending={ending} context={endedContext(run)} onStartAgain={onStartAgain} onStartElsewhere={onStartElsewhere} />
        </div>
      ) : end.error && end.planLimit ? (
        // A plan that ran out is no failure: it goes on when the plan does.
        <TroubleLine icon={AlertCircleIcon} note={/Claude Code said: .+/s.exec(end.error)?.[0] ?? null}>
          {planRanOut(run, end.planLimit, viewerId)}
        </TroubleLine>
      ) : end.error ? (
        <TroubleLine icon={AlertCircleIcon} failed>
          {end.error}
        </TroubleLine>
      ) : null}
      {end.stopped ? (
        <TroubleLine icon={StopIcon}>
          <SummaryText text={stoppedLine(run, viewerId)} />
        </TroubleLine>
      ) : null}
      {/* A budget stopped it: its person can ask to carry on (features/spend). */}
      {end.stopped ? <BudgetStopNotice runId={run.runId} summary={run.summary} startedBy={run.run?.startedBy.userId} viewerId={viewerId} /> : null}
      {end.summary ? (
        <p dir="auto" className="text-[15px] leading-6 wrap-anywhere whitespace-pre-wrap text-foreground">
          <SummaryText text={end.summary} />
        </p>
      ) : null}
      {silent && !end.summary ? <p className="text-sm text-muted-foreground">{silent}</p> : null}
      {end.conflicts.length > 0 ? (
        <TroubleLine icon={Alert02Icon}>
          Not saved, because someone else changed {end.conflicts.length === 1 ? "it" : "them"} during the run: {end.conflicts.map(baseName).join(", ")}
        </TroubleLine>
      ) : null}
    </div>
  );
}

/**
 * The end of a run that used folders, data sources or accounts this reader can't see: why it
 * failed stays hidden, and so does its summary, where nothing else it wrote says so already.
 */
function HiddenEnd({ run, end }: { run: RunState; end: RunEndParts }) {
  const status = run.status === "failed" ? "failed" : run.status === "stopped" ? "stopped" : "finished";
  if (status === "finished") {
    if (run.blocks.some((block) => block.kind === "text" && (block.hidden || block.text.trim()))) return null;
    return <HiddenAnswer sources={end.hidden!} dataSources={end.hiddenDataSources ?? undefined} plugins={end.hiddenPlugins ?? undefined} />;
  }
  const lead = hiddenEndLead(status, end.durationMs !== null && end.durationMs >= 1000 ? duration(end.durationMs) : null);
  if (status === "stopped") return <TroubleLine icon={StopIcon}>{lead}</TroubleLine>;
  return (
    <TroubleLine
      icon={AlertCircleIcon}
      failed
      note={
        <>
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="mr-1.5 mb-0.5 inline size-3.5 align-middle" />
          Error hidden, it used <PlaceList places={hiddenPlaces(end.hidden, end.hiddenDataSources, end.hiddenPlugins)} />
        </>
      }
    >
      {lead}
    </TroubleLine>
  );
}

/** "Your Claude plan's 5-hour limit ran out · resets 3:40 PM", or whose it was. It says all the error does, and its time stays right. */
function planRanOut(run: RunState, limit: PlanLimit, viewerId: string): string {
  const line = planLimitLine(limit);
  const starter = run.run?.startedBy;
  if (!starter || starter.userId === viewerId) return line;
  return line.replace(/^Your\b/, `${firstName(starter.name) || "Someone"}'s`);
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
