import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { TaskDone01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { nodeTarget } from "@/features/files/open-node";
import { openHere } from "@/features/chats/item-cards/item-card";
import { useNow } from "@/features/chats/use-now";
import { useRunsStore } from "@/features/chats/use-runs";
import { NameText } from "@/features/chats/work-line";
import { WorkingWord } from "@/features/chats/working-word";
import { activityItemClass } from "@/shell/activity-bar";
import { KeepAllButtons, ReviewFileRow, RunKindIcon, SectionHeading, WaitingLine } from "./run-bits";
import { reviewGroupLabel } from "./run-names";
import { openRunSheet } from "./run-sheet-store";
import { costLabel, elapsedLabel, leadWaitLine, openOf, placeLabel, reviewBadge, runningBadge, runningItemKind, runningSummary, summaryLine, type RunningBadge, type RunningRow, type RunningSummary } from "./running";
import type { ReviewFile, ReviewGroup } from "./to-review";
import { useReviewActions, useToReview } from "./use-review";
import { useRunning } from "./use-running";
import { LeadStopDialog } from "@/features/swarms/stop-confirm";

/*
 * Every working agent, from anywhere (the activity bar's "Running", above help and the workspace
 * square): the halftone sea while runs work, with one badge, their count, on amber when one waits
 * for the person. When none works but changes wait for Keep, the item is "Review" with their count;
 * with neither, it isn't there at all (the founder, 2026-12-04: it said "Running" while nothing ran).
 * Its popover lists what waits for review first, then each run at work: what it is, what it does
 * now, where it runs, how long and what it cost, "Waiting for you" when it waits, and Stop.
 */

// The popover's parts, with nothing of their own to fetch ----------------------------------------

export interface RunningPopoverProps {
  rows: readonly RunningRow[];
  groups: readonly ReviewGroup[];
  now: number;
  onOpen: (row: RunningRow) => void;
  /** A row's address, when it has one (a chat's, a task's), and a file's: real links open in a new tab too. */
  hrefOf?: (row: RunningRow) => string | undefined;
  fileHref?: (file: ReviewFile) => string | undefined;
  onStop: (row: RunningRow) => void;
  onKeepAll: (files: readonly ReviewFile[]) => void;
  onRewindAll: (files: readonly ReviewFile[]) => void;
  onOpenFile: (file: ReviewFile) => void;
  /** The list hasn't loaded yet. */
  loading?: boolean;
}

export function RunningPopoverView({ rows, groups, now, onOpen, hrefOf, fileHref, onStop, onKeepAll, onRewindAll, onOpenFile, loading = false }: RunningPopoverProps) {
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
                      href={fileHref?.(file)}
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
                <RunningRowView key={row.id} row={row} now={now} href={hrefOf?.(row)} onOpen={() => onOpen(row)} onStop={() => onStop(row)} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * One run at work: its mark, what it is, what it does now (or that it waits), where, how long, what
 * it cost, and Stop. The whole row opens the run; with `href` (a chat or a task) it is a real link,
 * so ⌘ or Ctrl or the middle button opens it in a new tab. Files and tasks in its step's name open
 * on their own.
 */
export function RunningRowView({ row, now, onOpen, onStop, href }: { row: RunningRow; now: number; onOpen: () => void; onStop: () => void; href?: string }) {
  // A lead waiting for the agents it started: its clock is stopped, and its line says how many go.
  const leadWait = leadWaitLine(row);
  const meta = [row.agentName, placeLabel(row.place), leadWait ? null : elapsedLabel(row.startedAt, now), costLabel(row.costUsd)].filter(Boolean).join(" · ");
  // The row's link covers it (`after:`); the step's own links sit above that.
  const opener = "min-w-0 truncate text-left text-sm font-medium text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-lg";
  return (
    <div
      role="listitem"
      data-run={row.id}
      data-waiting={row.waiting ? "" : undefined}
      className="group/run relative flex items-start gap-1 rounded-lg hover:bg-accent focus-within:bg-accent"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5 py-2 pl-2">
        <RunKindIcon kind={row.kind} className="mt-px" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {row.taskKey ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.taskKey}</span> : null}
            {href ? (
              <a href={href} onClick={(event) => openHere(event, onOpen)} className={opener}>
                {row.title}
              </a>
            ) : (
              <button type="button" onClick={onOpen} className={opener}>
                {row.title}
              </button>
            )}
          </span>
          {row.waiting ? (
            // A run that waits for the person keeps its sea; its words turn amber.
            <span className="flex min-w-0 items-center gap-1.5">
              <HalftoneSea state="working" size="row" />
              <WaitingLine label={row.waiting.label} dot={false} />
            </span>
          ) : leadWait ? (
            // Its agents work while it waits: the sea, and how many of them go.
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-tint-foreground" data-lead-waiting="">
              <HalftoneSea state={row.agents && row.agents.going > 0 ? "working" : "done"} size="row" />
              <span className="min-w-0 truncate">{leadWait}</span>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <HalftoneSea state={row.status === "queued" ? "done" : "working"} size="row" />
              <span className={cn("relative z-10 min-w-0 truncate", row.status !== "queued" && "text-foreground")}>
                {row.stepParts ? <NameText parts={row.stepParts} /> : (row.step ?? (row.status === "queued" ? "Queued" : <WorkingWord runId={row.id} />))}
              </span>
            </span>
          )}
          <span className="truncate text-xs text-muted-foreground">{meta}</span>
        </span>
      </div>
      {row.canStop ? (
        <Button variant="ghost" size="sm" className="relative z-10 mt-1.5 mr-1.5" loading={row.stopping} onClick={onStop} aria-label={`Stop ${row.title}`}>
          Stop
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The activity bar item's mark. While runs work: the moving sea and one badge, the number at work,
 * as the other items' badges are, on amber when any waits for the person. When none works but
 * changes wait for review: a review mark and their count. Nothing when there is neither.
 */
export function RunningMark({ summary, onTint = false }: { summary: RunningSummary; onTint?: boolean }) {
  const kind = runningItemKind(summary);
  if (kind === "review") {
    return (
      <span className="relative flex h-6 w-6 items-center justify-center">
        <HugeiconsIcon icon={TaskDone01Icon} strokeWidth={1.5} aria-hidden className="size-6" />
        <CountBadge badge={reviewBadge(summary)} slot="review-count" onTint={onTint} />
      </span>
    );
  }
  if (kind === "hidden") return null;
  return (
    <span className="relative flex h-6 w-6 items-center justify-center">
      <HalftoneSea state="working" size="icon" />
      <CountBadge badge={runningBadge(summary)} slot="running-count" onTint={onTint} />
    </span>
  );
}

function CountBadge({ badge, slot, onTint }: { badge: RunningBadge | null; slot: string; onTint: boolean }) {
  if (!badge) return null;
  return (
    <span
      data-slot={slot}
      data-waiting={badge.waiting ? "" : undefined}
      aria-hidden
      className={cn(
        "absolute -top-1.5 left-4 flex h-4 min-w-4 items-center justify-center rounded-[6px] border-2 px-1 text-[10px] leading-3 font-bold tabular-nums",
        onTint ? "border-tint" : "border-sidebar",
        badge.waiting ? "bg-warning text-background" : "bg-primary text-primary-foreground",
      )}
    >
      {badge.text}
    </span>
  );
}

/** "Running" while runs work; "Review" when only changes wait for Keep. */
export function runningItemName(summary: RunningSummary): string {
  return runningItemKind(summary) === "review" ? "Review" : "Running";
}

/** "2 running, 1 waits for you": the item's name for screen readers, saying what its badge says. */
export function runningLabel(summary: RunningSummary): string {
  if (runningItemKind(summary) === "review") return `Review: ${summary.toReview === 1 ? "1 change" : `${summary.toReview} changes`} to review`;
  const parts = [summary.running ? `${summary.running} running` : "Nothing running"];
  if (summary.waiting) parts.push(summary.waiting === 1 ? "1 waits for you" : `${summary.waiting} wait for you`);
  if (summary.leads) parts.push(summary.leads === 1 ? "1 waits for the agents it started" : `${summary.leads} wait for the agents they started`);
  return `Running: ${parts.join(", ")}`;
}

/** The item as the activity bar draws it, open or not; nothing when there is nothing to show. */
export function RunningItemView({ summary, open = false }: { summary: RunningSummary; open?: boolean }) {
  if (runningItemKind(summary) === "hidden" && !open) return null;
  return (
    <span data-active={open ? "" : undefined} className={activityItemClass}>
      <RunningMark summary={summary} onTint={open} />
      <span className="max-w-full truncate text-[10px] leading-[13px] font-medium">{runningItemName(summary)}</span>
    </span>
  );
}

// The item, live ----------------------------------------------------------------------------------

export function RunningActivityItem() {
  const [open, setOpen] = useState(false);
  // A lead with agents going asks first (features/swarms), in a confirm outside the popover.
  const [stopLead, setStopLead] = useState<RunningRow | null>(null);
  const store = useRunsStore();
  const running = useRunning({ watch: open });
  const review = useToReview();
  const summary = runningSummary(running.rows, review.files.length);
  const leadStop = (
    <LeadStopDialog
      runId={stopLead?.id ?? null}
      leadAgent={stopLead?.agentName ?? ""}
      going={stopLead?.agents?.going ?? 0}
      onClose={() => setStopLead(null)}
      onConfirm={() => (stopLead ? stopRow(store, stopLead) : undefined)}
    />
  );
  // Nothing at work and nothing to review: no item. An open popover stays until it closes (Keep
  // all can empty it while it is open).
  if (runningItemKind(summary) === "hidden" && !open) return stopLead ? leadStop : null;
  return (
    <>
      {leadStop}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label={runningLabel(summary)} data-active={open ? "" : undefined} className={activityItemClass}>
          {runningItemKind(summary) === "hidden" ? (
            // Emptied while open (Keep all): the review mark without a count until it closes.
            <span className="relative flex h-6 w-6 items-center justify-center">
              <HugeiconsIcon icon={TaskDone01Icon} strokeWidth={1.5} aria-hidden className="size-6" />
            </span>
          ) : (
            <RunningMark summary={summary} onTint={open} />
          )}
          <span className="max-w-full truncate text-[10px] leading-[13px] font-medium">{runningItemKind(summary) === "hidden" ? "Review" : runningItemName(summary)}</span>
        </PopoverTrigger>
        <PopoverContent side="right" align="end" sideOffset={8} aria-label="Running" className="w-[400px] p-0">
          {open ? (
            <RunningPopover
              rows={running.rows}
              loading={!running.loaded}
              onClose={() => setOpen(false)}
              onStopLead={(row) => {
                setOpen(false);
                setStopLead(row);
              }}
            />
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
}

/** Stops a row's run, saying so. */
function stopRow(store: ReturnType<typeof useRunsStore>, row: RunningRow) {
  void store
    .stop(row.id)
    .then(() => toast(`Stopping ${row.title}`))
    .catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }));
}

function RunningPopover({
  rows,
  loading,
  onClose,
  onStopLead,
}: {
  rows: readonly RunningRow[];
  loading: boolean;
  onClose: () => void;
  /** A lead with agents going: its confirm opens. */
  onStopLead: (row: RunningRow) => void;
}) {
  const navigate = useNavigate();
  const store = useRunsStore();
  const review = useToReview();
  const actions = useReviewActions();
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const now = useNow(1_000, rows.length > 0);
  const hrefOf = (row: RunningRow) => {
    const target = openOf(row);
    if (target.to === "chat") return pathIn(workspace.slug, at.chat({ id: target.chatId, title: target.title }));
    if (target.to === "task") return pathIn(workspace.slug, at.task({ id: target.taskId, title: target.title }));
    return undefined;
  };
  return (
    // A file or task named in a step opens in the app: the popover closes behind it.
    <div onClickCapture={(event) => ((event.target as HTMLElement).closest("a[data-item-text]") ? onClose() : undefined)}>
    <ChatItemsProvider>
    <RunningPopoverView
      rows={rows}
      groups={review.groups}
      now={now}
      loading={loading}
      hrefOf={hrefOf}
      fileHref={(file) => pathIn(workspace.slug, nodeTarget(tree, file.node))}
      onOpen={(row) => {
        onClose();
        const target = openOf(row);
        if (target.to === "chat") void navigate(at.chat({ id: target.chatId, title: target.title }));
        else if (target.to === "task") void navigate(at.task({ id: target.taskId, title: target.title }));
        else openRunSheet({ runId: target.runId, title: target.title, ...(target.path ? { path: target.path } : {}) });
      }}
      onStop={(row) => ((row.agents?.going ?? 0) > 0 ? onStopLead(row) : stopRow(store, row))}
      onKeepAll={(files) => actions.keepAll(files)}
      onRewindAll={(files) => void actions.rewindAll(files)}
      onOpenFile={(file) => {
        onClose();
        // A design's file opens its design in Design (features/files/open-node.ts).
        void navigate(nodeTarget(tree, file.node));
      }}
    />
    </ChatItemsProvider>
    </div>
  );
}
