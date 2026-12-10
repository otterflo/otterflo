import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRun } from "@/features/chats/use-runs";
import type { RunState } from "@/features/chats/run-state";
import { agentSettingsQuery } from "@/features/settings/api";
import { useLeadAgents } from "./api";
import { liveRows } from "./events";
import { parseHelpersSettings, runSwarmFields } from "./parse";
import { isHiddenHelper, type HelperRow, type HelperState } from "./types";
import { goingCount, hiddenRowText, rowWords, waitingLine } from "./words";

/*
 * The tree in the session panel ("What people see"): the lead with the subagents it started below
 * it, each with its state dot; picking one shows its own session in the same panel. A workspace
 * that lets subagents start subagents (depth 2) indents theirs once more. An agent's own
 * subagents on the person's own place stay inside its run's session, never here.
 */

const DOT: Record<HelperState, string> = {
  pending: "border border-border-focus bg-transparent",
  queued: "border border-border-focus bg-transparent",
  working: "bg-tint-foreground",
  needs_person: "bg-warning",
  finished: "bg-success",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground",
};

/** A row's state as a dot: the sea while it works or waits for its person; blue while it waits for review. */
export function StateDot({ state, review = false }: { state: HelperState | null; review?: boolean }) {
  if (state === "working" || state === "needs_person") {
    return (
      <span className="flex w-4 shrink-0 justify-center">
        <HalftoneSea state="working" size="glyph" label={state === "working" ? "Working" : "Needs you"} />
      </span>
    );
  }
  return (
    <span className="flex w-4 shrink-0 justify-center">
      <span aria-hidden className={cn("size-1.5 rounded-full", review ? "bg-tint-foreground" : state ? DOT[state] : "bg-muted-foreground")} />
    </span>
  );
}

export interface TreeRowProps {
  depth: number;
  selected: boolean;
  label: ReactNode;
  detail: string | null;
  tone?: string;
  mark: ReactNode;
  onPick?: () => void;
}

/** One row of the tree. Selection is color and the tint, never weight. */
export function TreeRow({ depth, selected, label, detail, tone, mark, onPick }: TreeRowProps) {
  const body = (
    <>
      {mark}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {detail ? <span className={cn("shrink-0 text-xs", tone ?? "text-muted-foreground")}>{detail}</span> : null}
    </>
  );
  const indent = { paddingLeft: `${6 + depth * 16}px` };
  if (!onPick) {
    return (
      <li className="flex h-7 items-center gap-1.5 rounded-md pr-2 text-sm text-muted-foreground" style={indent}>
        {body}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onPick}
        style={indent}
        className={cn(
          "flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-sm outline-none",
          selected ? "bg-tint text-tint-foreground" : "text-foreground hover:bg-accent focus-visible:bg-accent",
        )}
      >
        {body}
      </button>
    </li>
  );
}

function rowLabel(row: HelperRow) {
  if (isHiddenHelper(row)) return hiddenRowText(row.team);
  return (
    <>
      <span className="text-muted-foreground tabular-nums">{row.task.id}</span> {row.task.title}
    </>
  );
}

export interface AgentsTreeViewProps {
  lead: { runId: string; agentName: string; detail: string | null };
  rows: readonly HelperRow[];
  /** Agents of an agent (depth 2), under the run that started them. */
  nested?: (runId: string, depth: number) => ReactNode;
  shownRunId: string;
  onPick: (runId: string) => void;
}

