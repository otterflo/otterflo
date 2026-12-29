import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { OpenChevron } from "@otterflo/ui/components/open-row";
import { Tag } from "@otterflo/ui/components/tag";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { HugeiconsIcon, Note01Icon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import type { Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { canManageWorkspace } from "@/features/settings/permissions";
import { chatsListQuery } from "@/features/chats/api";
import type { RunState } from "@/features/chats/run-state";
import { isActiveRunStatus } from "@/features/chats/run-types";
import { canFinish, useMarkDone } from "@/features/tasks/mark-done";
import { taskKeys, tasksQuery } from "@/features/tasks/queries";
import { useCanChangeTask } from "@/features/tasks/task-files";
import type { TaskSummary } from "@/features/tasks/types";
import { StillDots } from "./agent-mark";
import { AgentRow } from "./agent-row";
import { useLeadAgents } from "./api";
import { liveRows } from "./events";
import { runSwarmFields } from "./parse";
import { endedCount, hiddenReportsText, leadReports, NO_REPORTS, type LeadReports } from "./reports";
import { standingLeadOf } from "./standing-lead";
import { useStopConfirm } from "./stop-confirm";
import { isHiddenHelper, type Helper, type HelperRow, type MoneyAndMinutes, type RunSwarm } from "./types";
import { agentsSummary, goingCount, isGoing, needsYouCount, poolLine, reservedLine, startedTitle, waitsText, type RowPerson } from "./words";

/*
 * The subagents an agent started (contracts/agent-swarms.md, "What people see"), where it started them in
 * a chat and in a task lead's activity: one card, "3 subagents, 1 done". It opens to a row for each
 * (./agent-row.tsx), what all of them spent, and Stop all. It opens by itself when one of them waits for
 * the reader, and never closes by itself.
 */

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
  /** The agent that started them: "Claude Code". */
  leadAgent: string;
  rows: readonly HelperRow[];
  /** Whom their cards wait for: the person it works for. */
  person: RowPerson | null;
  open: boolean;
  onToggle: () => void;
  /** How the task of each finished one stands, by its ID, as far as that is known. */
  tasks?: ReadonlyMap<string, TaskStatus>;
  pool: PoolNumbers | null;
  /** A standing lead's plan file. */
  plan?: { path: string; onOpen: () => void } | null;
  /** Their tasks that only wait to be looked at, for who may finish them. */
  finish?: { count: number; busy: boolean; onFinish: () => void } | null;
  /** Stops the lead and the agents it started (after the confirm). Shown while one of them goes. */
  onStopAll?: () => void;
  stopping?: boolean;
  /** What they said when they ended, posted in the chat ("A lead that stays"): each opens in its agent's row. */
  reports?: LeadReports;
  className?: string;
}

const NO_TASKS: ReadonlyMap<string, TaskStatus> = new Map();

/** The dots move while one works or waits for the reader, and lie still while all that go wait for something else. */
function headMark(rows: readonly HelperRow[], waitsForReader: boolean): ReactNode {
  const works = rows.some((row) => row.state === "working");
  if (works || waitsForReader) return <WorkingDots label={works ? "Subagents at work" : ""} />;
  return goingCount(rows) > 0 ? <StillDots /> : <ColorIcon name="agent" />;
}

export function AgentsCardView({ leadAgent, rows, person, open, onToggle, tasks = NO_TASKS, pool, plan, finish, onStopAll, stopping, reports = NO_REPORTS, className }: AgentsCardViewProps) {
  const content = useId();
  if (rows.length === 0) return null;
  const going = goingCount(rows);
  const waits = needsYouCount(rows) > 0;
  const mine = waits && person?.isViewer === true;
  const said = [pool ? poolLine(pool) : null, hiddenReportsText(reports.hidden)].filter(Boolean).join(" · ");
  const stop = going > 0 ? onStopAll : undefined;
  return (
    <section aria-label={startedTitle(leadAgent, rows.length)} data-agents-card="" className={cn("flex min-w-0 flex-col rounded-lg border border-line-raised", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? content : undefined}
        title={startedTitle(leadAgent, rows.length)}
        onClick={onToggle}
        className={cn(
          "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-[9px] px-3 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
          open && "rounded-b-none",
        )}
      >
        <span className="flex w-4 shrink-0 items-center justify-center">{headMark(rows, mine)}</span>
        {/* Whom one waits for: under the count where the chat is narrow, and in its own row once those show. */}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="min-w-0 flex-[1_1_150px] font-medium text-foreground tabular-nums">{agentsSummary(rows)}</span>
          {open || !waits ? null : mine ? <Tag tone="amber">{waitsText(person)}</Tag> : <span className="text-[12px] leading-4 text-muted-foreground">{waitsText(person)}</span>}
        </span>
        <OpenChevron open={open} />
      </button>
      {open ? (
        <div id={content} className="flex min-w-0 flex-col border-t border-line-subtle">
          <ul aria-label="Subagents" className="flex min-w-0 flex-col py-1">
            {rows.map((row) =>
              isHiddenHelper(row) ? (
                <AgentRow key={row.key} row={row} person={person} />
              ) : (
                <AgentRow key={row.helper} row={row} person={person} task={tasks.get(row.task.id)} reports={reports.byHelper.get(row.helper)} />
              ),
            )}
          </ul>
          {said || plan || finish?.count || stop ? (
            <footer className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 border-t border-line-subtle py-2 pr-2 pl-3">
              <span className="min-w-0 flex-[1_1_150px] text-[12px] leading-4 text-muted-foreground tabular-nums" title={reservedLine(stillReserved(rows), going) ?? undefined}>
                {said}
              </span>
              <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                {plan ? (
                  <Button variant="ghost" size="sm" onClick={plan.onOpen} title={plan.path}>
                    <HugeiconsIcon icon={Note01Icon} strokeWidth={1.75} data-icon="inline-start" />
                    Plan
                  </Button>
                ) : null}
                {finish?.count ? (
                  <Button variant="ghost" size="sm" loading={finish.busy} onClick={finish.onFinish}>
                    {finish.count === 1 ? "Mark done" : `Mark ${finish.count} done`}
                  </Button>
                ) : null}
                {stop ? (
                  <Button variant="ghost" size="sm" loading={stopping} onClick={() => stop()}>
                    Stop all
                  </Button>
                ) : null}
              </span>
            </footer>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Closed until the person opens it, or one of its rows waits for them. */
function useOpenCard(waits: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(waits);
  const [asked, setAsked] = useState(waits);
  if (waits !== asked) {
    setAsked(waits);
    if (waits) setOpen(true);
  }
  return [open, () => setOpen((now) => !now)];
}

/** The tasks of the ones that finished, read once their rows show. */
function useTheirTasks(workspaceId: string, rows: readonly HelperRow[], shown: boolean): TaskSummary[] {
  const queryClient = useQueryClient();
  const ids = rows.flatMap((row) => (!isHiddenHelper(row) && row.state === "finished" ? [row.task.id] : [])).join(",");
  const list = useQuery({ ...tasksQuery(workspaceId, {}), enabled: shown && ids !== "", staleTime: 30_000, refetchInterval: false, retry: false });
  // One more ended: its task moved on with it.
  const read = useRef(ids);
  useEffect(() => {
    if (ids !== read.current && shown) void queryClient.invalidateQueries({ queryKey: taskKeys.list(workspaceId, {}) });
    read.current = ids;
  }, [ids, shown, queryClient, workspaceId]);
  return useMemo(() => {
    const theirs = new Set(ids.split(","));
    return (list.data ?? []).filter((task) => task.id && theirs.has(task.id));
  }, [list.data, ids]);
}

const statuses = (tasks: readonly TaskSummary[]): ReadonlyMap<string, TaskStatus> => new Map(tasks.flatMap((task) => (task.id && task.status ? [[task.id, task.status] as const] : [])));

export interface ChatAgentsCardProps {
  run: RunState;
  workspaceId: string;
  viewerId: string;
  openPath: (path: string) => void;
  className?: string;
  /** The chat's reports of the agents this run started ("A lead that stays"). */
  reports?: readonly Message[];
}

/** Whether a run started agents: its own events say so, or the run itself. */
const isLead = (run: RunState) => Boolean(runSwarmFields(run.run).swarm) || (run.swarm?.order.length ?? 0) > 0;

/**
 * In a chat: the agents a lead run started, live from its own events and its list. Nothing for a
 * run that started none. A standing lead's card links its plan file (./standing-lead.ts).
 */
export function ChatAgentsCard(props: ChatAgentsCardProps) {
  return isLead(props.run) ? <ChatLeadCard {...props} /> : null;
}

function ChatLeadCard({ run, workspaceId, viewerId, openPath, className, reports }: ChatAgentsCardProps) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  // The chat list (read already by Chats) says whether this chat is a lead that stays, and its plan.
  const chats = useQuery({ ...chatsListQuery(workspaceId), enabled: false });
  const chat = run.run?.chatId ? chats.data?.find((entry) => entry.id === run.run!.chatId) : undefined;
  const planPath = chat ? (standingLeadOf(chat)?.plan ?? null) : null;
  const plan = planPath ? { path: planPath, onOpen: () => openPath(planPath) } : null;
  const agents = useLeadAgents(run.runId, { enabled: true, live: run.swarm });
  const rows = agents.rows.length ? agents.rows : liveRows(run.swarm);
  const startedBy = run.run?.startedBy ?? null;
  const person = startedBy ? { name: startedBy.name, isViewer: startedBy.userId === viewerId } : null;
  const leadAgent = run.run?.agent.name || "The agent";
  const [open, toggle] = useOpenCard(person?.isViewer === true && needsYouCount(rows) > 0);
  const stop = useStopConfirm({ runId: run.runId, leadAgent, rows, person });
  const folded = useMemo(() => leadReports(reports), [reports]);
  const tasks = useTheirTasks(workspaceId, rows, open);
  const finish = useFinish(workspaceId, tasks);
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
  if (rows.length === 0) return null;
  const canStop = person?.isViewer === true || canManageWorkspace(workspace.role);
  return (
    <>
      <AgentsCardView
        leadAgent={leadAgent}
        rows={rows}
        person={person}
        open={open}
        onToggle={toggle}
        tasks={statuses(tasks)}
        pool={poolNumbers(run.run?.budget, run.usage?.costCents ?? run.run?.usage.costCents, runSwarmFields(run.run).swarm, rows)}
        plan={plan}
        finish={finish}
        onStopAll={canStop ? stop.request : undefined}
        stopping={stop.stopping}
        className={className}
        reports={folded}
      />
      {stop.dialog}
    </>
  );
}

/**
 * "Mark 4 done": a chat has no task of its own that finishes them, so its card does, for the ones that
 * are in review and that the reader may change.
 */
function useFinish(workspaceId: string, tasks: readonly TaskSummary[]): AgentsCardViewProps["finish"] {
  const markDone = useMarkDone(workspaceId);
  const canChange = useCanChangeTask();
  const [busy, setBusy] = useState(false);
  const finished = tasks.filter((task) => task.status === "in_review" && canFinish(task) && canChange(task));
  if (!finished.length) return null;
  return {
    count: finished.length,
    busy,
    onFinish: () => {
      setBusy(true);
      void markDone(finished).finally(() => setBusy(false));
    },
  };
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

interface TaskAgentsCardProps {
  run: TaskLeadRun;
  me: string;
  className?: string;
}

/** In a task lead's activity (tasks/run-card.tsx): the agents its run started, from its list. Mark done on the lead's own task finishes theirs. */
export function TaskAgentsCard(props: TaskAgentsCardProps): ReactNode {
  const { swarm } = runSwarmFields(props.run);
  return swarm ? <TaskLeadCard {...props} swarm={swarm} /> : null;
}

function TaskLeadCard({ run, me, className, swarm }: TaskAgentsCardProps & { swarm: RunSwarm }) {
  const { workspace } = useActiveWorkspace();
  const { rows } = useLeadAgents(run.id, { enabled: true });
  const person = { name: run.startedBy.name, isViewer: run.startedBy.userId === me };
  const leadAgent = run.agent.name || "The agent";
  const [open, toggle] = useOpenCard(person.isViewer && needsYouCount(rows) > 0);
  const stop = useStopConfirm({ runId: run.id, leadAgent, rows, person });
  const tasks = useTheirTasks(workspace.id, rows, open);
  if (rows.length === 0) return null;
  const canStop = person.isViewer || canManageWorkspace(workspace.role);
  return (
    <>
      <AgentsCardView
        leadAgent={leadAgent}
        rows={rows}
        person={person}
        open={open}
        onToggle={toggle}
        tasks={statuses(tasks)}
        pool={poolNumbers(run.budget, run.usage.costCents, swarm, rows)}
        onStopAll={canStop ? stop.request : undefined}
        stopping={stop.stopping}
        className={className}
      />
      {stop.dialog}
    </>
  );
}
