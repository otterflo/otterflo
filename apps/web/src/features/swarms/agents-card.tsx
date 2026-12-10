import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { ArrowDown01Icon, ArrowUp01Icon, GitPullRequestIcon, HugeiconsIcon, LockKeyIcon, Note01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import { queryKeys } from "@/lib/api/queries";
import type { Message } from "@/lib/api/types";
import { Markdown } from "@/lib/markdown";
import { clockTime } from "@/features/chats/format";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { taskFileOf } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { canManageWorkspace } from "@/features/settings/permissions";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { chatsListQuery } from "@/features/chats/api";
import type { RunState } from "@/features/chats/run-state";
import { isActiveRunStatus } from "@/features/chats/run-types";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { summaryLinkParts } from "@/features/runs/summary-text";
import { useLeadAgents } from "./api";
import { liveRows } from "./events";
import { endedCount, hiddenReportsText, leadReports, NO_REPORTS, reportHeading, reportToggleLabel, type AgentReport, type LeadReports } from "./reports";
import { runSwarmFields } from "./parse";
import { standingLeadOf } from "./standing-lead";
import { useStopConfirm } from "./stop-confirm";
import { isHiddenHelper, type Helper, type HelperRow, type MoneyAndMinutes, type RunSwarm } from "./types";
import {
  goingCount,
  hiddenRowText,
  isGoing,
  money,
  needsYouCount,
  needsYouText,
  poolLine,
  reservedLine,
  rowText,
  rowWords,
  startedTitle,
  waitingLine,
  type RowTone,
  type RowWords,
} from "./words";

/*
 * The agents card (contracts/agent-swarms.md, "What people see"; W138): under a lead's live line
 * or post in a chat, and in a task lead's activity. "Claude Code started 3 subagents", then one
 * live row per subagent (its logo, its task's ID and title, its state, what it spent so far),
 * Review on a row ready for review, and a footer with the pool; while the lead waits, "Waiting
 * for 2 of 3 subagents" with Stop all. A row opens its task; a row the reader can't see says only
 * its team.
 */

type LogoFor = (agentId: string) => AgentLogoProps["agent"];

const TONES: Record<RowTone, string> = {
  muted: "text-muted-foreground",
  working: "text-tint-foreground",
  waiting: "font-medium text-warning",
  review: "text-muted-foreground",
  failing: "text-destructive",
  failed: "text-destructive",
  done: "text-muted-foreground",
};

/** The 12px mark before a row's words: the sea while it works or waits for its person. */
function StateMark({ row, words }: { row: Helper; words: RowWords }) {
  switch (row.state) {
    case "working":
      return <HalftoneSea state="working" size="glyph" label="Working" />;
    case "needs_person":
      return <HalftoneSea state="working" size="glyph" label="Needs you" />;
    case "pending":
    case "queued":
      return <RunStatusIcon status="queued" />;
    case "failed":
      return <RunStatusIcon status="failed" />;
    case "stopped":
      return <RunStatusIcon status="stopped" />;
    case "finished":
      if (words.label === "PR open") return <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={2} aria-hidden className={cn("size-3 shrink-0", words.tone === "failing" ? "text-destructive" : "text-muted-foreground")} />;
      if (words.review) return <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-tint-foreground" />;
      return <RunStatusIcon status={words.label === "Done" ? "finished" : "stopped"} />;
  }
}

export interface AgentRowProps {
  row: HelperRow;
  logoFor: LogoFor;
  /** Whom its cards wait for: "Needs you" when that is the viewer. */
  person: { name: string; isViewer: boolean } | null;
  onOpenTask?: (row: Helper) => void;
  onReview?: (row: Helper) => void;
  /** After the cost: where it runs, on In flight. */
  trailing?: ReactNode;
  /** Its runs' reports, posted in the chat ("A lead that stays"): folded under the row. */
  reports?: readonly AgentReport[];
}

/** Its runs' reports, oldest first, each with its run and how it ended when that says something. */
export function ReportsFold({ reports }: { reports: readonly AgentReport[] }) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-border bg-sidebar px-3 py-2.5" aria-label="Reports">
      {reports.map((report, index) => (
        <div key={report.id} className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={report.status === "failed" ? "text-destructive" : undefined}>{reportHeading(report, index, reports.length)}</span>
            <span>· {clockTime(report.at)}</span>
          </span>
          <Markdown
            text={report.text}
            components={summaryLinkParts}
            className="max-h-60 gap-1.5 overflow-y-auto text-xs leading-4 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line"
          />
        </div>
      ))}
    </div>
  );
}

