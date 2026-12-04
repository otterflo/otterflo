import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { useNow } from "@/features/chats/use-now";
import { useRunsStore } from "@/features/chats/use-runs";
import { activityItemClass } from "@/shell/activity-bar";
import { KeepAllButtons, ReviewFileRow, RunKindIcon, SectionHeading, WaitingLine } from "./run-bits";
import { reviewGroupLabel } from "./run-names";
import { openRunSheet } from "./run-sheet-store";
import { costLabel, elapsedLabel, openOf, placeLabel, runningSummary, summaryLine, type RunningRow, type RunningSummary } from "./running";
import type { ReviewFile, ReviewGroup } from "./to-review";
import { useReviewActions, useToReview } from "./use-review";
import { useRunning } from "./use-running";

/*
 * Every working agent, from anywhere (the activity bar's "Running", above help and the workspace
 * square): the halftone sea while runs work, with their count; flat and gray when none does; the
 * amber dot when one waits for the person; and, apart from those, how many of the agents' changes
 * wait for their Keep. Its popover
 * lists what waits for review first (To review), then each run at work: what it is, what it does
 * now, where it runs, how long and what it cost, "Waiting for you" when it waits, and Stop.
 */

// The popover's parts, with nothing of their own to fetch ----------------------------------------

export interface RunningPopoverProps {
  rows: readonly RunningRow[];
  groups: readonly ReviewGroup[];
  now: number;
  onOpen: (row: RunningRow) => void;
  onStop: (row: RunningRow) => void;
  onKeepAll: (files: readonly ReviewFile[]) => void;
  onRewindAll: (files: readonly ReviewFile[]) => void;
  onOpenFile: (file: ReviewFile) => void;
  /** The list hasn't loaded yet. */
  loading?: boolean;
}

