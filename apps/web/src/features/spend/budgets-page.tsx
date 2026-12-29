import { useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { composing } from "@otterflo/ui/lib/composing";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  Alert02Icon,
  Cancel01Icon,
  HugeiconsIcon,
  InboxIcon,
  InformationCircleIcon,
  PlusSignIcon,
  ServerStack01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import type { WorkspaceRole, WorkspaceSummary } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  agentSettingsQuery,
  modelProvidersQuery,
  settingsMembersQuery,
  settingsTeamsQuery,
  useUpdateAgentSettings,
  type SettingsMember,
  type SettingsTeam,
} from "@/features/settings/api";
import { canManageWorkspace, ROLE_OPTIONS } from "@/features/settings/permissions";
import { sayUnsaved, useSaveOnLeave } from "@/features/settings/save-on-leave";
import {
  EmptyBox,
  LoadError,
  NarrowLine,
  PageNote,
  PersonAvatar,
  RowMenuButton,
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SkeletonRows,
} from "@/features/settings/settings-page";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import {
  budgetsQuery,
  modelPricesQuery,
  usageQuery,
  useRemoveBudget,
  useRemoveModelPrice,
  useSetBudget,
  useSetModelPrice,
  type Budget,
  type SetBudgetInput,
} from "./api";
import {
  CAP_ROLES,
  capChange,
  capNote,
  capOptions,
  defaultCaps,
  parseBudgetInput,
  parsePriceInput,
  peopleWithoutBudget,
  priceInputText,
  priceRows,
  savedLabel,
  type CapRole,
  type PriceRow,
} from "./budgets";
import { currentMonth, formatCents, monthLabel } from "./money";
import { BudgetGauge, MoneyField, levelText } from "./spend-bits";
import { budgetLevel, compactTokens, monthLimit, percentOf } from "./usage";

/*
 * Budgets (W43): the workspace's, each team's and each person's monthly budget, the single-run
 * caps by role, the alerts every budget sends, and the prices of the workspace's own models.
 * Owners and admins change budgets and prices; only owners change the caps; members see the
 * budgets that charge them, read only. Every budget is a hard limit (contracts/spend.md).
 */
export function BudgetsPage() {
  const { workspace } = useActiveWorkspace();
  const manager = canManageWorkspace(workspace.role);
  const month = currentMonth();
  const budgets = useQuery(budgetsQuery(workspace.id));
  const [adding, setAdding] = useState<"any" | "person" | null>(null);
  const list = budgets.data?.budgets ?? [];
  const saved = savedLabel(list);

  return (
    <SettingsPage
      title="Budgets"
      action={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {saved ? (
            <span className="flex items-center gap-1.25 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
              {saved}
            </span>
          ) : null}
          {manager ? (
            <Button size="page" shortcut="mod+enter" onClick={() => setAdding("any")} disabled={!budgets.isSuccess}>
              <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} data-icon="inline-start" />
              Add budget
            </Button>
          ) : null}
        </div>
      }
    >
      <HowCharged workspace={workspace} />
      {budgets.isPending ? (
        <SkeletonRows rows={5} />
      ) : budgets.isError ? (
        <LoadError error={budgets.error} onRetry={() => void budgets.refetch()} />
      ) : (
        <>
          <WorkspaceSection budget={list.find((budget) => budget.scope === "workspace") ?? null} month={month} manager={manager} />
          <TeamsSection budgets={list} month={month} manager={manager} />
          <PeopleSection budgets={list} month={month} manager={manager} onAdd={() => setAdding("person")} />
          {manager ? <CapsAndAlerts role={workspace.role} /> : null}
          {manager ? <PricesSection month={month} /> : null}
          {!manager && list.length === 0 ? (
            <EmptyBox>No monthly budget charges your runs. Each run still stops at its own spending limit.</EmptyBox>
          ) : null}
        </>
      )}
      {manager && budgets.isSuccess ? (
        <AddBudgetDialog open={adding !== null} only={adding === "person" ? "person" : null} budgets={list} onClose={() => setAdding(null)} />
      ) : null}
    </SettingsPage>
  );
}