/** One agent: logo, task ID, title, its state, and what it spent so far; its reports fold under it. */
export function AgentRow({ row, logoFor, person, onOpenTask, onReview, trailing, reports }: AgentRowProps) {
  const [open, setOpen] = useState(false);
  if (isHiddenHelper(row)) {
    return (
      <li className="flex h-9 items-center gap-2.5 border-b border-border px-3 last:border-b-0" aria-label={hiddenRowText(row.team)}>
        <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-muted">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
        </span>
        <span className="w-16 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{hiddenRowText(row.team)}</span>
      </li>
    );
  }
  const words = rowWords(row, person);
  const spent = row.spent && row.where?.billing?.model !== "plan" && row.spent.costCents > 0 ? money(row.spent.costCents) : null;
  const reported = reports?.length ?? 0;
  return (
    <li className="flex flex-col border-b border-border last:border-b-0" data-agent-state={row.state}>
      <div className="flex h-9 items-center gap-2.5 px-3">
        <AgentLogo agent={logoFor(row.agent.id)} size={18} builtInMark="sparkle" />
        <span className="w-16 shrink-0 truncate text-xs text-muted-foreground tabular-nums">{row.task.id}</span>
        {onOpenTask ? (
          <button
            type="button"
            onClick={() => onOpenTask(row)}
            title={`Open ${row.task.id}`}
            className="min-w-24 flex-1 truncate text-left text-sm text-foreground outline-none hover:underline focus-visible:underline"
          >
            {row.task.title}
          </button>
        ) : (
          <span className="min-w-24 flex-1 truncate text-sm text-foreground">{row.task.title}</span>
        )}
        <span className={cn("flex min-w-0 max-w-[55%] shrink items-center gap-1.5 text-xs", TONES[words.tone])}>
          <span className="flex w-4 shrink-0 justify-center">
            <StateMark row={row} words={words} />
          </span>
          <span className="truncate">{rowText(words)}</span>
        </span>
        {words.review && onReview ? (
          <Button size="sm" variant="outline" onClick={() => onReview(row)}>
            Review
          </Button>
        ) : null}
        {reported ? (
          <Tooltip>
            <TooltipTrigger
              render={<Button size="icon-sm" variant="ghost" aria-expanded={open} aria-label={reportToggleLabel(open, reported)} onClick={() => setOpen((value) => !value)} />}
            >
              <HugeiconsIcon icon={open ? ArrowUp01Icon : ArrowDown01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>{reportToggleLabel(open, reported)}</TooltipContent>
          </Tooltip>
        ) : null}
        <span className="w-11 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{spent ?? ""}</span>
        {trailing}
      </div>
      {open && reports?.length ? <ReportsFold reports={reports} /> : null}
    </li>
  );
}

export interface PoolNumbers {
  spentCents: number;
  maxCostCents: number;
  spentMinutes: number;
  maxMinutes: number;
}

/**
 * The pool's numbers: what the lead and its agents spent of the lead's budget. Its agents' spend
 * is what the lead's `swarm` rolls up, else what its rows say; minutes are its agents' (a lead's
 * clock stops while it waits).
 */
export function poolNumbers(budget: MoneyAndMinutes | null | undefined, leadCents: number | null | undefined, swarm: RunSwarm | null, rows: readonly HelperRow[]): PoolNumbers | null {
  if (!budget || (budget.maxCostCents <= 0 && budget.maxMinutes <= 0)) return null;
  const visible = rows.filter((row): row is Helper => !isHiddenHelper(row));
  const agentsCents = swarm ? swarm.spentCents : visible.reduce((sum, row) => sum + (row.spent?.costCents ?? 0), 0);
  const agentsMinutes = swarm ? swarm.spentMinutes : visible.reduce((sum, row) => sum + (row.spent?.minutes ?? 0), 0);
  return { spentCents: (leadCents ?? 0) + agentsCents, maxCostCents: budget.maxCostCents, spentMinutes: agentsMinutes, maxMinutes: budget.maxMinutes };
}

/** What the agents still going may spend: their slices less what they spent. */
export function stillReserved(rows: readonly HelperRow[]): { cents: number; minutes: number } {
  let cents = 0;
  let minutes = 0;
  for (const row of rows) {
    if (isHiddenHelper(row) || !isGoing(row.state) || !row.slice) continue;
    cents += Math.max(0, row.slice.maxCostCents - (row.spent?.costCents ?? 0));
    minutes += Math.max(0, row.slice.maxMinutes - (row.spent?.minutes ?? 0));
  }
  return { cents, minutes };
}

export interface AgentsCardViewProps {
  /** The lead's agent: "Claude Code". */
  leadAgent: string;
  rows: readonly HelperRow[];
  logoFor: LogoFor;
  person: { name: string; isViewer: boolean } | null;
  /** The lead's turn ended and it waits for its agents. */
  waiting: boolean;
  pool: PoolNumbers | null;
  /** A standing lead's plan file, linked from the card. */
  plan?: { path: string; onOpen: () => void } | null;
  onOpenTask?: (row: Helper) => void;
  onReview?: (row: Helper) => void;
  /** Stops the lead and the agents it started (after the confirm). Shown while the lead waits. */
  onStopAll?: () => void;
  stopping?: boolean;
  className?: string;
  /** Its agents' reports, posted in the chat ("A lead that stays"): each folds under its agent's row. */
  reports?: LeadReports;
}

export function AgentsCardView({ leadAgent, rows, logoFor, person, waiting, pool, plan, onOpenTask, onReview, onStopAll, stopping, className, reports = NO_REPORTS }: AgentsCardViewProps) {
  if (rows.length === 0) return null;
  const going = goingCount(rows);
  const needsYou = needsYouText(needsYouCount(rows));
  const working = rows.some((row) => row.state === "working" || row.state === "needs_person");
  const title = startedTitle(leadAgent, rows.length);
  const reserved = reservedLine(stillReserved(rows), going);
  const footer = [waiting && going > 0 ? waitingLine(going, rows.length) : null, pool ? poolLine(pool) : null, hiddenReportsText(reports.hidden)].filter(Boolean).join(" · ");
  return (
    <section aria-label={title} className={cn("flex flex-col overflow-hidden rounded-lg border border-border bg-background", className)}>
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border pr-2 pl-3">
        <HalftoneSea state={working ? "working" : "done"} size="row" label={working ? "Subagents working" : undefined} />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</span>
        {needsYou ? <span className="shrink-0 text-xs font-medium text-warning">{needsYou}</span> : null}
        {plan ? (
          <Button variant="ghost" size="sm" onClick={plan.onOpen} title={plan.path}>
            <HugeiconsIcon icon={Note01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Plan
          </Button>
        ) : null}
      </header>
      <ul aria-label="Subagents" className="flex flex-col">
        {rows.map((row) => (
          <AgentRow
            key={isHiddenHelper(row) ? row.key : row.helper}
            row={row}
            logoFor={logoFor}
            person={person}
            onOpenTask={onOpenTask}
            onReview={onReview}
            reports={isHiddenHelper(row) ? undefined : reports.byHelper.get(row.helper)}
          />
        ))}
      </ul>
      {footer || (waiting && onStopAll) ? (
        <footer className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-sidebar pr-1.5 pl-3">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums" title={reserved ?? undefined}>
            {footer}
          </span>
          {waiting && going > 0 && onStopAll ? (
            <Button variant="ghost" size="sm" loading={stopping} onClick={() => onStopAll()}>
              Stop all
            </Button>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}

/** Logos go by the agents list's `logo`, not the id. */
function useLogoFor(workspaceId: string): LogoFor {
  const agents = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  return (agentId) => agents.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
}

/** An agent's task, where it opens from the activity the tab shows (shell/open-item.ts): its task page in Files, else Tasks. */
function useOpenTask() {
  const opener = useOpenItem();
  const tree = useTreeState();
  return (row: Helper) => opener.open({ kind: "task", id: row.task.id, title: row.task.title, file: taskFileOf({ path: row.task.path }, tree) ?? undefined });
}

const openReview = (row: Helper) => {
  if (row.run) openRunSheet({ runId: row.run.id, title: `${row.task.id} ${row.task.title}` });
};

/**
 * In a chat: the agents a lead run started, live from its own events and its list. Nothing for a
 * run that started none. A standing lead's card links its plan file (./standing-lead.ts).
 */
export function ChatAgentsCard({
  run,
  workspaceId,
  viewerId,
  openPath,
  className,
  reports,
}: {
  run: RunState;
  workspaceId: string;
  viewerId: string;
  openPath: (path: string) => void;
  className?: string;
  /** The chat's reports of the agents this run started ("A lead that stays"). */
  reports?: readonly Message[];
}) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  // The chat list (read already by Chats) says whether this chat is a lead that stays, and its plan.
  const chats = useQuery({ ...chatsListQuery(workspaceId), enabled: false });
  const chat = run.run?.chatId ? chats.data?.find((entry) => entry.id === run.run!.chatId) : undefined;
  const planPath = chat ? (standingLeadOf(chat)?.plan ?? null) : null;
  const plan = planPath ? { path: planPath, onOpen: () => openPath(planPath) } : null;
  const fields = runSwarmFields(run.run);
  const leads = Boolean(fields.swarm) || (run.swarm?.order.length ?? 0) > 0;
  const agents = useLeadAgents(run.runId, { enabled: leads, live: run.swarm });
  const rows = agents.rows.length ? agents.rows : liveRows(run.swarm);
  const logoFor = useLogoFor(workspaceId);
  const openTask = useOpenTask();
  const person = run.run?.startedBy ?? null;
  const leadAgent = run.run?.agent.name || "The agent";
  const stop = useStopConfirm({ runId: run.runId, leadAgent, rows });
  const folded = useMemo(() => leadReports(reports), [reports]);
  // An agent's run ended while the lead goes: its report is in the chat already (posted before
  // `helper.ended`), so the chat reads its messages again. A lead that ended posts no more.
  const chatId = run.run?.chatId ?? null;
  const ended = endedCount(liveRows(run.swarm));
  const going = !run.ended && (run.status === null || run.status === "waiting_helpers" || isActiveRunStatus(run.status));
  const told = useRef(ended);
  useEffect(() => {
    if (ended > told.current && chatId && going) void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
    told.current = ended;
  }, [ended, chatId, going, queryClient]);
  if (!leads || rows.length === 0) return null;
  const canStop = person?.userId === viewerId || canManageWorkspace(workspace.role);
  return (
    <>
      <AgentsCardView
        leadAgent={leadAgent}
        rows={rows}
        logoFor={logoFor}
        person={person ? { name: person.name, isViewer: person.userId === viewerId } : null}
        waiting={run.status === "waiting_helpers"}
        pool={poolNumbers(run.run?.budget, run.usage?.costCents ?? run.run?.usage.costCents, fields.swarm, rows)}
        plan={plan}
        onOpenTask={openTask}
        onReview={openReview}
        onStopAll={canStop ? stop.request : undefined}
        stopping={stop.stopping}
        className={className}
        reports={folded}
      />
      {stop.dialog}
    </>
  );
}

/** A task lead's run, as the task's activity has it. */
export interface TaskLeadRun {
  id: string;
  status: string;
  agent: { id: string; name: string };
  startedBy: { userId: string; name: string };
  budget: MoneyAndMinutes;
  usage: { costCents: number | null };
}

/**
 * In a task lead's activity (tasks/run-card.tsx): the agents its run started, from its list.
 * `waiting`: the lead's turn ended and it waits for them, as its events say.
 */
export function TaskAgentsCard({ run, me, waiting, className }: { run: TaskLeadRun; me: string; waiting?: boolean; className?: string }): ReactNode {
  const { workspace } = useActiveWorkspace();
  const fields = runSwarmFields(run);
  const agents = useLeadAgents(run.id, { enabled: Boolean(fields.swarm) });
  const logoFor = useLogoFor(workspace.id);
  const openTask = useOpenTask();
  const leadAgent = run.agent.name || "The agent";
  const stop = useStopConfirm({ runId: run.id, leadAgent, rows: agents.rows });
  if (!fields.swarm || agents.rows.length === 0) return null;
  const canStop = run.startedBy.userId === me || canManageWorkspace(workspace.role);
  return (
    <>
      <AgentsCardView
        leadAgent={leadAgent}
        rows={agents.rows}
        logoFor={logoFor}
        person={{ name: run.startedBy.name, isViewer: run.startedBy.userId === me }}
        waiting={waiting ?? run.status === "waiting_helpers"}
        pool={poolNumbers(run.budget, run.usage.costCents, fields.swarm, agents.rows)}
        onOpenTask={openTask}
        onReview={openReview}
        onStopAll={canStop ? stop.request : undefined}
        stopping={stop.stopping}
        className={className}
      />
      {stop.dialog}
    </>
  );
}