/** One agent's row, and the agents it started under it. */
export function TreeItem({ row, depth, shownRunId, onPick, nested }: { row: HelperRow; depth: number; shownRunId: string; onPick: (runId: string) => void; nested?: AgentsTreeViewProps["nested"] }) {
  const words = isHiddenHelper(row) ? null : rowWords(row);
  const runId = isHiddenHelper(row) ? null : (row.run?.id ?? null);
  return (
    <>
      <TreeRow
        depth={depth}
        selected={runId !== null && runId === shownRunId}
        label={rowLabel(row)}
        detail={words?.label ?? null}
        tone={words?.tone === "waiting" ? "font-medium text-warning" : words?.tone === "failed" || words?.tone === "failing" ? "text-destructive" : undefined}
        mark={isHiddenHelper(row) ? <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="mx-0.5 size-3 shrink-0 text-muted-foreground" /> : <StateDot state={row.state} review={words?.review} />}
        onPick={runId ? () => onPick(runId) : undefined}
      />
      {runId && nested ? nested(runId, depth + 1) : null}
    </>
  );
}

export function AgentsTreeView({ lead, rows, nested, shownRunId, onPick }: AgentsTreeViewProps) {
  if (rows.length === 0) return null;
  return (
    <ul aria-label="The subagents it started" className="flex flex-col gap-px">
      <TreeRow
        depth={0}
        selected={shownRunId === lead.runId}
        label={lead.agentName}
        detail={lead.detail}
        mark={<StateDot state={null} />}
        onPick={() => onPick(lead.runId)}
      />
      {rows.map((row) => (
        <TreeItem key={isHiddenHelper(row) ? row.key : row.helper} row={row} depth={1} shownRunId={shownRunId} onPick={onPick} nested={nested} />
      ))}
    </ul>
  );
}

/** The lead's own line in the tree: "Waiting for 2 of 3 subagents", or how it is. */
export function leadDetail(state: Pick<RunState, "status" | "ended">, rows: readonly HelperRow[]): string | null {
  if (state.status === "waiting_helpers") return waitingLine(goingCount(rows), rows.length);
  if (state.status === "running" || state.status === "waiting_approval") return "Working";
  if (state.status === "queued") return "Starting";
  if (state.status === "failed") return "Failed";
  if (state.status === "stopped") return "Stopped";
  if (state.status === "finished") return "Done";
  return null;
}

/** The agents an agent started (depth 2): its own list, read only where the workspace allows it. */
function NestedAgents({ runId, depth, shownRunId, onPick }: { runId: string; depth: number; shownRunId: string; onPick: (runId: string) => void }) {
  const agents = useLeadAgents(runId, { enabled: true });
  return agents.rows.map((row) => <TreeItem key={isHiddenHelper(row) ? row.key : row.helper} row={row} depth={depth} shownRunId={shownRunId} onPick={onPick} />);
}

/**
 * The tree in a lead's session panel (chats/session/session-panel.tsx): nothing for a run that
 * started no agents. `shownRunId`: whose session the panel shows.
 */
export function AgentsTree({ leadRunId, shownRunId, onPick }: { leadRunId: string; shownRunId: string; onPick: (runId: string) => void }) {
  const { workspace } = useActiveWorkspace();
  const lead = useRun(leadRunId);
  const leads = Boolean(runSwarmFields(lead.run).swarm) || (lead.swarm?.order.length ?? 0) > 0;
  const agents = useLeadAgents(leadRunId, { enabled: leads, live: lead.swarm });
  const settings = useQuery({ ...agentSettingsQuery(workspace.id), enabled: leads, staleTime: 60_000, retry: false });
  const deep = parseHelpersSettings((settings.data as { helpers?: unknown } | undefined)?.helpers).maxDepth >= 2;
  const rows = agents.rows.length ? agents.rows : liveRows(lead.swarm);
  if (!leads || rows.length === 0) return null;
  return (
    <AgentsTreeView
      lead={{ runId: leadRunId, agentName: agentDisplayName(lead.run?.agent), detail: leadDetail(lead, rows) }}
      rows={rows}
      nested={deep ? (runId, depth) => <NestedAgents runId={runId} depth={depth} shownRunId={shownRunId} onPick={onPick} /> : undefined}
      shownRunId={shownRunId}
      onPick={onPick}
    />
  );
}