/** "Every run counts three times": a run, and the three budgets it charges. */
function HowCharged({ workspace }: { workspace: Pick<WorkspaceSummary, "name" | "logo" | "color"> }) {
  const chip = (mark: ReactNode, label: string) => (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-sm border border-line-raised bg-field pr-2 pl-1 text-xs">
      {mark}
      {label}
    </span>
  );
  return (
    <section
      data-slot="settings-card"
      aria-label="How a run is charged"
      className="flex items-center gap-7 rounded-xl border border-line-raised bg-card px-5 py-4"
    >
      <div aria-hidden className="flex shrink-0 items-center @max-[760px]/page:hidden">
        <span className="flex h-7 items-center gap-1.5 rounded-md border border-line-raised bg-field pr-2 pl-1 text-xs font-medium">
          <AgentLogo agent={{ id: "otterflo" }} size={18} />
          One run
        </span>
        <svg width="40" height="84" viewBox="0 0 40 84" className="shrink-0">
          <path
            d="M0 42H12C16 42 18 40 18 36V16C18 12 20 10 24 10H40M18 42H40M18 48V68C18 72 20 74 24 74H40"
            fill="none"
            strokeWidth="1.25"
            className="stroke-line-number"
          />
        </svg>
        <span className="flex flex-col gap-1.5">
          {chip(<span className="flex size-4 items-center justify-center rounded-full bg-muted text-[7px] leading-2 font-semibold">You</span>, "Who asked")}
          {chip(<ColorIcon name="people" />, "Team that owns the folder")}
          {chip(<WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} />, workspace.name)}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-sm font-semibold">Every run counts three times</h2>
        <p className="text-xs text-muted-foreground">
          Against the person who asked, the team that owns its folder, and the workspace. Chats belong to no team. Every budget is a hard
          limit: once one is spent, new runs it charges are refused and runs going stop at their next model call, until an owner or admin
          raises it or the month ends.
        </p>
      </div>
    </section>
  );
}

/** "$3,409.40 spent so far in November", with the month's raise. */
function spentLine(budget: Budget | null, month: string): string {
  if (!budget) return `No budget for ${monthLabel(month)}`;
  const raised = budget.raisedCents > 0 ? ` · raised ${formatCents(budget.raisedCents, { whole: true })} for ${monthLabel(month)}` : "";
  return `${formatCents(budget.spentCents)} spent so far in ${monthLabel(month)}${raised}`;
}

