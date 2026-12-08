import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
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
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  Cancel01Icon,
  HugeiconsIcon,
  InboxIcon,
  InformationCircleIcon,
  LockIcon,
  PlusSignIcon,
  ServerStack01Icon,
  Tick02Icon,
  Wallet01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import type { WorkspaceRole } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { teamIconFor } from "@/lib/teams/team-icons";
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
import { EmptyBox, LoadError, PersonAvatar, RowMenuButton, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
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
        <div className="flex items-center gap-3">
          {saved ? (
            <span className="flex items-center gap-1.25 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
              {saved}
            </span>
          ) : null}
          {manager ? (
            <Button shortcut="mod+enter" onClick={() => setAdding("any")} disabled={!budgets.isSuccess}>
              <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} data-icon="inline-start" />
              Add budget
            </Button>
          ) : null}
        </div>
      }
    >
      <HowCharged workspaceName={workspace.name} />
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
            <EmptyBox icon={Wallet01Icon}>No monthly budget charges your runs. Each run still stops at its own spending limit.</EmptyBox>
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
function HowCharged({ workspaceName }: { workspaceName: string }) {
  const chip = (mark: ReactNode, label: string) => (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-sm border border-border bg-background pr-2 pl-1 text-xs">
      {mark}
      {label}
    </span>
  );
  return (
    <section aria-label="How a run is charged" className="flex items-center gap-5 rounded-xl border border-border bg-sidebar px-4 py-3.5">
      <div aria-hidden className="flex shrink-0 items-center max-md:hidden">
        <span className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-background pr-2 pl-1 text-xs font-medium">
          <AgentLogo agent={{ id: "otterflo" }} size={18} builtInMark="sparkle" />
          One run
        </span>
        <svg width="40" height="84" viewBox="0 0 40 84" className="shrink-0">
          <path
            d="M0 42H12C16 42 18 40 18 36V16C18 12 20 10 24 10H40M18 42H40M18 48V68C18 72 20 74 24 74H40"
            fill="none"
            strokeWidth="1.25"
            className="stroke-border-focus"
          />
        </svg>
        <span className="flex flex-col gap-1.5">
          {chip(<span className="flex size-4 items-center justify-center rounded-full bg-muted text-[7px] leading-2 font-semibold">You</span>, "Who asked")}
          {chip(<TeamSquare color="indigo" size={16} />, "Team that owns the folder")}
          {chip(
            <span className="flex size-4 items-center justify-center rounded-[4px] bg-primary text-[9px] leading-2.5 font-bold text-primary-foreground">
              {workspaceName.charAt(0).toUpperCase()}
            </span>,
            workspaceName,
          )}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1 md:pl-2">
        <h2 className="text-sm font-semibold">Every run counts three times</h2>
        <p className="text-xs leading-[17px] text-muted-foreground">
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
      <div className="flex flex-col rounded-xl border border-border">
        <BudgetRow label="Monthly budget" description={spentLine(budget, month)}>
          {manager ? (
            <MoneyField
              cents={budget?.limitCents ?? null}
              label={`${workspace.name}'s monthly budget`}
              suffix="a month"
              onSave={(limitCents) => saver.save({ scope: "workspace", limitCents })}
              onClear={budget ? () => saver.clear(budget) : undefined}
              className="w-75"
            />
          ) : (
            <ReadOnlyAmount budget={budget!} />
          )}
        </BudgetRow>
        {manager ? (
          <BudgetRow label="Owners" description="Get the alerts and can raise it">
            <span className="flex h-7 w-75 min-w-0 items-center gap-1.5 text-sm">
              {owners[0] ? <PersonAvatar name={owners[0].name || owners[0].email} image={owners[0].image} size={20} /> : null}
              <span className="truncate">{owners.length ? owners.map((owner) => owner.name || owner.email).join(", ") : "The workspace's owners and admins"}</span>
            </span>
          </BudgetRow>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function BudgetRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-13 shrink-0 items-center gap-3 border-b border-border px-3.5 py-1.5 last:border-b-0">
      <div className="flex min-w-0 grow flex-col gap-px">
        <span className="text-sm">{label}</span>
        {description ? <span className="truncate text-xs text-muted-foreground">{description}</span> : null}
      </div>
      <div className="flex shrink-0 flex-col items-end">{children}</div>
    </div>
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

/** A budget's month: what was spent, colored by its level, and its gauge. */
function MonthCell({ budget, className }: { budget: Budget | null; className?: string }) {
  if (!budget) return <span className={cn("shrink-0 text-right text-xs text-muted-foreground", className)}>No budget</span>;
  const limit = monthLimit(budget);
  const level = budgetLevel(budget.spentCents, limit, budget.heldCents);
  return (
    <span className={cn("flex shrink-0 items-center justify-end gap-1.5", className)} title={`${percentOf(budget.spentCents, limit)}% of ${formatCents(limit, { whole: true })}`}>
      <span className={cn("text-xs tabular-nums", levelText(level), level === "warning" && "font-medium")}>{formatCents(budget.spentCents)}</span>
      <BudgetGauge percent={percentOf(budget.spentCents, limit)} level={level} />
    </span>
  );
}

/** "+$100": what was raised for this month, at the end of a budget's field. */
function RaisedSuffix({ budget, month }: { budget: Budget | null; month: string }) {
  if (!budget || budget.raisedCents <= 0) return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default text-warning tabular-nums" />}>+{formatCents(budget.raisedCents, { whole: true })}</TooltipTrigger>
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
    <SettingsSection title="Teams" count={shown.length || undefined}>
      {teams.isPending && manager ? (
        <SkeletonRows rows={3} height="h-11" />
      ) : (
        <div role="table" aria-label="Team budgets" className="flex flex-col rounded-xl border border-border">
          <div role="row" className="flex h-8 shrink-0 items-center gap-4 border-b border-border px-3.5 text-xs font-medium text-muted-foreground">
            <span role="columnheader" className="grow">
              Team
            </span>
            <span role="columnheader" className="w-37.5 shrink-0">
              Monthly budget
            </span>
            <span role="columnheader" className="w-32.5 shrink-0 text-right">
              {monthLabel(month)}
            </span>
            <span className="w-6 shrink-0" />
          </div>
          {shown.map(({ id, name, team, budget }) => (
            <div key={id} role="row" className="flex min-h-11 shrink-0 items-center gap-4 border-b border-border px-3.5 py-1.5 last:border-b-0">
              <span role="cell" className="flex min-w-0 grow items-center gap-2.5">
                <TeamSquare color={team?.color} icon={teamIconFor(team)} size={20} />
                <span className="truncate text-sm font-medium">{name}</span>
              </span>
              <span role="cell" className="w-37.5 shrink-0">
                {manager ? (
                  <MoneyField
                    cents={budget?.limitCents ?? null}
                    label={`${name}'s monthly budget`}
                    suffix={<RaisedSuffix budget={budget} month={month} />}
                    onSave={(limitCents) => saver.save({ scope: "team", teamId: id, limitCents })}
                    onClear={budget ? () => saver.clear(budget) : undefined}
                  />
                ) : (
                  <ReadOnlyAmount budget={budget!} />
                )}
              </span>
              <MonthCell budget={budget} className="w-32.5" />
              <span className="flex w-6 shrink-0 justify-center">
                {manager && budget ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<RowMenuButton label={`More for ${name}`} />} />
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem
                        onClick={() => void saver.clear(budget).catch((error: unknown) => toast.error("Couldn't remove it", { description: messageOf(error) }))}
                      >
                        Remove budget
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      )}
    </SettingsSection>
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
  const without = total !== null ? total - people.length : null;
  return (
    <section aria-label="People" className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline gap-2 px-1">
        <h2 className="text-sm font-semibold">People</h2>
        {manager && total !== null ? (
          <span className="truncate text-xs text-muted-foreground">
            {people.length} of {total} {people.length === 1 ? "has a" : "have their own"} budget{people.length === 1 ? " of their own" : ""}
          </span>
        ) : null}
        <span className="grow" />
        {manager ? (
          <button type="button" onClick={onAdd} className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
            Add a person
          </button>
        ) : null}
      </div>
      <div className="flex flex-col rounded-xl border border-border">
        {people.map((budget) => {
          const person = budget.person!;
          const member = roles.get(person.userId);
          return (
            <div key={budget.id} className="flex min-h-11 shrink-0 items-center gap-4 border-b border-border px-3.5 py-1.5">
              <span className="flex min-w-0 grow items-center gap-2.5">
                <PersonAvatar name={person.name} image={member?.image} size={20} />
                <span className="truncate text-sm">{person.userId === me.user.id ? `${person.name} (you)` : person.name}</span>
                {member ? <span className="shrink-0 text-xs text-muted-foreground">{ROLE_OPTIONS[member.role].label}</span> : null}
              </span>
              <span className="w-37.5 shrink-0">
                {manager ? (
                  <MoneyField
                    cents={budget.limitCents}
                    label={`${person.name}'s monthly budget`}
                    suffix={<RaisedSuffix budget={budget} month={month} />}
                    onSave={(limitCents) => saver.save({ scope: "person", userId: person.userId, limitCents })}
                    onClear={() => saver.clear(budget)}
                  />
                ) : (
                  <ReadOnlyAmount budget={budget} />
                )}
              </span>
              <MonthCell budget={budget} className="w-32.5" />
              <span className="flex w-6 shrink-0 justify-center">
                {manager ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${person.name}'s budget`}
                          onClick={() => void saver.clear(budget).catch((error: unknown) => toast.error("Couldn't remove it", { description: messageOf(error) }))}
                        />
                      }
                    >
                      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                    </TooltipTrigger>
                    <TooltipContent>Remove budget</TooltipContent>
                  </Tooltip>
                ) : null}
              </span>
            </div>
          );
        })}
        {manager ? (
          <div className={cn("flex h-10 shrink-0 items-center gap-2.5 bg-sidebar px-3.5", people.length ? "rounded-b-xl" : "rounded-xl")}>
            {without ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus text-[8px] leading-2.5 font-semibold text-muted-foreground">
                +{without}
              </span>
            ) : null}
            <span className="truncate text-xs text-muted-foreground">
              {people.length
                ? "Everyone else has no budget of their own. Their team's and the workspace's still apply."
                : "Nobody has a budget of their own. Their team's and the workspace's still apply."}
            </span>
          </div>
        ) : null}
      </div>
    </section>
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
    update.mutate(
      { runBudgetCaps: capChange(capRole, cents, defaultMax) },
      {
        onSuccess: () => toast.success(`${ROLE_TITLES[capRole]}' cap saved`),
        onError: (error) => toast.error("Couldn't save the cap", { description: error.message }),
      },
    );
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <SettingsSection title="Single-run caps" aside="by role" className="min-w-0">
        <div className="flex flex-col rounded-xl border border-border">
          {settings.isPending ? (
            <SkeletonRows rows={3} />
          ) : settings.isError || !caps ? (
            <p className="px-3.5 py-3 text-xs text-destructive">{settings.error?.message ?? "The caps didn't load."}</p>
          ) : (
            CAP_ROLES.map((capRole) => {
              const note = capNote(capRole, caps, defaultMax);
              const labelId = `cap-${capRole}`;
              return (
                <div key={capRole} className="flex min-h-12 shrink-0 items-center gap-3 border-b border-border px-3.5 py-1.5 last:border-b-0">
                  <div className="flex min-w-0 grow flex-col gap-px">
                    <span id={labelId} className="text-sm">
                      {ROLE_TITLES[capRole]}
                    </span>
                    {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
                  </div>
                  {owner ? (
                    <Select
                      value={String(caps[capRole])}
                      disabled={update.isPending}
                      onValueChange={(value) => {
                        const cents = Number(value);
                        if (Number.isInteger(cents) && cents !== caps[capRole]) save(capRole, cents);
                      }}
                      items={Object.fromEntries(capOptions(caps[capRole]).map((cents) => [String(cents), `${formatCents(cents, { whole: true })} a run`]))}
                    >
                      <SelectTrigger aria-labelledby={labelId} className="w-42.5">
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
                </div>
              );
            })
          )}
        </div>
        <p className="flex items-center gap-1.5 px-1 pt-0.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0" />
          {owner ? "The most one run may spend, by the role of who it acts for." : "Only owners change the caps."}
        </p>
      </SettingsSection>
      <SettingsSection title="Alerts" aside="every budget" className="min-w-0">
        <div className="flex flex-col rounded-xl border border-border">
          <div className="flex flex-col gap-2.5 border-b border-border px-3.5 pt-3.5 pb-3">
            <div aria-hidden className="relative h-6.5 shrink-0">
              <span className="absolute top-4 left-0 h-1.5 w-full rounded-[3px] bg-accent" />
              <span className="absolute top-4 left-0 h-1.5 w-[80%] rounded-l-[3px] bg-primary" />
              <span className="absolute top-4 left-[80%] h-1.5 w-[20%] rounded-r-[3px] bg-warning" />
              <span className="absolute top-0 left-[80%] -translate-x-1/2 text-2xs font-medium text-warning">80%</span>
              <span className="absolute top-0 right-0 text-2xs font-medium text-destructive">100%</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="flex h-6 items-center rounded-sm border border-border bg-muted px-2 text-xs font-medium">80%</span>
              <span className="flex h-6 items-center gap-1 rounded-sm border border-border bg-muted px-2 text-xs font-medium">
                <HugeiconsIcon icon={LockIcon} strokeWidth={2.25} aria-hidden className="size-2.75 text-muted-foreground" />
                100%
              </span>
            </div>
          </div>
          <div className="flex h-11 shrink-0 items-center gap-3 px-3.5">
            <span className="grow text-sm">Who hears</span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              Owners and admins, in the Inbox
            </span>
          </div>
        </div>
        <p className="flex items-center gap-1.5 px-1 pt-0.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0" />
          Each level comes once a month; raising a budget lets it come again.
        </p>
      </SettingsSection>
    </div>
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
  const ready = rows !== null;

  // "Set a price" on Usage links here (#prices).
  useEffect(() => {
    if (ready && location.hash === "prices") ref.current?.scrollIntoView({ block: "start" });
  }, [ready, location.hash]);

  if (rows && rows.length === 0) return null;
  return (
    <section ref={ref} id="prices" aria-label="Prices for custom models" className="flex min-w-0 scroll-mt-6 flex-col gap-2">
      <div className="flex items-baseline gap-2 pl-1">
        <h2 className="text-sm font-semibold">Prices for custom models</h2>
        <span className="text-xs text-muted-foreground">US dollars per million tokens</span>
      </div>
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
        <div role="table" aria-label="Model prices" className="flex flex-col rounded-xl border border-border">
          <div role="row" className="flex h-8 shrink-0 items-center gap-4 border-b border-border px-3.5 text-xs font-medium text-muted-foreground">
            <span role="columnheader" className="grow">
              Model
            </span>
            <span role="columnheader" className="w-30 shrink-0">
              Input
            </span>
            <span role="columnheader" className="w-30 shrink-0">
              Output
            </span>
            <span role="columnheader" className="w-47.5 shrink-0 max-md:hidden">
              {monthLabel(month)}
            </span>
          </div>
          {rows.map((row) => (
            <PriceRowView key={row.model} row={row} />
          ))}
        </div>
      )}
      <p className="flex items-start gap-1.5 px-1 pt-0.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.25 shrink-0" />
        Until a model has a price, runs on it can't start while a budget charges them; without one they count tokens and $0. Models from
        the catalog are priced for you.
      </p>
    </section>
  );
}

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

  async function commit() {
    if (!input.trim() && !output.trim()) {
      setError(null);
      if (row.price) {
        try {
          await remove.mutateAsync(row.price.id);
          toast.success(`Removed ${row.model}'s price`);
        } catch (caught) {
          setError(messageOf(caught) ?? "Couldn't remove the price.");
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
      setError(isApiError(caught) ? caught.message : (messageOf(caught) ?? "Couldn't save the price."));
    }
  }

  const field = (value: string, onChange: (next: string) => void, which: "input" | "output") => (
    <InputGroup className={cn("w-30 bg-background", unpriced && !value && "border-warning")}>
      <InputGroupAddon>$</InputGroupAddon>
      <InputGroupInput
        aria-label={`${row.model}: ${which} price per million tokens`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          if (error) setError(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            setInput(savedInput);
            setOutput(savedOutput);
            setError(null);
          }
        }}
        className="tabular-nums"
      />
    </InputGroup>
  );

  return (
    <div role="row" className={cn("flex min-h-12 shrink-0 flex-col justify-center border-b border-border px-3.5 py-1.5 last:border-b-0", unpriced && row.tokens > 0 && "bg-warning/6")}>
      <div className="flex items-center gap-4">
        <span role="cell" className="flex min-w-0 grow items-center gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-border bg-muted">
            <HugeiconsIcon icon={ServerStack01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </span>
          <span className="flex min-w-0 flex-col gap-px">
            <span className="truncate text-sm font-medium">{row.model}</span>
            <span className="truncate text-xs text-muted-foreground">{row.source}</span>
          </span>
        </span>
        <span role="cell" className="shrink-0">
          {field(input, setInput, "input")}
        </span>
        <span role="cell" className="shrink-0">
          {field(output, setOutput, "output")}
        </span>
        <span role="cell" className="flex w-47.5 shrink-0 items-center gap-1.5 text-xs max-md:hidden">
          {unpriced ? (
            <>
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.25 text-warning" />
              <span className="truncate text-warning">{row.tokens > 0 ? `No price · ${compactTokens(row.tokens)} tokens` : "No price"}</span>
            </>
          ) : (
            <>
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.25 text-success" />
              <span className="truncate text-muted-foreground">{row.tokens > 0 ? `Priced · ${compactTokens(row.tokens)} tokens` : "Priced · no runs yet"}</span>
            </>
          )}
        </span>
      </div>
      {error ? <FieldError className="pt-1 text-right">{error}</FieldError> : null}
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
                <SelectValue />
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
            <p className="text-sm text-muted-foreground">{teams.isPending || members.isPending ? "Loading" : "Every team and person has a budget already."}</p>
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
