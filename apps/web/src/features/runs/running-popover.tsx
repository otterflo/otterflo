import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { openHere } from "@/features/chats/item-cards/item-card";
import { useNow } from "@/features/chats/use-now";
import { useRunsStore } from "@/features/chats/use-runs";
import { NameText } from "@/features/chats/work-line";
import { WorkingWord } from "@/features/chats/working-word";
import type { OpenItem } from "@/shell/open-item";
import { LONG_TOOLTIP, rowMenuPosition, type RowPlace } from "@/shell/row-place";
import { useOpenItem } from "@/shell/use-open-item";
import { RunKindIcon, WaitingLine } from "./run-bits";
import { openRunSheet } from "./run-sheet-store";
import { costLabel, elapsedLabel, isStill, leadWaitLine, openOf, placeLabel, runningBadge, runningItemKind, runningSummary, summaryLine, type RunningRow, type RunningSummary } from "./running";
import { useRunning } from "./use-running";
import { LeadStopDialog } from "@/features/swarms/stop-confirm";

/*
 * Every agent at work, from anywhere: a small button in the workspace row with the halftone sea and
 * how many work, their number in amber when one waits for the person. With none at work it isn't
 * there. It opens the list: what each run is, what it does now, where it runs, how long and what it
 * cost, "Waiting for you" when it waits, and Stop.
 */

// The list and the button, with nothing of their own to fetch -------------------------------------

export interface RunningPopoverProps {
  rows: readonly RunningRow[];
  now: number;
  onOpen: (row: RunningRow) => void;
  /** A row's address, when it has one (a chat's, a task's): a real link opens in a new tab too. */
  hrefOf?: (row: RunningRow) => string | undefined;
  onStop: (row: RunningRow) => void;
  /** The list hasn't loaded yet. */
  loading?: boolean;
}