export function RunningPopoverView({ rows, groups, now, onOpen, onStop, onKeepAll, onRewindAll, onOpenFile, loading = false }: RunningPopoverProps) {
  const files = groups.flatMap((group) => group.files);
  const summary = runningSummary(rows, files.length);
  return (
    <div className="flex max-h-[min(640px,80svh)] flex-col">
      <div className="flex items-baseline justify-between gap-3 px-3.5 pt-3 pb-2">
        <h2 className="text-sm font-semibold text-foreground">Running</h2>
        {summary.running || summary.toReview ? <span className="text-xs text-muted-foreground tabular-nums">{summaryLine(summary)}</span> : null}
      </div>
      <div className="flex min-h-0 flex-col gap-1 overflow-y-auto px-1.5 pb-1.5">
        <section aria-label="To review" className="flex flex-col">
          <SectionHeading title="To review" count={files.length}>
            {groups.length > 1 ? (
              <Button variant="ghost" size="sm" onClick={() => onKeepAll(files)}>
                Keep all {files.length}
              </Button>
            ) : null}
          </SectionHeading>
          {groups.length === 0 ? (
            <p className="px-2 pb-1.5 text-xs text-muted-foreground">Nothing to review.</p>
          ) : (
            groups.map((group) => (
              <div key={group.key} className="flex flex-col">
                <div className="flex h-7 items-center gap-2 pr-1 pl-2">
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{reviewGroupLabel(group)}</span>
                  <span className="flex shrink-0 items-center gap-0.5">
                    <KeepAllButtons count={group.files.length} onKeepAll={() => onKeepAll(group.files)} onRewindAll={() => onRewindAll(group.files)} />
                  </span>
                </div>
                <div role="list" aria-label={reviewGroupLabel(group)} className="flex flex-col">
                  {group.files.map((file) => (
                    <ReviewFileRow
                      key={file.nodeId}
                      file={file}
                      onKeep={() => onKeepAll([file])}
                      onRewind={() => onRewindAll([file])}
                      onOpen={() => onOpenFile(file)}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </section>
        <div aria-hidden className="mx-2 my-1 h-px bg-border" />
        <section aria-label="Agents at work" className="flex flex-col">
          <SectionHeading title="At work" count={rows.length} />
          {loading ? (
            <p className="px-2 pb-2 text-xs text-muted-foreground">Loading</p>
          ) : rows.length === 0 ? (
            // When nothing runs, the sea lies flat and gray.
            <div className="flex flex-col items-center gap-2.5 pt-3 pb-3 text-sm text-muted-foreground">
              <HalftoneSea state="done" size="frame" style={{ width: 120, height: 36 }} />
              Nothing is running.
            </div>
          ) : (
            <div role="list" className="flex flex-col">
              {rows.map((row) => (
                <RunningRowView key={row.id} row={row} now={now} onOpen={() => onOpen(row)} onStop={() => onStop(row)} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** One run at work: its mark, what it is, what it does now (or that it waits), where, how long, what it cost, and Stop. */
export function RunningRowView({ row, now, onOpen, onStop }: { row: RunningRow; now: number; onOpen: () => void; onStop: () => void }) {
  const meta = [row.agentName, placeLabel(row.place), elapsedLabel(row.startedAt, now), costLabel(row.costUsd)].filter(Boolean).join(" · ");
  return (
    <div role="listitem" data-run={row.id} data-waiting={row.waiting ? "" : undefined} className="group/run flex items-start gap-1 rounded-lg hover:bg-accent focus-within:bg-accent">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg py-2 pl-2 text-left outline-none">
        <RunKindIcon kind={row.kind} className="mt-px" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {row.taskKey ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.taskKey}</span> : null}
            <span className="min-w-0 truncate text-sm font-medium text-foreground">{row.title}</span>
          </span>
          {row.waiting ? (
            // A run that waits for the person keeps its sea; its words turn amber.
            <span className="flex min-w-0 items-center gap-1.5">
              <HalftoneSea state="working" size="row" />
              <WaitingLine label={row.waiting.label} dot={false} />
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <HalftoneSea state={row.status === "queued" ? "done" : "working"} size="row" />
              <span className={cn("min-w-0 truncate", row.status !== "queued" && "text-foreground")}>{row.step ?? (row.status === "queued" ? "Queued" : "Working")}</span>
            </span>
          )}
          <span className="truncate text-xs text-muted-foreground">{meta}</span>
        </span>
      </button>
      {row.canStop ? (
        <Button variant="ghost" size="sm" className="mt-1.5 mr-1.5" loading={row.stopping} onClick={onStop} aria-label={`Stop ${row.title}`}>
          Stop
        </Button>
      ) : null}
    </div>
  );
}

/** The activity bar item's mark: the sea (moving while runs work, flat and gray when none does), the waiting dot, and the two counts. */
export function RunningMark({ summary }: { summary: RunningSummary }) {
  const working = summary.running > 0;
  return (
    <span className="relative flex h-6 w-6 items-center justify-center">
      <HalftoneSea state={working ? "working" : "done"} size="icon" />
      {summary.waiting > 0 ? (
        <span data-slot="running-waiting" aria-hidden className="absolute -top-1 -left-1 size-2.5 rounded-full border-2 border-sidebar bg-warning" />
      ) : null}
      {working ? (
        <span
          data-slot="running-count"
          className="absolute -top-1.5 left-4 flex h-4 min-w-4 items-center justify-center rounded-[6px] border-2 border-sidebar bg-primary px-1 text-[10px] leading-3 font-bold text-primary-foreground tabular-nums"
        >
          {summary.running > 99 ? "99+" : summary.running}
        </span>
      ) : null}
      {summary.toReview > 0 ? (
        <span
          data-slot="review-count"
          className="absolute -bottom-1 left-4 flex h-4 min-w-4 items-center justify-center rounded-[6px] border-2 border-sidebar bg-tint px-1 text-[10px] leading-3 font-bold text-tint-foreground tabular-nums"
        >
          {summary.toReview > 99 ? "99+" : summary.toReview}
        </span>
      ) : null}
    </span>
  );
}

/** "2 running, 1 waits for you, 5 to review": the item's name for screen readers. */
export function runningLabel(summary: RunningSummary): string {
  const parts = [summary.running ? `${summary.running} running` : "Nothing running"];
  if (summary.waiting) parts.push(summary.waiting === 1 ? "1 waits for you" : `${summary.waiting} wait for you`);
  if (summary.toReview) parts.push(`${summary.toReview} to review`);
  return `Running: ${parts.join(", ")}`;
}

/** The item as the activity bar draws it, open or not. */
export function RunningItemView({ summary, open = false }: { summary: RunningSummary; open?: boolean }) {
  return (
    <span data-active={open ? "" : undefined} className={activityItemClass}>
      <RunningMark summary={summary} />
      <span className="max-w-full truncate text-[10px] leading-[13px] font-medium">Running</span>
    </span>
  );
}

// The item, live ----------------------------------------------------------------------------------

export function RunningActivityItem() {
  const [open, setOpen] = useState(false);
  const running = useRunning({ watch: open });
  const review = useToReview();
  const summary = runningSummary(running.rows, review.files.length);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={runningLabel(summary)} data-active={open ? "" : undefined} className={activityItemClass}>
        <RunningMark summary={summary} />
        <span className="max-w-full truncate text-[10px] leading-[13px] font-medium">Running</span>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={8} aria-label="Running" className="w-[400px] p-0">
        {open ? <RunningPopover rows={running.rows} loading={!running.loaded} onClose={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function RunningPopover({ rows, loading, onClose }: { rows: readonly RunningRow[]; loading: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const store = useRunsStore();
  const review = useToReview();
  const actions = useReviewActions();
  const now = useNow(1_000, rows.length > 0);
  return (
    <RunningPopoverView
      rows={rows}
      groups={review.groups}
      now={now}
      loading={loading}
      onOpen={(row) => {
        onClose();
        const target = openOf(row);
        if (target.to === "chat") void navigate(at.chat({ id: target.chatId, title: target.title }));
        else if (target.to === "task") void navigate(at.task({ id: target.taskId, title: target.title }));
        else openRunSheet({ runId: target.runId, title: target.title, ...(target.path ? { path: target.path } : {}) });
      }}
      onStop={(row) =>
        void store
          .stop(row.id)
          .then(() => toast(`Stopping ${row.title}`))
          .catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }))
      }
      onKeepAll={(files) => actions.keepAll(files)}
      onRewindAll={(files) => void actions.rewindAll(files)}
      onOpenFile={(file) => {
        onClose();
        void navigate(at.file(file.node));
      }}
    />
  );
}
