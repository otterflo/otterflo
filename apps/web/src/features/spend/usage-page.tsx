import { useQueries, useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Alert02Icon,
  BubbleChatIcon,
  Calendar03Icon,
  HugeiconsIcon,
  LockIcon,
  TaskDaily01Icon,
  Clock01Icon,
} from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { chatsListQuery } from "@/features/chats/api";
import { settingsTeamsQuery, workspaceAgentsQuery, type SettingsTeam } from "@/features/settings/api";
import { canManageWorkspace } from "@/features/settings/permissions";
import { ProviderLogo } from "@/features/settings/provider-logo";
import { EmptyBox, LoadError, PersonAvatar, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { taskQuery } from "@/features/tasks/queries";
import { modelLabel } from "@/features/tasks/format";
import { budgetsQuery, modelPricesQuery, usageQuery, type Budget, type Usage, type UsageRun } from "./api";
import { currentMonth, formatCents, monthLabel, resetsOn } from "./money";
import { BudgetBar, BudgetGauge, levelText } from "./spend-bits";
import {
  budgetLevel,
  compactTokens,
  daysLeft,
  dictationDetail,
  forPerson,
  fraction,
  monthLimit,
  paceFor,
  percentOf,
  shiftMonth,
  teamRows,
  topWithOthers,
  unpricedModels,
  type TeamRow,
} from "./usage";
import { treeCostLine } from "@/features/swarms/words";

/*
 * Usage (W42): what a month's runs cost, against the workspace's budget, by team (against each
 * team's budget), person, agent and model, and the runs that cost most. Owners and admins see the
 * workspace; members their own runs (the API's `scope: "own"`).
 */
export function UsagePage() {
  const { workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as { month?: string };
  const thisMonth = currentMonth();
  const month = search.month && search.month <= thisMonth ? search.month : thisMonth;
  const manager = canManageWorkspace(workspace.role);

  const usage = useQuery(usageQuery(workspace.id, month));
  const budgets = useQuery(budgetsQuery(workspace.id, month));
  const prices = useQuery({ ...modelPricesQuery(workspace.id), retry: false });
  const teams = useQuery(settingsTeamsQuery(workspace.id));

  return (
    <SettingsPage title="Usage" action={<MonthSwitcher month={month} latest={thisMonth} />}>
      {usage.isPending ? (
        <SkeletonRows rows={6} />
      ) : usage.isError ? (
        <LoadError error={usage.error} onRetry={() => void usage.refetch()} />
      ) : (
        <UsageBody
          usage={usage.data}
          month={month}
          budgets={budgets.data?.budgets ?? []}
          pricedModels={prices.data ?? null}
          teams={teams.data ?? []}
          manager={manager}
        />
      )}
    </SettingsPage>
  );
}

/** ‹ November 2026 ›: the month before, and after up to this one. */
function MonthSwitcher({ month, latest }: { month: string; latest: string }) {
  const later = shiftMonth(month, 1);
  const step = "flex h-6.5 w-7 shrink-0 items-center justify-center text-foreground outline-none transition-colors hover:bg-accent focus-visible:bg-accent";
  return (
    <nav aria-label="Month" className="flex h-7 items-center overflow-hidden rounded-md border border-border bg-background">
      <Link {...at.settings("usage")} search={{ month: shiftMonth(month, -1) }} aria-label="Month before" className={cn(step, "border-r border-border")}>
        <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </Link>
      <span className="flex items-center gap-1.5 px-2.5 text-sm font-medium tabular-nums">
        <HugeiconsIcon icon={Calendar03Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
        {monthLabel(month, { year: true })}
      </span>
      {later > latest ? (
        <span aria-hidden className={cn(step, "border-l border-border text-border-focus hover:bg-transparent")}>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5" />
        </span>
      ) : (
        <Link
          {...at.settings("usage")}
          search={later === latest ? {} : { month: later }}
          aria-label="Month after"
          className={cn(step, "border-l border-border")}
        >
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        </Link>
      )}
    </nav>
  );
}

function UsageBody({
  usage,
  month,
  budgets,
  pricedModels,
  teams,
  manager,
}: {
  usage: Usage;
  month: string;
  budgets: readonly Budget[];
  /** Null until known: "Set a price" waits for the prices. */
  pricedModels: Parameters<typeof unpricedModels>[1] | null;
  teams: readonly SettingsTeam[];
  manager: boolean;
}) {
  const own = usage.scope === "own";
  const workspaceBudget = budgets.find((budget) => budget.scope === "workspace") ?? null;
  const rows = teamRows(usage.byTeam, budgets);
  const nothing = usage.totals.runs === 0;
  return (
    <>
      <TotalCard usage={usage} month={month} budget={workspaceBudget} manager={manager} />
      {usage.included ? <IncludedCard included={usage.included} month={month} /> : null}
      {nothing ? (
        <EmptyBox icon={Clock01Icon}>{own ? `You ran no agents in ${monthLabel(month)}.` : `No runs in ${monthLabel(month)}.`}</EmptyBox>
      ) : (
        <>
          {rows.length ? <TeamsSection rows={rows} teams={teams} own={own} manager={manager} /> : null}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Breakdown title="By person" aside="who asked">
              <BreakdownRows
                groups={usage.byPerson.map((group) => ({
                  key: group.person.userId,
                  costCents: group.costCents,
                  mark: <PersonAvatar name={group.person.name} size={20} />,
                  label: group.person.name,
                }))}
                othersMark
              />
            </Breakdown>
            <Breakdown title="By agent">
              <AgentRows usage={usage} />
            </Breakdown>
            <Breakdown title="By model">
              <ModelRows usage={usage} pricedModels={pricedModels} manager={manager} />
            </Breakdown>
          </div>
          <TopRuns runs={usage.topRuns} month={month} teams={teams} own={own} />
        </>
      )}
    </>
  );
}

/** The month's total, against the workspace's budget when it has one. */
function TotalCard({ usage, month, budget, manager }: { usage: Usage; month: string; budget: Budget | null; manager: boolean }) {
  const { totals } = usage;
  const own = usage.scope === "own";
  const pace = own ? null : paceFor(totals.costCents, month);
  const limit = budget ? monthLimit(budget) : null;
  // The bar is the workspace budget's own spend: every run it charged, a member's view included.
  const spent = budget ? budget.spentCents : totals.costCents;
  const level = budget && limit ? budgetLevel(budget.spentCents, limit, budget.heldCents) : "ok";
  const left = daysLeft(month);
  // Search answers, images and dictation count in the total, never in runs (contracts/spend.md, "Search answers", "Images", "Dictation").
  const average = totals.runs
    ? Math.max(0, totals.costCents - usage.answers.costCents - (usage.images?.costCents ?? 0) - (usage.dictation?.costCents ?? 0)) / totals.runs
    : 0;
  return (
    <section aria-label="Total" className="flex flex-col rounded-xl border border-border">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3 px-4 pt-4 pb-3.5">
        <div className="flex min-w-0 grow flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{own ? `You spent in ${monthLabel(month)}` : `Spent in ${monthLabel(month)}`}</span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-2">
            <span className="text-[28px] leading-8.5 font-semibold tracking-[-0.02em] tabular-nums">{formatCents(totals.costCents)}</span>
            {budget && limit && !own ? (
              <span className="text-sm text-muted-foreground">of {formatCents(limit, { whole: true })} workspace budget</span>
            ) : null}
          </span>
        </div>
        <Stat label="Runs" value={totals.runs.toLocaleString("en-US")} />
        <Stat label="Average run" value={formatCents(average)} />
        {usage.answers.count > 0 ? <Stat label="Search answers" value={formatCents(usage.answers.costCents)} /> : null}
        {usage.images && usage.images.count > 0 ? <Stat label="Images" value={formatCents(usage.images.costCents)} /> : null}
        {usage.dictation && usage.dictation.count > 0 ? (
          <Stat label="Dictation" value={formatCents(usage.dictation.costCents)} detail={dictationDetail(usage.dictation)} />
        ) : null}
        {pace !== null ? <Stat label="On pace for" value={formatCents(Math.round(pace / 100) * 100, { whole: true })} /> : null}
      </div>
      {budget && limit ? (
        <div className="flex flex-col gap-2 px-4 pb-4">
          <BudgetBar thick fraction={fraction(spent, limit)} level={level} marker={0.8} label={`${budget.name}'s budget`} />
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            <span className={cn("font-medium", level === "spent" ? "text-destructive" : "text-foreground")}>
              {level === "spent" ? "Spent" : `${percentOf(spent, limit)}% used`}
            </span>
            <span className="text-muted-foreground">
              {left !== null ? `· ${left === 1 ? "1 day" : `${left} days`} left · resets ${resetsOn(month)}` : `· reset ${resetsOn(month)}`}
              {budget.raisedCents > 0 ? ` · raised ${formatCents(budget.raisedCents, { whole: true })} for ${monthLabel(month)}` : ""}
            </span>
            <span className="grow" />
            <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-warning" />
            <span className="text-muted-foreground">Owners and admins told at 80%</span>
            <span className="w-3 shrink-0" />
            <HugeiconsIcon icon={LockIcon} strokeWidth={2} aria-hidden className="size-3.25 text-muted-foreground" />
            <span className="text-muted-foreground">Hard cap at {formatCents(limit, { whole: true })}</span>
          </div>
        </div>
      ) : !own ? (
        <p className="flex items-center gap-1.5 px-4 pb-4 text-xs text-muted-foreground">
          The workspace has no monthly budget: each run stops at its own spending limit.
          {manager ? (
            <Link {...at.settings("budgets")} className="font-medium text-link outline-none hover:underline focus-visible:underline">
              Set one
            </Link>
          ) : null}
        </p>
      ) : null}
      <TotalNotes usage={usage} />
    </section>
  );
}

/**
 * Included AI this month (contracts/spend.md, "Included AI"): the allowance the deployment gives
 * the workspace for its included models, used and left. Spent, runs on them stop until next month
 * or until the workspace adds a model provider of its own.
 */
function IncludedCard({ included, month }: { included: NonNullable<Usage["included"]>; month: string }) {
  const used = included.spentCents + included.heldCents;
  const leftCents = Math.max(0, included.allowanceCents - used);
  const level = budgetLevel(included.spentCents, included.allowanceCents, included.heldCents);
  return (
    <section aria-label="Included AI" className="flex flex-col gap-2 rounded-xl border border-border px-4 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-semibold">Included AI</span>
        <span className="text-xs text-muted-foreground">{monthLabel(month)}</span>
        <span className="grow" />
        <span className="text-sm tabular-nums">
          <span className="font-semibold">{formatCents(used)}</span>
          <span className="text-muted-foreground"> of {formatCents(included.allowanceCents, { whole: true })} used</span>
        </span>
      </div>
      <BudgetBar fraction={fraction(used, included.allowanceCents)} level={level} label="Included AI allowance" />
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
        <span className={cn("font-medium", level === "spent" ? "text-destructive" : "text-foreground")}>
          {level === "spent" ? "Used up" : `${formatCents(leftCents)} left`}
        </span>
        <span className="text-muted-foreground">· resets {resetsOn(month)} · runs on included models only</span>
        {level === "spent" ? (
          <>
            <span className="grow" />
            <Link {...at.settings("models")} className="font-medium text-link outline-none hover:underline focus-visible:underline">
              Add your own key
            </Link>
          </>
        ) : null}
      </div>
    </section>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex w-24 shrink-0 flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-md font-semibold tabular-nums">{value}</span>
      {detail ? <span className="text-xs text-muted-foreground tabular-nums">{detail}</span> : null}
    </div>
  );
}


/** The gray band under the total: money runs hold now, and runs whose model had no price. */
function TotalNotes({ usage }: { usage: Usage }) {
  const { heldCents, unpricedRuns } = usage.totals;
  if (heldCents <= 0 && unpricedRuns <= 0) return null;
  return (
    <div className="flex flex-col gap-1 rounded-b-xl border-t border-border bg-sidebar px-4 py-2.5">
      {heldCents > 0 ? (
        <Note icon={<span aria-hidden className="size-1.5 rounded-full bg-agent" />}>
          <span className="font-semibold">{formatCents(heldCents)}</span>{" "}
          <span className="text-muted-foreground">is held by runs going now. What they don't spend goes back when they end.</span>
        </Note>
      ) : null}
      {unpricedRuns > 0 ? (
        <Note icon={<HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3 text-warning" />}>
          <span className="font-semibold">{unpricedRuns === 1 ? "1 run" : `${unpricedRuns.toLocaleString("en-US")} runs`}</span>{" "}
          <span className="text-muted-foreground">used a model without a price. They count tokens here, not money.</span>
        </Note>
      ) : null}
    </div>
  );
}

function Note({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-xs">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-background">{icon}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

function TeamsSection({ rows, teams, own, manager }: { rows: TeamRow[]; teams: readonly SettingsTeam[]; own: boolean; manager: boolean }) {
  const byId = new Map(teams.map((team) => [team.id, team]));
  return (
    <section aria-label="By team folder" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 px-1">
        <h2 className="text-sm font-semibold">By team folder</h2>
        <span className="truncate text-xs text-muted-foreground">{own ? "your runs, and each team's budget" : "against each team's budget"}</span>
        <span className="grow" />
        {manager ? (
          <Link {...at.settings("budgets")} className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
            Edit budgets
          </Link>
        ) : null}
      </div>
      <div className="flex flex-col rounded-xl border border-border">
        {rows.map((row) => {
          const team = row.team ? byId.get(row.team.id) : undefined;
          return (
            <div key={row.key} className="flex h-11 shrink-0 items-center gap-4 border-b border-border px-3.5 last:border-b-0">
              <span className="flex w-45 min-w-0 shrink-0 items-center gap-2.5">
                {row.team ? (
                  <TeamFolderSquare team={team} size={20} />
                ) : (
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-muted">
                    <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={2} aria-hidden className="size-3" />
                  </span>
                )}
                <span className="truncate text-sm font-medium">{row.team?.name ?? "Chats"}</span>
              </span>
              {row.limitCents ? (
                <BudgetBar
                  className="w-90 max-md:hidden"
                  fraction={fraction(row.spentCents, row.limitCents)}
                  level={row.level}
                  marker={0.8}
                  label={`${row.team?.name ?? ""} budget`}
                />
              ) : (
                <span className="w-90 text-xs text-muted-foreground max-md:hidden">{row.team ? "No budget" : "Chats belong to no team folder"}</span>
              )}
              <span className="grow" />
              <span className="w-37.5 shrink-0 text-right text-sm tabular-nums">
                {formatCents(row.spentCents)}
                {row.limitCents ? <span className="text-muted-foreground"> of {formatCents(row.limitCents, { whole: true })}</span> : null}
              </span>
              <span className="flex w-27.5 shrink-0 items-center justify-end gap-1.5">
                {row.limitCents && row.percent !== null ? (
                  <>
                    <BudgetGauge percent={row.percent} level={row.level} />
                    <span className={cn("text-xs tabular-nums", levelText(row.level), row.level !== "ok" && "font-medium")}>
                      {row.level === "spent" ? "Spent" : `${row.percent}%`}
                    </span>
                  </>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Breakdown({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <SettingsSection title={title} aside={aside} className="min-w-0">
      <div className="flex flex-col rounded-xl border border-border py-1">{children}</div>
    </SettingsSection>
  );
}

interface BreakdownGroup {
  key: string;
  costCents: number;
  mark: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
}

/** Rows with a bar each, against the largest; past the fourth, one "N others" row. */
function BreakdownRows({ groups, othersMark = false }: { groups: BreakdownGroup[]; othersMark?: boolean }) {
  const { shown, others } = topWithOthers(groups);
  const max = Math.max(1, ...groups.map((group) => group.costCents));
  if (!groups.length) return <p className="flex h-8.5 items-center px-3 text-xs text-muted-foreground">Nothing yet</p>;
  return (
    <>
      {shown.map((group) => (
        <BreakdownRow key={group.key} mark={group.mark} label={group.label} width={fraction(group.costCents, max)} costCents={group.costCents} trailing={group.trailing} />
      ))}
      {others ? (
        <BreakdownRow
          mark={
            othersMark ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus bg-background text-[8px] leading-2.5 font-semibold text-muted-foreground">
                +{others.count}
              </span>
            ) : (
              <span className="size-5 shrink-0" />
            )
          }
          label={<span className="text-muted-foreground">{others.count === 1 ? "1 other" : `${others.count} others`}</span>}
          width={fraction(others.costCents, max)}
          costCents={others.costCents}
          muted
        />
      ) : null}
    </>
  );
}

function BreakdownRow({
  mark,
  label,
  width,
  costCents,
  trailing,
  muted = false,
}: {
  mark: ReactNode;
  label: ReactNode;
  width: number;
  costCents: number;
  trailing?: ReactNode;
  muted?: boolean;
}) {
  return (
    <div className="flex h-8.5 shrink-0 items-center gap-2 px-3">
      {mark}
      <span className="min-w-0 grow truncate text-sm">{label}</span>
      {trailing ?? (
        <>
          <span className="flex w-14 shrink-0">
            <span className={cn("h-1 rounded-[2px]", muted ? "bg-border-focus" : "bg-primary")} style={{ width: `${Math.max(width > 0 ? 4 : 0, Math.round(width * 56))}px` }} />
          </span>
          <span className="w-18 shrink-0 text-right text-sm tabular-nums">{formatCents(costCents)}</span>
        </>
      )}
    </div>
  );
}

function AgentRows({ usage }: { usage: Usage }) {
  const { workspace } = useActiveWorkspace();
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const entry = (id: string) => agents.data?.find((agent) => agent.id === id) ?? { id };
  const count = usage.byAgent.length;
  return (
    <>
      <BreakdownRows
        groups={usage.byAgent.map((group) => ({
          key: group.agent.id,
          costCents: group.costCents,
          mark: <AgentLogo agent={entry(group.agent.id)} size={20} builtInMark="sparkle" />,
          label: agentDisplayName({ id: group.agent.id, name: group.agent.name }, { list: true }),
        }))}
      />
      {count ? (
        <div className="flex h-8.5 shrink-0 items-center gap-2 px-3">
          <span className="w-5 shrink-0" />
          <span className="text-xs text-muted-foreground">{count === 1 ? "1 agent ran this month" : `${count} agents ran this month`}</span>
        </div>
      ) : null}
    </>
  );
}

function ModelRows({
  usage,
  pricedModels,
  manager,
}: {
  usage: Usage;
  pricedModels: Parameters<typeof unpricedModels>[1] | null;
  manager: boolean;
}) {
  const unpriced = pricedModels ? unpricedModels(usage.byModel, pricedModels) : [];
  const unpricedIds = new Set(unpriced.map((group) => group.model.id));
  const first = unpriced[0];
  return (
    <>
      <BreakdownRows
        groups={usage.byModel.map((group) => ({
          key: `${group.model.provider}/${group.model.id}`,
          costCents: group.costCents,
          mark: <ProviderLogo provider={group.model.provider} size={20} />,
          label: modelLabel(group.model.id),
          trailing:
            group.model.provider === "openai-compatible" && unpricedIds.has(group.model.id) ? (
              <SetPrice manager={manager} />
            ) : undefined,
        }))}
      />
      {first ? (
        <div className="flex h-8.5 shrink-0 items-center gap-2 px-3">
          <span className="w-5 shrink-0" />
          <span className="truncate text-xs text-muted-foreground">
            {first.model.id}: {compactTokens(first.inputTokens + first.outputTokens)} tokens, no cost yet
          </span>
        </div>
      ) : null}
    </>
  );
}

function SetPrice({ manager }: { manager: boolean }) {
  const content = (
    <>
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.25" />
      {manager ? "Set a price" : "No price"}
    </>
  );
  return manager ? (
    <Link
      {...at.settings("budgets")}
      hash="prices"
      className="flex shrink-0 items-center gap-1 text-xs font-medium text-warning outline-none hover:underline focus-visible:underline"
    >
      {content}
    </Link>
  ) : (
    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-warning">{content}</span>
  );
}

/** The runs that cost most (the API sends up to 10), with where each ran. */
function TopRuns({ runs, month, teams, own }: { runs: UsageRun[]; month: string; teams: readonly SettingsTeam[]; own: boolean }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const chats = useQuery({ ...chatsListQuery(workspace.id), enabled: runs.some((run) => run.kind === "chat" && run.chatId) });
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const taskIds = [...new Set(runs.map((run) => run.taskId).filter((id): id is string => Boolean(id)))];
  const tasks = useQueries({
    queries: taskIds.map((taskId) => ({ ...taskQuery(workspace.id, taskId), staleTime: 60_000, retry: false, refetchInterval: false as const })),
  });
  const taskInfo = new Map<string, { title: string; status: TaskStatus | null }>();
  tasks.forEach((result, index) => {
    if (result.data) taskInfo.set(taskIds[index]!, { title: result.data.title, status: (result.data.status as TaskStatus | null) ?? null });
  });
  const chatTitles = new Map((chats.data ?? []).map((chat) => [chat.id, chat.title]));
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  if (!runs.length) return null;

  const open = (run: UsageRun) => {
    if (run.taskId) void navigate(at.task({ id: run.taskId, title: taskInfo.get(run.taskId)?.title }));
    else if (run.chatId) void navigate(at.chat({ id: run.chatId, title: chatTitles.get(run.chatId) }));
  };

  return (
    <section aria-label="Top runs" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 px-1">
        <h2 className="text-sm font-semibold">Top runs</h2>
        <span className="text-xs text-muted-foreground">
          {runs.length === 1 ? "the most expensive" : `${runs.length} most expensive`} in {monthLabel(month)}
          {own ? ", yours" : ""}
        </span>
      </div>
      <div role="table" aria-label="Top runs" className="flex flex-col rounded-xl border border-border">
        <div role="row" className="flex h-8 shrink-0 items-center gap-3 border-b border-border px-3.5 text-xs font-medium text-muted-foreground">
          <span className="w-4 shrink-0" />
          <span role="columnheader" className="grow">
            Chat or task
          </span>
          <span role="columnheader" className="w-47.5 shrink-0 max-md:hidden">
            Agent
          </span>
          <span role="columnheader" className="w-32.5 shrink-0 max-md:hidden">
            Team
          </span>
          <span role="columnheader" className="w-16 shrink-0 text-right">
            Cost
          </span>
          <span className="w-3.5 shrink-0" />
        </div>
        {runs.map((run) => {
          const task = run.taskId ? taskInfo.get(run.taskId) : undefined;
          const openable = Boolean(run.taskId || run.chatId) && !run.contentHidden;
          const team = run.team ? teamsById.get(run.team.id) : undefined;
          const title = run.contentHidden
            ? `${run.person.name}'s chat`
            : run.kind === "task"
              ? (task?.title ?? "Task")
              : run.kind === "fix"
                ? "Fix with agent"
                : ((run.chatId ? chatTitles.get(run.chatId) : null) ?? "New chat");
          return (
            <div
              key={run.runId}
              role="row"
              tabIndex={openable ? 0 : undefined}
              onClick={openable ? () => open(run) : undefined}
              onKeyDown={(event) => {
                if (openable && event.key === "Enter") open(run);
              }}
              className={cn(
                "flex h-10 shrink-0 items-center gap-3 border-b border-border px-3.5 outline-none last:border-b-0",
                openable && "cursor-default hover:bg-muted/60 focus-visible:bg-muted",
              )}
            >
              <span className="flex w-4 shrink-0 justify-center">
                {run.kind === "task" ? (
                  task?.status ? (
                    <TaskStatusIcon status={task.status} />
                  ) : (
                    <HugeiconsIcon icon={TaskDaily01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
                  )
                ) : (
                  <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
                )}
              </span>
              <span role="cell" className="flex min-w-0 grow items-center gap-2 text-sm">
                <span className={cn("truncate", run.contentHidden && "text-muted-foreground")}>
                  {run.taskId ? <span className="text-muted-foreground">{run.taskId} </span> : null}
                  {title}
                </span>
                {run.status === "stopped" || run.status === "failed" ? (
                  <span className="flex h-4.5 shrink-0 items-center rounded-[5px] bg-destructive/10 px-1.5 text-2xs font-medium text-destructive">
                    {run.status === "stopped" ? "Stopped" : "Failed"}
                  </span>
                ) : null}
                {/* A lead: the agents it started and what its whole tree cost (features/swarms). */}
                {treeCostLine(run) ? <span className="shrink-0 truncate text-xs text-muted-foreground tabular-nums">{treeCostLine(run)}</span> : null}
              </span>
              <span role="cell" className="flex w-47.5 min-w-0 shrink-0 items-center gap-1.5 text-xs max-md:hidden">
                <AgentLogo agent={agents.data?.find((agent) => agent.id === run.agent.id) ?? { id: run.agent.id }} size={16} builtInMark="sparkle" />
                <span className="truncate">
                  {agentDisplayName({ id: run.agent.id, name: run.agent.name }, { list: true })}{" "}
                  <span className="text-muted-foreground">{forPerson(run.person.name)}</span>
                </span>
              </span>
              <span role="cell" className="flex w-32.5 min-w-0 shrink-0 items-center gap-1.5 text-xs max-md:hidden">
                {run.team ? (
                  <>
                    <TeamFolderSquare team={team} size={12} plain />
                    <span className="truncate">{run.team.name}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">No team folder</span>
                )}
              </span>
              <span role="cell" className="w-16 shrink-0 text-right text-sm font-medium tabular-nums">
                {formatCents(run.costCents)}
              </span>
              <span className="flex w-3.5 shrink-0 justify-center">
                {openable ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" /> : null}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