export function RunningPopoverView({ rows, now, onOpen, hrefOf, onStop, loading = false }: RunningPopoverProps) {
  const summary = runningSummary(rows);
  return (
    <section aria-label="Agents at work" className="flex max-h-[min(640px,80svh)] flex-col">
      <div className="flex items-baseline justify-between gap-3 px-3.5 pt-3 pb-2">
        <h2 className="text-sm font-semibold text-foreground">Agents at work</h2>
        {summary.running ? <span className="text-xs text-muted-foreground tabular-nums">{summaryLine(summary)}</span> : null}
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto px-1.5 pb-1.5">
        {loading ? (
          <p className="px-2 pb-2 text-xs text-muted-foreground">Loading</p>
        ) : rows.length === 0 ? (
          // The last one ended while the list was open: the sea lies flat and gray.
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
      </div>
    </section>
  );
}

/**
 * One run at work: its mark, what it is, what it does now (or that it waits), where, how long, what
 * it cost, and Stop. The whole row opens the run; with `href` (a chat or a task) it is a real link,
 * so ⌘ or Ctrl or the middle button opens it in a new tab. Files and tasks in its step's name open
 * on their own. What the row has no room for is whole under the pointer.
 */
export function RunningRowView({ row, now, onOpen, onStop, href }: { row: RunningRow; now: number; onOpen: () => void; onStop: () => void; href?: string }) {
  // A lead waiting for the agents it started: its clock is stopped, and its line says how many go.
  const leadWait = leadWaitLine(row);
  const sea = isStill(row) ? "done" : "working";
  const meta = [row.agentName, placeLabel(row.place), leadWait ? null : elapsedLabel(row.startedAt, now), costLabel(row.costUsd)].filter(Boolean).join(" · ");
  // The row's link covers it (`after:`); the step's own links sit above that.
  const opener = "min-w-0 truncate text-left text-sm font-medium text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-lg";
  return (
    <div
      role="listitem"
      data-run={row.id}
      data-waiting={row.waiting ? "" : undefined}
      onPointerEnter={showCutText}
      className="group/run relative flex items-start gap-1 rounded-lg hover:bg-accent focus-within:bg-accent"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5 py-2 pl-2">
        <RunKindIcon kind={row.kind} className="mt-px" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {row.taskKey ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.taskKey}</span> : null}
            {href ? (
              <a {...CUT} href={href} onClick={(event) => openHere(event, onOpen)} className={opener}>
                {row.title}
              </a>
            ) : (
              <button {...CUT} type="button" onClick={onOpen} className={opener}>
                {row.title}
              </button>
            )}
          </span>
          {row.waiting ? (
            // A run that waits for the person keeps its sea; its words turn amber.
            <span className="flex min-w-0 items-center gap-1.5">
              <HalftoneSea state={sea} size="row" />
              <WaitingLine label={row.waiting.label} dot={false} />
            </span>
          ) : leadWait ? (
            // Its agents work while it waits: the sea, and how many of them go.
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-lead-waiting="">
              <HalftoneSea state={sea} size="row" />
              <span {...CUT} className="min-w-0 truncate">
                {leadWait}
              </span>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <HalftoneSea state={sea} size="row" />
              <span {...CUT} className="relative z-10 min-w-0 truncate">
                {row.stepParts ? <NameText parts={row.stepParts} /> : (row.step ?? (row.status === "queued" ? "Queued" : <WorkingWord runId={row.id} />))}
              </span>
            </span>
          )}
          <span {...CUT} className="truncate text-left text-xs text-muted-foreground">
            {meta}
          </span>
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
 * What the button shows: the sea, moving while any run works or waits for the person, and how many
 * work, in amber when one waits for the person. A lead that only waits for its subagents isn't
 * counted, they are. Nothing when no run is at work.
 */
export function RunningMark({ summary }: { summary: RunningSummary }) {
  if (runningItemKind(summary) !== "running") return null;
  const badge = runningBadge(summary);
  return (
    <span className="flex items-center gap-1.5">
      <HalftoneSea state={summary.still ? "done" : "working"} size="row" />
      {!badge ? null : badge.waiting ? (
        <Tag tone="amber" size="row" data-slot="running-count" data-waiting="" className="tabular-nums">
          {badge.text}
        </Tag>
      ) : (
        <span data-slot="running-count" className="text-xs font-medium tabular-nums">
          {badge.text}
        </span>
      )}
    </span>
  );
}

/** "2 agents at work, 1 waits for you": the button's name and its tooltip. */
export function runningLabel(summary: RunningSummary): string {
  const parts = [summary.running === 1 ? "1 agent at work" : `${summary.running || "No"} agents at work`];
  if (summary.waiting) parts.push(summary.waiting === 1 ? "1 waits for you" : `${summary.waiting} wait for you`);
  if (summary.leads) parts.push(summary.leads === 1 ? "1 waits for the subagents it started" : `${summary.leads} wait for the subagents they started`);
  return parts.join(", ");
}

const buttonClass =
  "flex h-7 shrink-0 items-center rounded-md px-1.5 text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground";

/** The button as it's drawn, for the galleries; nothing when no run is at work. */
export function AgentsAtWorkView({ summary }: { summary: RunningSummary }) {
  if (runningItemKind(summary) !== "running") return null;
  return (
    <span role="img" aria-label={runningLabel(summary)} className={buttonClass}>
      <RunningMark summary={summary} />
    </span>
  );
}

// Live --------------------------------------------------------------------------------------------

export function AgentsAtWork({ place = "row" }: { place?: RowPlace }) {
  const [open, setOpen] = useState(false);
  // A lead with agents going asks first (features/swarms), in a confirm outside the popover.
  const [stopLead, setStopLead] = useState<RunningRow | null>(null);
  const store = useRunsStore();
  const running = useRunning({ watch: open });
  const summary = runningSummary(running.rows);
  const working = runningItemKind(summary) === "running";
  const leadStop = (
    <LeadStopDialog
      runId={stopLead?.id ?? null}
      leadAgent={stopLead?.agentName ?? ""}
      going={stopLead?.agents?.going ?? 0}
      onClose={() => setStopLead(null)}
      onConfirm={() => (stopLead ? stopRow(store, stopLead) : undefined)}
    />
  );
  // None at work: no button. An open list stays until it's closed, though its last run may end.
  if (!working && !open) return stopLead ? leadStop : null;
  const label = runningLabel(summary);
  const position = rowMenuPosition(place, "end");
  return (
    <>
      {leadStop}
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger render={<PopoverTrigger aria-label={label} className={buttonClass} />}>
            {working ? <RunningMark summary={summary} /> : <HalftoneSea state="done" size="row" />}
          </TooltipTrigger>
          <TooltipContent side={position.side} className={LONG_TOOLTIP}>
            {label}
          </TooltipContent>
        </Tooltip>
        <PopoverContent {...position} aria-label="Agents at work" className="w-[400px] p-0">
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
  const store = useRunsStore();
  const opener = useOpenItem();
  const now = useNow(1_000, rows.length > 0);
  // A row's chat or task, opening where it opens from the activity the tab shows (shell/open-item.ts).
  const itemOf = (row: RunningRow): OpenItem | null => {
    const target = openOf(row);
    if (target.to === "chat") return { kind: "chat", chat: { id: target.chatId, title: target.title } };
    if (target.to === "task") return { kind: "task", id: target.taskId, title: target.title };
    return null;
  };
  const hrefOf = (row: RunningRow) => {
    const item = itemOf(row);
    return item ? opener.href(item) : undefined;
  };
  return (
    // A file or task named in a step opens in the app: the popover closes behind it.
    <div onClickCapture={(event) => ((event.target as HTMLElement).closest("a[data-item-text]") ? onClose() : undefined)}>
      <ChatItemsProvider>
        <RunningPopoverView
          rows={rows}
          now={now}
          loading={loading}
          hrefOf={hrefOf}
          onOpen={(row) => {
            onClose();
            const item = itemOf(row);
            if (item) {
              opener.open(item);
              return;
            }
            const target = openOf(row);
            if (target.to === "sheet") openRunSheet({ runId: target.runId, title: target.title, ...(target.path ? { path: target.path } : {}) });
          }}
          onStop={(row) => ((row.agents?.going ?? 0) > 0 ? onStopLead(row) : stopRow(store, row))}
        />
      </ChatItemsProvider>
    </div>
  );
}