function useBudgetSaver() {
  const { workspace } = useActiveWorkspace();
  const set = useSetBudget(workspace.id);
  const remove = useRemoveBudget(workspace.id);
  return {
    save: (input: SetBudgetInput) => set.mutateAsync(input),
    /** Takes a budget away, with Undo in the toast. */
    clear: async (budget: Budget) => {
      await remove.mutateAsync(budget.id);
      const restore: SetBudgetInput = {
        scope: budget.scope,
        limitCents: budget.limitCents,
        ...(budget.team ? { teamId: budget.team.id } : {}),
        ...(budget.person ? { userId: budget.person.userId } : {}),
      };
      toast.success(budget.scope === "workspace" ? "Removed the workspace's budget" : `Removed ${budget.name}'s budget`, {
        action: {
          label: "Undo",
          onClick: () => void set.mutateAsync(restore).catch((error: unknown) => toast.error("Couldn't put it back", { description: messageOf(error) })),
        },
      });
    },
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : undefined);

function WorkspaceSection({ budget, month, manager }: { budget: Budget | null; month: string; manager: boolean }) {
  const { workspace } = useActiveWorkspace();
  const saver = useBudgetSaver();
  const members = useQuery({ ...settingsMembersQuery(workspace.id), enabled: manager });
  if (!manager && !budget) return null;
  const owners = (members.data ?? []).filter((member) => member.role === "owner" || member.role === "admin");
  return (
    <SettingsSection title="Workspace" aside="US dollars, resets on the 1st (UTC)">
      <SettingsCard>
        <SettingsRow label="Monthly budget" description={spentLine(budget, month)} controlWidth={manager ? 300 : "auto"}>
          {manager ? (
            <MoneyField
              cents={budget?.limitCents ?? null}
              label={`${workspace.name}'s monthly budget`}
              suffix="a month"
              onSave={(limitCents) => saver.save({ scope: "workspace", limitCents })}
              onClear={budget ? () => saver.clear(budget) : undefined}
            />
          ) : (
            <ReadOnlyAmount budget={budget!} />
          )}
        </SettingsRow>
        {manager ? (
          <SettingsRow label="Owners and admins" description="Get the alerts and can raise it">
            <span onPointerEnter={showCutText} className="flex h-7 min-w-0 items-center gap-1.5 text-sm">
              {owners[0] ? <PersonAvatar name={owners[0].name || owners[0].email} image={owners[0].image} size={20} /> : null}
              <span {...CUT} className="truncate">
                {owners.length ? owners.map((owner) => owner.name || owner.email).join(", ") : "Everyone with that role"}
              </span>
            </span>
          </SettingsRow>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

function ReadOnlyAmount({ budget }: { budget: Budget }) {
  return (
    <span className="text-sm tabular-nums">
      {formatCents(budget.limitCents, { whole: true })}
      <span className="text-muted-foreground"> a month</span>
    </span>
  );
}

/** What a budget's month came to: its spend, how much of the limit that is, and how it stands. */
function monthOf(budget: Budget) {
  const limit = monthLimit(budget);
  return { limit, percent: percentOf(budget.spentCents, limit), level: budgetLevel(budget.spentCents, limit, budget.heldCents) };
}

/** A budget's month at the right of its row: what was spent, and its gauge. */
function MonthCell({ budget }: { budget: Budget | null }) {
  if (!budget) return <span className="text-right text-xs text-muted-foreground @max-[620px]/page:hidden">No budget</span>;
  const { limit, percent, level } = monthOf(budget);
  return (
    <span className="flex items-center justify-end gap-1.5 @max-[620px]/page:hidden" title={`${percent}% of ${formatCents(limit, { whole: true })}`}>
      <span className={cn("text-xs tabular-nums", levelText(level), level !== "ok" && "font-medium")}>{formatCents(budget.spentCents)}</span>
      <BudgetGauge percent={percent} level={level} />
    </span>
  );
}

/** The same under the name, in a narrow page. */
function MonthLine({ budget }: { budget: Budget | null }) {
  if (!budget) return null;
  const { percent, level } = monthOf(budget);
  return (
    <NarrowLine className="tabular-nums">
      {formatCents(budget.spentCents)} · <span className={levelText(level)}>{level === "spent" ? "Spent" : `${percent}%`}</span>
    </NarrowLine>
  );
}

/** "+$100": what was raised for this month, at the end of a budget's field. */
function RaisedSuffix({ budget, month }: { budget: Budget | null; month: string }) {
  if (!budget || budget.raisedCents <= 0) return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default tabular-nums" />}>+{formatCents(budget.raisedCents, { whole: true })}</TooltipTrigger>
      <TooltipContent>
        Raised by {formatCents(budget.raisedCents, { whole: true })} for {monthLabel(month)} only
      </TooltipContent>
    </Tooltip>
  );
}

function TeamsSection({ budgets, month, manager }: { budgets: readonly Budget[]; month: string; manager: boolean }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(settingsTeamsQuery(workspace.id));
  const saver = useBudgetSaver();
  const byTeam = new Map(budgets.filter((budget) => budget.scope === "team" && budget.team).map((budget) => [budget.team!.id, budget]));
  // Owners and admins set any team's budget; a member sees the budgets of their teams.
  const shown: Array<{ id: string; name: string; team: SettingsTeam | undefined; budget: Budget | null }> = manager
    ? (teams.data ?? []).map((team) => ({ id: team.id, name: team.name, team, budget: byTeam.get(team.id) ?? null }))
    : [...byTeam.values()].map((budget) => ({
        id: budget.team!.id,
        name: budget.team!.name,
        team: teams.data?.find((team) => team.id === budget.team!.id),
        budget,
      }));
  if (!shown.length && !manager) return null;
  return (
    <SettingsSection title="Team folders" count={shown.length || undefined}>
      {manager && teams.isError ? (
        <LoadError error={teams.error} onRetry={() => void teams.refetch()} />
      ) : manager && teams.isPending ? (
        <SkeletonRows rows={3} height="h-11" />
      ) : (
        <BudgetTable label="Team folders' budgets" first="Team folder" month={month}>
          {shown.map(({ id, name, team, budget }) => (
            <BudgetLine
              key={id}
              mark={<TeamFolderSquare team={team} size={20} />}
              name={name}
              budget={budget}
              month={month}
              onSave={manager ? (limitCents) => saver.save({ scope: "team", teamId: id, limitCents }) : null}
              onClear={budget ? () => saver.clear(budget) : undefined}
              menu={
                manager && budget ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<RowMenuButton label={`More for ${name}`} />} />
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onClick={() => removeBudget(saver, budget)}>Remove budget</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null
              }
            />
          ))}
        </BudgetTable>
      )}
    </SettingsSection>
  );
}

const removeBudget = (saver: ReturnType<typeof useBudgetSaver>, budget: Budget) =>
  void saver.clear(budget).catch((error: unknown) => toast.error("Couldn't remove it", { description: messageOf(error) }));

/**
 * The columns of a list of budgets: whose, the limit, the month, the menu. The month goes under the name
 * in a narrow page, and in the narrowest the limit has a line of its own.
 */
const COLUMNS =
  "grid shrink-0 grid-cols-[minmax(0,1fr)_150px_120px_24px] items-center gap-x-4 gap-y-2 border-b border-border pr-4 pl-5 @max-[620px]/page:grid-cols-[minmax(0,1fr)_150px_24px] @max-[420px]/page:grid-cols-[minmax(0,1fr)_24px]";

function BudgetTable({ label, first, month, children }: { label: string; first: string; month: string; children: ReactNode }) {
  return (
    <SettingsCard>
      <div role="table" aria-label={label} className="flex flex-col">
        <div role="row" className={cn(COLUMNS, "h-9 text-xs text-muted-foreground")}>
          <span role="columnheader">{first}</span>
          <span role="columnheader" className="@max-[420px]/page:hidden">
            Monthly budget
          </span>
          <span role="columnheader" className="text-right @max-[620px]/page:hidden">
            {monthLabel(month)}
          </span>
        </div>
        {children}
      </div>
    </SettingsCard>
  );
}

function BudgetLine({
  mark,
  name,
  note,
  budget,
  month,
  onSave,
  onClear,
  menu,
}: {
  mark: ReactNode;
  name: string;
  /** Quiet, after the name. */
  note?: string;
  budget: Budget | null;
  month: string;
  /** Null for who only reads it. */
  onSave: ((limitCents: number) => Promise<unknown>) | null;
  onClear?: () => Promise<unknown>;
  menu: ReactNode;
}) {
  return (
    <div role="row" onPointerEnter={showCutText} className={cn(COLUMNS, "min-h-11 py-2 text-sm last:border-b-0")}>
      <span role="cell" className="flex min-w-0 items-center gap-2.5">
        {mark}
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span {...CUT} className="truncate font-medium">
              {name}
            </span>
            {note ? <span className="shrink-0 text-xs text-muted-foreground">{note}</span> : null}
          </span>
          <MonthLine budget={budget} />
        </span>
      </span>
      <span role="cell" className="min-w-0 @max-[420px]/page:col-span-full @max-[420px]/page:row-start-2">
        {onSave ? (
          <MoneyField
            cents={budget?.limitCents ?? null}
            label={`${name}'s monthly budget`}
            suffix={<RaisedSuffix budget={budget} month={month} />}
            onSave={onSave}
            onClear={onClear}
          />
        ) : budget ? (
          <ReadOnlyAmount budget={budget} />
        ) : null}
      </span>
      <MonthCell budget={budget} />
      <span className="flex justify-center">{menu}</span>
    </div>
  );
}

function PeopleSection({ budgets, month, manager, onAdd }: { budgets: readonly Budget[]; month: string; manager: boolean; onAdd: () => void }) {
  const { workspace, me } = useActiveWorkspace();
  const members = useQuery({ ...settingsMembersQuery(workspace.id), enabled: manager });
  const saver = useBudgetSaver();
  const people = budgets.filter((budget) => budget.scope === "person" && budget.person);
  if (!manager && !people.length) return null;
  const roles = new Map((members.data ?? []).map((member) => [member.userId, member]));
  const total = members.data?.length ?? null;
  return (
    <SettingsSection
      title="People"
      aside={manager && total !== null ? `${people.length} of ${total} ${people.length === 1 ? "has a budget of their own" : "have their own budget"}` : null}
      action={
        manager ? (
          <button type="button" onClick={onAdd}>
            Add a person
          </button>
        ) : null
      }
    >
      {people.length ? (
        <>
          <BudgetTable label="People's budgets" first="Person" month={month}>
            {people.map((budget) => {
              const person = budget.person!;
              const member = roles.get(person.userId);
              return (
                <BudgetLine
                  key={budget.id}
                  mark={<PersonAvatar name={person.name} image={member?.image} size={20} />}
                  name={person.name}
                  note={person.userId === me.user.id ? "(you)" : member ? ROLE_OPTIONS[member.role].label : undefined}
                  budget={budget}
                  month={month}
                  onSave={manager ? (limitCents) => saver.save({ scope: "person", userId: person.userId, limitCents }) : null}
                  onClear={() => saver.clear(budget)}
                  menu={
                    manager ? (
                      <Tooltip>
                        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Remove ${person.name}'s budget`} onClick={() => removeBudget(saver, budget)} />}>
                          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                        </TooltipTrigger>
                        <TooltipContent>Remove budget</TooltipContent>
                      </Tooltip>
                    ) : null
                  }
                />
              );
            })}
          </BudgetTable>
          {manager ? <PageNote icon={InformationCircleIcon}>Everyone else has no budget of their own. Their team's and the workspace's still apply.</PageNote> : null}
        </>
      ) : (
        <EmptyBox>Nobody has a budget of their own. Their team's and the workspace's still apply.</EmptyBox>
      )}
    </SettingsSection>
  );
}

const ROLE_TITLES: Record<CapRole, string> = { member: "Members", admin: "Admins", owner: "Owners" };

/** Single-run caps by role (owners change them; admins read them) and the alerts every budget sends. */
function CapsAndAlerts({ role }: { role: WorkspaceRole }) {
  const { workspace } = useActiveWorkspace();
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const update = useUpdateAgentSettings(workspace.id);
  const owner = role === "owner";
  const defaultMax = settings.data?.defaultBudget.maxCostCents ?? 500;
  const caps = settings.data?.runBudgetCaps ?? (settings.data ? defaultCaps(defaultMax) : null);
  const save = (capRole: CapRole, cents: number) =>
    void update.mutateAsync({ runBudgetCaps: capChange(capRole, cents, defaultMax) }).then(
      () => toast.success(`${ROLE_TITLES[capRole]}' cap saved`),
      (error: Error) => toast.error("Couldn't save the cap", { description: error.message }),
    );
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-[34px] @max-[760px]/page:grid-cols-1">
      <SettingsSection title="Single-run caps" aside="by role">
        <SettingsCard>
          {settings.isPending ? (
            <SkeletonRows rows={3} />
          ) : settings.isError || !caps ? (
            <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
          ) : (
            CAP_ROLES.map((capRole) => {
              const labelId = `cap-${capRole}`;
              return (
                <SettingsRow key={capRole} label={ROLE_TITLES[capRole]} labelId={labelId} description={capNote(capRole, caps, defaultMax)} height={52} controlWidth="auto">
                  {owner ? (
                    <Select
                      value={String(caps[capRole])}
                      onValueChange={(value) => {
                        const cents = Number(value);
                        if (Number.isInteger(cents) && cents !== caps[capRole]) save(capRole, cents);
                      }}
                      items={Object.fromEntries(capOptions(caps[capRole]).map((cents) => [String(cents), `${formatCents(cents, { whole: true })} a run`]))}
                    >
                      <SelectTrigger aria-labelledby={labelId} className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {capOptions(caps[capRole]).map((cents) => (
                          <SelectItem key={cents} value={String(cents)}>
                            {formatCents(cents, { whole: true })} a run
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-sm tabular-nums">{formatCents(caps[capRole], { whole: true })} a run</span>
                  )}
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
        <PageNote icon={InformationCircleIcon}>{owner ? "The most one run may spend, by the role of who it acts for." : "Only owners change the caps."}</PageNote>
      </SettingsSection>
      <SettingsSection title="Alerts" aside="every budget">
        <SettingsCard>
          <div aria-hidden className="border-b border-border px-5 pt-4 pb-5">
            <div className="relative h-7">
              <span className="absolute top-5.5 left-0 h-1.5 w-full rounded-[3px] bg-meter-track" />
              <span className="absolute top-5.5 left-0 h-1.5 w-[80%] rounded-l-[3px] bg-primary" />
              <span className="absolute top-4.5 left-[80%] h-3.5 w-0.5 -translate-x-1/2 rounded-[1px] bg-line-number" />
              <span className="absolute top-0 left-[80%] -translate-x-1/2 text-2xs font-medium text-muted-foreground">80%</span>
              <span className="absolute top-0 right-0 text-2xs font-medium text-destructive">100%</span>
            </div>
          </div>
          <SettingsRow label="At 80%" description="A warning" controlWidth="auto" textWidth={160}>
            <WhoHears />
          </SettingsRow>
          <SettingsRow label="At 100%" description="New runs are refused, runs going stop" controlWidth="auto" textWidth={160}>
            <WhoHears />
          </SettingsRow>
        </SettingsCard>
        <PageNote icon={InformationCircleIcon}>Each comes once a month, to owners and admins. Raising a budget lets it come again.</PageNote>
      </SettingsSection>
    </div>
  );
}

/** Where an alert arrives. */
function WhoHears() {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      In the Inbox
    </span>
  );
}

/** Prices for the workspace's own models (OpenAI-compatible), per million tokens. */
function PricesSection({ month }: { month: string }) {
  const { workspace } = useActiveWorkspace();
  const providers = useQuery(modelProvidersQuery(workspace.id));
  const prices = useQuery(modelPricesQuery(workspace.id));
  const usage = useQuery(usageQuery(workspace.id, month));
  const location = useLocation();
  const ref = useRef<HTMLElement>(null);
  const rows = providers.data && prices.data ? priceRows(providers.data, prices.data, usage.data?.byModel ?? []) : null;
  // What stands above this section and makes it move when it comes.
  const above = [useQuery(settingsTeamsQuery(workspace.id)), useQuery(settingsMembersQuery(workspace.id)), useQuery(agentSettingsQuery(workspace.id))];
  const ready = rows !== null && above.every((query) => !query.isPending);

  // "Set a price" on Usage links here (#prices).
  useEffect(() => {
    if (ready && location.hash === "prices") ref.current?.scrollIntoView({ block: "start" });
  }, [ready, location.hash]);

  if (rows && rows.length === 0) return null;
  return (
    <section ref={ref} id="prices" aria-label="Prices for custom models" className="flex min-w-0 scroll-mt-6 flex-col">
      <SettingsSection title="Prices for custom models" aside="US dollars per million tokens">
        {providers.isError || prices.isError ? (
          <LoadError
            error={providers.error ?? prices.error}
            onRetry={() => {
              void providers.refetch();
              void prices.refetch();
            }}
          />
        ) : !rows ? (
          <SkeletonRows rows={2} />
        ) : (
          <SettingsCard>
            <div role="table" aria-label="Model prices" className="flex flex-col">
              <div role="row" className={cn(PRICE_COLUMNS, "h-9 border-b border-border text-xs text-muted-foreground")}>
                <span role="columnheader" className="@max-[420px]/page:hidden">
                  Model
                </span>
                <span role="columnheader">Input</span>
                <span role="columnheader">Output</span>
                <span role="columnheader" className="@max-[760px]/page:hidden">
                  {monthLabel(month)}
                </span>
              </div>
              {rows.map((row) => (
                <PriceRowView key={row.model} row={row} />
              ))}
            </div>
          </SettingsCard>
        )}
        <PageNote icon={InformationCircleIcon}>
          Until a model has a price, runs on it can't start while a budget charges them; without one they count tokens and $0. Models from the catalog are priced for you.
        </PageNote>
      </SettingsSection>
    </section>
  );
}

/** Model, its two prices, the month. The month goes under the name in a page under 760, and the prices under it in the narrowest. */
const PRICE_COLUMNS =
  "grid shrink-0 grid-cols-[minmax(0,1fr)_120px_120px_170px] items-center gap-x-4 gap-y-2 px-5 @max-[760px]/page:grid-cols-[minmax(0,1fr)_110px_110px] @max-[420px]/page:grid-cols-2";

function PriceRowView({ row }: { row: PriceRow }) {
  const { workspace } = useActiveWorkspace();
  const set = useSetModelPrice(workspace.id);
  const remove = useRemoveModelPrice(workspace.id);
  const savedInput = priceInputText(row.price?.inputUsdPerMTok);
  const savedOutput = priceInputText(row.price?.outputUsdPerMTok);
  const [input, setInput] = useState(savedInput);
  const [output, setOutput] = useState(savedOutput);
  const [error, setError] = useState<string | null>(null);
  const [known, setKnown] = useState({ input: savedInput, output: savedOutput });
  // A refetch replaces untouched fields.
  if (known.input !== savedInput || known.output !== savedOutput) {
    setKnown({ input: savedInput, output: savedOutput });
    if (input === known.input) setInput(savedInput);
    if (output === known.output) setOutput(savedOutput);
  }
  const unpriced = !row.price;
  const { typed, there } = useSaveOnLeave(() => void commit());
  const refused = (message: string) => (there.current ? setError(message) : sayUnsaved(message));

  async function commit() {
    typed.current = false;
    if (!input.trim() && !output.trim()) {
      setError(null);
      if (row.price) {
        try {
          await remove.mutateAsync(row.price.id);
          toast.success(`Removed ${row.model}'s price`);
        } catch (caught) {
          refused(messageOf(caught) ?? "Couldn't remove the price.");
        }
      }
      return;
    }
    const inputUsd = parsePriceInput(input);
    const outputUsd = parsePriceInput(output);
    if (input.trim() && inputUsd === null) return setError("Type a price from 0 to 1,000 dollars.");
    if (output.trim() && outputUsd === null) return setError("Type a price from 0 to 1,000 dollars.");
    // Both prices go together; wait for the other one.
    if (inputUsd === null || outputUsd === null) return setError(null);
    if (row.price && inputUsd === row.price.inputUsdPerMTok && outputUsd === row.price.outputUsdPerMTok) return setError(null);
    try {
      await set.mutateAsync({ provider: "openai-compatible", model: row.model, inputUsdPerMTok: inputUsd, outputUsdPerMTok: outputUsd });
      setError(null);
    } catch (caught) {
      refused(isApiError(caught) ? caught.message : (messageOf(caught) ?? "Couldn't save the price."));
    }
  }

  const field = (value: string, onChange: (next: string) => void, which: "input" | "output") => (
    <InputGroup>
      <InputGroupAddon>$</InputGroupAddon>
      <InputGroupInput
        aria-label={`${row.model}: ${which} price per million tokens`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          typed.current = true;
          onChange(event.target.value);
          if (error) setError(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (composing(event.nativeEvent)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            typed.current = false;
            setInput(savedInput);
            setOutput(savedOutput);
            setError(null);
          }
        }}
        className="tabular-nums"
      />
    </InputGroup>
  );

  const words = `${unpriced ? "No price" : "Priced"}${row.tokens > 0 ? ` · ${compactTokens(row.tokens)} tokens` : unpriced ? "" : " · no runs yet"}`;
  return (
    <div role="row" onPointerEnter={showCutText} className={cn(PRICE_COLUMNS, "min-h-12 border-b border-border py-2 text-sm last:border-b-0")}>
      <span role="cell" className="flex min-w-0 items-center gap-2.5 @max-[420px]/page:col-span-full">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-chip text-chip-foreground">
          <HugeiconsIcon icon={ServerStack01Icon} strokeWidth={2} aria-hidden className="size-3" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span {...CUT} className="truncate font-medium">
            {row.model}
          </span>
          <span {...CUT} className="truncate text-xs text-muted-foreground">
            {row.source}
          </span>
          <NarrowLine under={760}>{words}</NarrowLine>
        </span>
      </span>
      <span role="cell">{field(input, setInput, "input")}</span>
      <span role="cell">{field(output, setOutput, "output")}</span>
      <span role="cell" className={cn("flex min-w-0 items-center gap-1.5 text-xs @max-[760px]/page:hidden", !unpriced && "text-muted-foreground")}>
        <HugeiconsIcon icon={unpriced ? Alert02Icon : Tick02Icon} strokeWidth={2} aria-hidden className={cn("size-3.25 shrink-0", !unpriced && "text-success")} />
        <span {...CUT} className="truncate">
          {words}
        </span>
      </span>
      {error ? <FieldError className="col-span-full text-right">{error}</FieldError> : null}
    </div>
  );
}

type Target = { key: string; label: string; input: Omit<SetBudgetInput, "limitCents"> };

/** Add budget (⌘↵): the workspace, a team or a person without one, and its monthly limit. */
function AddBudgetDialog({
  open,
  only,
  budgets,
  onClose,
}: {
  open: boolean;
  only: "person" | null;
  budgets: readonly Budget[];
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <AddBudgetContent only={only} budgets={budgets} onClose={onClose} /> : null}
    </Dialog>
  );
}

function AddBudgetContent({ only, budgets, onClose }: { only: "person" | null; budgets: readonly Budget[]; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(settingsTeamsQuery(workspace.id));
  const members = useQuery(settingsMembersQuery(workspace.id));
  const set = useSetBudget(workspace.id);
  const teamTaken = new Set(budgets.filter((budget) => budget.scope === "team" && budget.team).map((budget) => budget.team!.id));
  const targets: { group: string; items: Target[] }[] = [];
  if (!only && !budgets.some((budget) => budget.scope === "workspace")) {
    targets.push({ group: "Workspace", items: [{ key: "workspace", label: workspace.name, input: { scope: "workspace" } }] });
  }
  if (!only) {
    const items = (teams.data ?? [])
      .filter((team) => !teamTaken.has(team.id))
      .map((team) => ({ key: `team:${team.id}`, label: team.name, input: { scope: "team" as const, teamId: team.id } }));
    if (items.length) targets.push({ group: "Teams", items });
  }
  const people = peopleWithoutBudget<SettingsMember>(members.data ?? [], [...budgets]).map((member) => ({
    key: `person:${member.userId}`,
    label: member.name || member.email,
    input: { scope: "person" as const, userId: member.userId },
  }));
  if (people.length) targets.push({ group: "People", items: people });
  const all = targets.flatMap((group) => group.items);

  const [target, setTarget] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [errors, setErrors] = useState<{ target?: string; amount?: string; form?: string }>({});
  const chosen = all.find((item) => item.key === (target ?? all[0]?.key)) ?? null;

  async function submit() {
    if (!chosen) return setErrors({ target: "Everyone already has a budget." });
    const parsed = parseBudgetInput(amount);
    if (parsed.kind !== "set") return setErrors({ amount: parsed.kind === "invalid" ? parsed.message : "Type the monthly limit, such as 500." });
    try {
      await set.mutateAsync({ ...chosen.input, limitCents: parsed.cents });
      toast.success(chosen.input.scope === "workspace" ? "Workspace budget set" : `${chosen.label}'s budget set`);
      onClose();
    } catch (error) {
      setErrors({ form: messageOf(error) ?? "Couldn't set the budget." });
    }
  }

  return (
    <DialogContent className="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>{only === "person" ? "Add a person's budget" : "Add budget"}</DialogTitle>
        <DialogDescription>A monthly limit in US dollars. It resets on the 1st, and runs it charges stop when it is spent.</DialogDescription>
      </DialogHeader>
      <form
        id="add-budget-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <Field data-invalid={errors.target ? true : undefined}>
          <FieldLabel id="add-budget-for">For</FieldLabel>
          {all.length ? (
            <Select
              value={chosen?.key ?? null}
              onValueChange={(value) => setTarget(String(value))}
              items={Object.fromEntries(all.map((item) => [item.key, item.label]))}
            >
              <SelectTrigger aria-labelledby="add-budget-for" className="w-full">
                <SelectValue>{(key: string) => <span className="truncate">{all.find((item) => item.key === key)?.label}</span>}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {targets.map((group) => (
                  <SelectGroup key={group.group}>
                    <SelectLabel>{group.group}</SelectLabel>
                    {group.items.map((item) => (
                      <SelectItem key={item.key} value={item.key}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-muted-foreground">
              {teams.isError || members.isError
                ? "Team folders and people didn't load. Close this and try again."
                : teams.isPending || members.isPending
                  ? "Loading"
                  : "Every team and person has a budget already."}
            </p>
          )}
          <FieldError>{errors.target}</FieldError>
        </Field>
        <Field data-invalid={errors.amount ? true : undefined}>
          <FieldLabel htmlFor="add-budget-amount">Monthly limit</FieldLabel>
          <InputGroup size="lg">
            <InputGroupAddon>$</InputGroupAddon>
            <InputGroupInput
              id="add-budget-amount"
              autoFocus
              inputMode="decimal"
              autoComplete="off"
              placeholder="500"
              value={amount}
              aria-invalid={errors.amount ? true : undefined}
              onChange={(event) => {
                setAmount(event.target.value);
                if (errors.amount || errors.form) setErrors({});
              }}
              className="tabular-nums"
            />
            <InputGroupAddon align="end" className="text-xs">
              a month
            </InputGroupAddon>
          </InputGroup>
          <FieldError>{errors.amount}</FieldError>
        </Field>
        {errors.form ? <FieldError>{errors.form}</FieldError> : null}
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="add-budget-form" shortcut="mod+enter" loading={set.isPending} disabled={!all.length}>
          Add budget
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
