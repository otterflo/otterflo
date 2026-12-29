import { useQueries, useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Alert02Icon,
  Calendar03Icon,
  HugeiconsIcon,
  LockIcon,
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
import { EmptyBox, LINK_TABLE, LoadError, NarrowLine, PersonAvatar, SettingsCard, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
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
          budgets={budgets.data?.budgets ?? null}
          budgetsFailed={budgets.isError ? () => void budgets.refetch() : null}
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
  const step = "flex w-9 shrink-0 items-center justify-center self-stretch text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground";
  return (
    <nav aria-label="Month" className="flex h-9 items-center overflow-hidden rounded-[9px] border border-line-raised bg-field">
      <Link {...at.settings("usage")} search={{ month: shiftMonth(month, -1) }} aria-label="Month before" title="Month before" className={step}>
        <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </Link>
      <span className="flex items-center gap-1.5 px-1 text-sm font-medium tabular-nums">
        <HugeiconsIcon icon={Calendar03Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
        {monthLabel(month, { year: true })}
      </span>
      {later > latest ? (
        <span aria-hidden className={cn(step, "opacity-50 hover:bg-transparent hover:text-muted-foreground")}>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5" />
        </span>
      ) : (
        <Link {...at.settings("usage")} search={later === latest ? {} : { month: later }} aria-label="Month after" title="Month after" className={step}>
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
  budgetsFailed,
  pricedModels,
  teams,
  manager,
}: {
  usage: Usage;
  month: string;
  /** Null until known: the page says there is no budget only when it knows. */
  budgets: readonly Budget[] | null;
  /** Asks for the budgets again, when they didn't load. */
  budgetsFailed: (() => void) | null;
  /** Null until known: "Set a price" waits for the prices. */
  pricedModels: Parameters<typeof unpricedModels>[1] | null;
  teams: readonly SettingsTeam[];
  manager: boolean;
}) {
  const own = usage.scope === "own";
  const workspaceBudget = budgets && (budgets.find((budget) => budget.scope === "workspace") ?? null);
  const rows = teamRows(usage.byTeam, budgets ?? []);
  const nothing = usage.totals.runs === 0;
  return (
    <>
      <TotalCard usage={usage} month={month} budget={workspaceBudget} known={budgets !== null} onRetry={budgetsFailed} manager={manager} />
      {usage.included ? <IncludedCard included={usage.included} month={month} /> : null}
      {nothing ? (
        <EmptyBox>{own ? `You ran no agents in ${monthLabel(month)}.` : `No runs in ${monthLabel(month)}.`}</EmptyBox>
      ) : (
        <>
          {rows.length ? <TeamsSection rows={rows} teams={teams} known={budgets !== null} own={own} manager={manager} /> : null}
          <div className="grid grid-cols-3 gap-x-3 gap-y-[34px] @max-[960px]/page:grid-cols-1">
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
function TotalCard({
  usage,
  month,
  budget,
  known,
  onRetry,
  manager,
}: {
  usage: Usage;
  month: string;
  budget: Budget | null;
  known: boolean;
  onRetry: (() => void) | null;
  manager: boolean;
}) {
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
    <section aria-label="Total">
      <SettingsCard className="overflow-hidden">
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4 px-5 py-4">
          <div className="flex min-w-0 grow flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">{own ? `You spent in ${monthLabel(month)}` : `Spent in ${monthLabel(month)}`}</span>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="text-[28px] leading-8.5 font-semibold tracking-[-0.02em] tabular-nums">{formatCents(totals.costCents)}</span>
              {budget && limit && !own ? (
                <span className="text-sm text-muted-foreground">of {formatCents(limit, { whole: true })} workspace budget</span>
              ) : null}
            </span>
          </div>
          {/* Beside the total while they fit on one line there, else on lines of their own. */}
          <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <Stat label="Runs" value={totals.runs.toLocaleString("en-US")} />
            <Stat label="Average run" value={formatCents(average)} />
            {pace !== null ? <Stat label="On pace for" value={formatCents(Math.round(pace / 100) * 100, { whole: true })} /> : null}
            {usage.answers.count > 0 ? <Stat label="Search answers" value={formatCents(usage.answers.costCents)} /> : null}
            {usage.images && usage.images.count > 0 ? <Stat label="Images" value={formatCents(usage.images.costCents)} /> : null}
            {usage.dictation && usage.dictation.count > 0 ? (
              <Stat label="Dictation" value={formatCents(usage.dictation.costCents)} detail={dictationDetail(usage.dictation)} />
            ) : null}
          </div>
        </div>
        {budget && limit ? (
          <div className="flex flex-col gap-2 px-5 pb-4">
            <BudgetBar thick fraction={fraction(spent, limit)} level={level} marker={0.8} label={`${budget.name}'s budget`} />
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 text-xs text-muted-foreground">
              <span>
                <span className={cn("font-medium", level === "spent" ? "text-destructive" : "text-foreground")}>
                  {level === "spent" ? "Spent" : `${percentOf(spent, limit)}% used`}
                </span>{" "}
                {left !== null ? `· ${left === 1 ? "1 day" : `${left} days`} left · resets ${resetsOn(month)}` : `· reset ${resetsOn(month)}`}
                {budget.raisedCents > 0 ? ` · raised ${formatCents(budget.raisedCents, { whole: true })} for ${monthLabel(month)}` : ""}
              </span>
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="h-3 w-0.5 shrink-0 rounded-[1px] bg-line-number" />
                  Owners and admins told at 80%
                </span>
                <span className="flex items-center gap-1.5">
                  <HugeiconsIcon icon={LockIcon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0" />
                  Hard cap at {formatCents(limit, { whole: true })}
                </span>
              </span>
            </div>
          </div>
        ) : onRetry ? (
          <p className="px-5 pb-4 text-xs text-muted-foreground">
            The budgets didn't load.{" "}
            <button type="button" onClick={onRetry} className={INLINE_LINK}>
              Try again
            </button>
          </p>
        ) : known && !own ? (
          <p className="px-5 pb-4 text-xs text-muted-foreground">
            The workspace has no monthly budget: each run stops at its own spending limit.{" "}
            {manager ? (
              <Link {...at.settings("budgets")} className={INLINE_LINK}>
                Set one
              </Link>
            ) : null}
          </p>
        ) : null}
        <TotalNotes usage={usage} />
      </SettingsCard>
    </section>
  );
}

const INLINE_LINK = "font-medium text-link outline-none hover:underline focus-visible:underline";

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
    <SettingsSection title="Included AI" aside={monthLabel(month)}>
      <SettingsCard className="gap-2 px-5 py-4 text-xs text-muted-foreground">
        <span className="text-sm tabular-nums">
          <span className="font-semibold text-foreground">{formatCents(used)}</span> of {formatCents(included.allowanceCents, { whole: true })} used
        </span>
        <BudgetBar fraction={fraction(used, included.allowanceCents)} level={level} label="Included AI allowance" />
        <span className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <span>
            <span className={cn("font-medium", level === "spent" ? "text-destructive" : "text-foreground")}>
              {level === "spent" ? "Used up" : `${formatCents(leftCents)} left`}
            </span>{" "}
            · resets {resetsOn(month)} · runs on included models only
          </span>
          {level === "spent" ? (
            <Link {...at.settings("models")} className={INLINE_LINK}>
              Add your own key
            </Link>
          ) : null}
        </span>
      </SettingsCard>
    </SettingsSection>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex min-w-23 flex-col gap-0.5 whitespace-nowrap">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-md font-semibold tabular-nums">{value}</span>
      {detail ? <span className="text-xs text-muted-foreground tabular-nums">{detail}</span> : null}
    </div>
  );
}


/** The band under the total: money runs hold now, and runs whose model had no price. */
function TotalNotes({ usage }: { usage: Usage }) {
  const { heldCents, unpricedRuns } = usage.totals;
  if (heldCents <= 0 && unpricedRuns <= 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-border bg-muted px-5 py-3 text-xs text-muted-foreground">
      {heldCents > 0 ? (
        <Note icon={<span aria-hidden className="size-1.5 rounded-full bg-agent" />}>
          <span className="font-semibold text-foreground">{formatCents(heldCents)}</span> is held by runs going now. What they don't spend goes back when they
          end.
        </Note>
      ) : null}
      {unpricedRuns > 0 ? (
        <Note icon={<HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3" />}>
          <span className="font-semibold text-foreground">{unpricedRuns === 1 ? "1 run" : `${unpricedRuns.toLocaleString("en-US")} runs`}</span> used a model
          without a price. They count tokens here, not money.
        </Note>
      ) : null}
    </div>
  );
}

function Note({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex gap-2">
      <span className="flex h-4.5 w-3 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/** What each team folder spent. In a narrow page its bar has a line of its own under the name. */
function TeamsSection({
  rows,
  teams,
  known,
  own,
  manager,
}: {
  rows: TeamRow[];
  teams: readonly SettingsTeam[];
  /** The budgets are here: only then a team has none. */
  known: boolean;
  own: boolean;
  manager: boolean;
}) {
  const byId = new Map(teams.map((team) => [team.id, team]));
  return (
    <SettingsSection
      title="By team folder"
      aside={own ? "your runs, and each team's budget" : "against each team's budget"}
      action={manager ? <Link {...at.settings("budgets")}>Edit budgets</Link> : null}
    >
      <SettingsCard>
        {rows.map((row) => {
          const team = row.team ? byId.get(row.team.id) : undefined;
          return (
            <div
              key={row.key}
              onPointerEnter={showCutText}
              className="grid min-h-11 shrink-0 grid-cols-[180px_minmax(0,1fr)_150px_64px] items-center gap-x-4 gap-y-1.5 border-b border-border px-5 py-2 last:border-b-0 @max-[620px]/page:grid-cols-[minmax(0,1fr)_auto] @max-[620px]/page:py-3"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {row.team ? <TeamFolderSquare team={team} size={20} /> : <ColorIcon name="chats" size={20} />}
                <span {...CUT} className="truncate text-sm font-medium">
                  {row.team?.name ?? "Chats"}
                </span>
              </span>
              <span className="flex min-w-0 items-center @max-[620px]/page:col-start-1 @max-[620px]/page:row-start-2 @max-[620px]/page:empty:hidden">
                {row.limitCents ? (
                  <BudgetBar className="w-full" fraction={fraction(row.spentCents, row.limitCents)} level={row.level} marker={0.8} label={`${row.team?.name ?? ""} budget`} />
                ) : known || !row.team ? (
                  <span className="text-xs text-muted-foreground">{row.team ? "No budget" : "Chats belong to no team folder"}</span>
                ) : null}
              </span>
              <span className="text-right text-sm tabular-nums">
                {formatCents(row.spentCents)}
                {row.limitCents ? <span className="text-muted-foreground"> of {formatCents(row.limitCents, { whole: true })}</span> : null}
              </span>
              <span className="flex items-center justify-end gap-1.5 @max-[620px]/page:empty:hidden">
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
      </SettingsCard>
    </SettingsSection>
  );
}

function Breakdown({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <SettingsSection title={title} aside={aside}>
      <SettingsCard className="py-1.5">{children}</SettingsCard>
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
  if (!groups.length) return <p className={cn(BREAKDOWN_ROW, "text-xs text-muted-foreground")}>Nothing yet</p>;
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
    <div onPointerEnter={showCutText} className={BREAKDOWN_ROW}>
      {mark}
      <span {...CUT} className="min-w-0 grow truncate text-sm">
        {label}
      </span>
      {trailing ?? (
        <>
          {/* Longer where the three stand under each other. */}
          <span className="flex w-10 shrink-0 @max-[960px]/page:w-52 @max-[620px]/page:w-28 @max-[420px]/page:w-14">
            <span className={cn("h-1 rounded-[2px]", width > 0 && "min-w-1", muted ? "bg-line-number" : "bg-primary")} style={{ width: `${Math.round(width * 1000) / 10}%` }} />
          </span>
          <span className="w-18 shrink-0 text-right text-sm tabular-nums">{formatCents(costCents)}</span>
        </>
      )}
    </div>
  );
}

const BREAKDOWN_ROW = "flex h-8.5 shrink-0 items-center gap-2 px-4 @max-[960px]/page:px-5";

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
          mark: <AgentLogo agent={entry(group.agent.id)} size={20} />,
          label: agentDisplayName({ id: group.agent.id, name: group.agent.name }, { list: true }),
        }))}
      />
      {count ? (
        <div className={BREAKDOWN_ROW}>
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
        <div onPointerEnter={showCutText} className={BREAKDOWN_ROW}>
          <span className="w-5 shrink-0" />
          <span {...CUT} className="truncate text-xs text-muted-foreground">
            {first.model.id}: {compactTokens(first.inputTokens + first.outputTokens)} tokens, no cost yet
          </span>
        </div>
      ) : null}
    </>
  );
}

function SetPrice({ manager }: { manager: boolean }) {
  if (!manager) return <span className="shrink-0 text-xs text-muted-foreground">No price</span>;
  return (
    <Link {...at.settings("budgets")} hash="prices" className={cn("shrink-0 text-xs", INLINE_LINK)}>
      Set a price
    </Link>
  );
}

/** The runs that cost most (the API sends up to 10), with where each ran. */
function TopRuns({ runs, month, teams, own }: { runs: UsageRun[]; month: string; teams: readonly SettingsTeam[]; own: boolean }) {
  const { workspace } = useActiveWorkspace();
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

  return (
    <SettingsSection
      title="Top runs"
      aside={`${runs.length === 1 ? "the most expensive" : `${runs.length} most expensive`} in ${monthLabel(month)}${own ? ", yours" : ""}`}
    >
      <SettingsCard className="overflow-hidden">
        <div role="table" aria-label="Top runs" className="flex flex-col">
          <div role="row" className={cn(LINK_TABLE.head, "pr-5")}>
            <span role="columnheader" className="grow pl-8">
              Chat or task
            </span>
            <span role="columnheader" className={cn(AGENT_CELL, "@max-[760px]/page:hidden")}>
              Agent
            </span>
            <span role="columnheader" className={cn(TEAM_CELL, "@max-[760px]/page:hidden")}>
              Team folder
            </span>
            <span role="columnheader" className="w-18 shrink-0 text-right">
              Cost
            </span>
          </div>
          {runs.map((run) => {
            const task = run.taskId ? taskInfo.get(run.taskId) : undefined;
            const target = run.contentHidden ? null : run.taskId ? at.task({ id: run.taskId, title: task?.title }) : run.chatId ? at.chat({ id: run.chatId, title: chatTitles.get(run.chatId) }) : null;
            const title = run.contentHidden
              ? `${run.person.name}'s chat`
              : run.kind === "task"
                ? (task?.title ?? "Task")
                : run.kind === "fix"
                  ? "Fix with agent"
                  : ((run.chatId ? chatTitles.get(run.chatId) : null) ?? "New chat");
            const name = (
              <span {...CUT} className={cn("truncate", run.contentHidden && "text-muted-foreground")}>
                {run.taskId ? <span className="text-muted-foreground">{run.taskId} </span> : null}
                {title}
              </span>
            );
            const agent = agentDisplayName({ id: run.agent.id, name: run.agent.name }, { list: true });
            // A lead: the agents it started and what its whole tree cost (features/swarms).
            const tree = treeCostLine(run);
            return (
              <div key={run.runId} role="row" onPointerEnter={showCutText} className={cn(LINK_TABLE.row, "pr-5", !target && "hover:bg-transparent")}>
                <span role="cell" className="flex min-w-0 grow items-center gap-3">
                  <span className="flex w-5 shrink-0 justify-center">
                    {run.kind === "task" ? task?.status ? <TaskStatusIcon status={task.status} /> : <ColorIcon name="tasks" /> : <ColorIcon name="chats" />}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      {target ? (
                        <Link {...target} className="flex min-w-0 outline-none after:absolute after:inset-0">
                          {name}
                        </Link>
                      ) : (
                        name
                      )}
                      {run.status === "stopped" || run.status === "failed" ? <Badge variant="destructive">{run.status === "stopped" ? "Stopped" : "Failed"}</Badge> : null}
                    </span>
                    {tree ? (
                      <span {...CUT} className="truncate text-xs text-muted-foreground tabular-nums">
                        {tree}
                      </span>
                    ) : null}
                    <NarrowLine under={760}>
                      {agent} {forPerson(run.person.name)} · {run.team?.name ?? "No team folder"}
                    </NarrowLine>
                  </span>
                </span>
                <span role="cell" className={cn(AGENT_CELL, "flex items-center gap-1.5 text-xs @max-[760px]/page:hidden")}>
                  <AgentLogo agent={agents.data?.find((each) => each.id === run.agent.id) ?? { id: run.agent.id }} size={16} />
                  <span {...CUT} className="truncate">
                    {agent} <span className="text-muted-foreground">{forPerson(run.person.name)}</span>
                  </span>
                </span>
                <span role="cell" className={cn(TEAM_CELL, "flex items-center gap-1.5 text-xs @max-[760px]/page:hidden")}>
                  {run.team ? (
                    <>
                      <TeamFolderSquare team={teamsById.get(run.team.id)} size={16} />
                      <span {...CUT} className="truncate">
                        {run.team.name}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">No team folder</span>
                  )}
                </span>
                <span role="cell" className="w-18 shrink-0 text-right font-medium tabular-nums">
                  {formatCents(run.costCents)}
                </span>
              </div>
            );
          })}
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}

const AGENT_CELL = "w-48 min-w-0 shrink-0";
const TEAM_CELL = "w-34 min-w-0 shrink-0";
