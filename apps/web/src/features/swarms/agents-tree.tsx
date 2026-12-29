import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRun } from "@/features/chats/use-runs";
import type { RunState } from "@/features/chats/run-state";
import { agentSettingsQuery } from "@/features/settings/api";
import { AgentMark, StillDots } from "./agent-mark";
import { useLeadAgents } from "./api";
import { liveRows } from "./events";
import { parseHelpersSettings, runSwarmFields } from "./parse";
import { isHiddenHelper, type HelperRow } from "./types";
import { goingCount, hiddenRowText, isGoing, rowWords, waitingLine, waitsText, type RowPerson } from "./words";

/*
 * The tree in the session panel ("What people see"): the lead with the subagents it started below
 * it, each with its mark (./agent-mark.tsx); picking one shows its own session in the same panel. A
 * workspace that lets subagents start subagents (depth 2) indents theirs once more. An agent's own
 * subagents on the person's own place stay inside its run's session, never here.
 */

/** The words of one that waits for the reader. */
const WAITS = "text-warning";

export interface TreeRowProps {
  depth: number;
  selected: boolean;
  label: ReactNode;
  detail: string | null;
  /** How the detail looks when it isn't quiet. */
  tone?: string;
  mark: ReactNode;
  onPick?: () => void;
}

/** One row of the tree. Selection is gray, never weight. */
export function TreeRow({ depth, selected, label, detail, tone, mark, onPick }: TreeRowProps) {
  const body = (
    <>
      {mark}
      <span {...CUT} className="min-w-0 flex-1 truncate text-left">
        {label}
      </span>
      {detail ? <span className={cn("shrink-0 text-[12px] leading-4", tone ?? "text-muted-foreground")}>{detail}</span> : null}
    </>
  );
  const indent = { paddingLeft: `${6 + depth * 16}px` };
  if (!onPick) {
    return (
      <li onPointerEnter={showCutText} className="flex min-h-7 min-w-0 items-center gap-1.5 rounded-md pr-2 text-sm text-muted-foreground" style={indent}>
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
        onPointerEnter={showCutText}
        style={indent}
        className={cn(
          "flex min-h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-sm text-foreground outline-none pointer-coarse:min-h-11",
          selected ? "bg-selected" : "hover:bg-accent focus-visible:bg-accent",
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
  lead: { runId: string; agentName: string; detail: string | null; tone?: string; mark: ReactNode };
  rows: readonly HelperRow[];
  /** Whom their cards wait for: the person the lead works for. */
  person: RowPerson | null;
  /** Agents of an agent (depth 2), under the run that started them. */
  nested?: (runId: string, depth: number) => ReactNode;
  shownRunId: string;
  onPick: (runId: string) => void;
}

/** One agent's row, and the agents it started under it. */
export function TreeItem({
  row,
  person,
  depth,
  shownRunId,
  onPick,
  nested,
}: Pick<AgentsTreeViewProps, "person" | "shownRunId" | "onPick" | "nested"> & { row: HelperRow; depth: number }) {
  // This is about its agent: what becomes of its task stands in the card.
  const words = isHiddenHelper(row) ? null : rowWords(row, person, "done");
  const runId = isHiddenHelper(row) ? null : (row.run?.id ?? null);
  return (
    <>
      <TreeRow
        depth={depth}
        selected={runId !== null && runId === shownRunId}
        label={rowLabel(row)}
        // Its dots say that it works.
        detail={row.state === "working" ? null : (words?.label ?? null)}
        tone={words?.tone === "waiting" ? WAITS : words?.tone === "bad" ? "text-destructive" : undefined}
        mark={<AgentMark row={row} person={person} task="done" />}
        onPick={runId ? () => onPick(runId) : undefined}
      />
      {runId && nested ? nested(runId, depth + 1) : null}
    </>
  );
}

export function AgentsTreeView({ lead, rows, person, nested, shownRunId, onPick }: AgentsTreeViewProps) {
  if (rows.length === 0) return null;
  return (
    <ul aria-label="The subagents it started" className="flex min-w-0 flex-col gap-px">
      <TreeRow
        depth={0}
        selected={shownRunId === lead.runId}
        label={lead.agentName}
        detail={lead.detail}
        tone={lead.tone}
        mark={<span className="flex w-4 shrink-0 items-center justify-center">{lead.mark}</span>}
        onPick={() => onPick(lead.runId)}
      />
      {rows.map((row) => (
        <TreeItem key={isHiddenHelper(row) ? row.key : row.helper} row={row} person={person} depth={1} shownRunId={shownRunId} onPick={onPick} nested={nested} />
      ))}
    </ul>
  );
}

/** The lead's own line in the tree: "Waiting for 2 of 3 subagents", or how it is. Its dots say that it works. */
export function leadDetail(state: Pick<RunState, "status">, rows: readonly HelperRow[], person: RowPerson | null): string | null {
  switch (state.status) {
    case "waiting_approval":
      return waitsText(person);
    case "waiting_helpers":
      return waitingLine(goingCount(rows), rows.length);
    case "queued":
      return "Starting";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    case "finished":
      return "Done";
    default:
      return null;
  }
}

/** Its dots move while it or a subagent works, and while its own question waits for the reader. */
function leadMark({ status }: Pick<RunState, "status">, rows: readonly HelperRow[], person: RowPerson | null): ReactNode {
  if (status === "finished" || status === "failed" || status === "stopped") {
    return (
      <span aria-hidden className="flex">
        <RunStatusIcon status={status} className="size-3.5" />
      </span>
    );
  }
  const moves = status === "running" || (status === "waiting_helpers" && rows.some((row) => isGoing(row.state))) || (status === "waiting_approval" && person?.isViewer);
  return moves ? <WorkingDots label={status === "running" ? "Working" : ""} /> : <StillDots />;
}

/** The agents an agent started (depth 2): its own list, read only where the workspace allows it. */
function NestedAgents({ runId, ...row }: Pick<AgentsTreeViewProps, "person" | "shownRunId" | "onPick"> & { runId: string; depth: number }) {
  const agents = useLeadAgents(runId, { enabled: true });
  return agents.rows.map((each) => <TreeItem key={isHiddenHelper(each) ? each.key : each.helper} row={each} {...row} />);
}

/**
 * The tree in a lead's session panel (chats/session/session-panel.tsx): nothing for a run that
 * started no agents. `shownRunId`: whose session the panel shows.
 */
export function AgentsTree({ leadRunId, shownRunId, onPick }: { leadRunId: string; shownRunId: string; onPick: (runId: string) => void }) {
  const { me, workspace } = useActiveWorkspace();
  const lead = useRun(leadRunId);
  const leads = Boolean(runSwarmFields(lead.run).swarm) || (lead.swarm?.order.length ?? 0) > 0;
  const agents = useLeadAgents(leadRunId, { enabled: leads, live: lead.swarm });
  const settings = useQuery({ ...agentSettingsQuery(workspace.id), enabled: leads, staleTime: 60_000, retry: false });
  const deep = parseHelpersSettings((settings.data as { helpers?: unknown } | undefined)?.helpers).maxDepth >= 2;
  const rows = agents.rows.length ? agents.rows : liveRows(lead.swarm);
  if (!leads || rows.length === 0) return null;
  const by = lead.run?.startedBy;
  const person = by ? { name: by.name, isViewer: by.userId === me.user.id } : null;
  return (
    <AgentsTreeView
      lead={{
        runId: leadRunId,
        agentName: agentDisplayName(lead.run?.agent),
        detail: leadDetail(lead, rows, person),
        tone: lead.status === "waiting_approval" && person?.isViewer ? WAITS : undefined,
        mark: leadMark(lead, rows, person),
      }}
      rows={rows}
      person={person}
      nested={deep ? (runId, depth) => <NestedAgents runId={runId} depth={depth} person={person} shownRunId={shownRunId} onPick={onPick} /> : undefined}
      shownRunId={shownRunId}
      onPick={onPick}
    />
  );
}
