import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd, ShortcutScope } from "@otterflo/ui/components/kbd";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import {
  Add01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  CheckmarkSquare02Icon,
  FilterHorizontalIcon,
  FlashIcon,
  FolderOpenIcon,
  HugeiconsIcon,
  InboxIcon,
  Login03Icon,
  PauseCircleIcon,
  SunriseIcon,
  WebhookIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace, initials } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { firstName } from "@/features/chats/format";
import { Breadcrumb, EmptyState, PageHeader, TaskTeamSquare, useNow, useTaskTeams, type TaskTeam } from "@/features/tasks/task-bits";
import type { Run } from "@/features/tasks/types";
import { errorText } from "./api";
import { CombineOffers } from "./combine-dialog";
import { ActionLabel, OwnerMark, Outcome, RunsToday, StateMark, TriggerSummary, TRIGGER_ICONS } from "./bits";
import {
  canTakeOver,
  filterCount,
  filterRoutines,
  lastRunOutcome,
  nextRunLabel,
  NO_FILTER,
  pausedText,
  routineGroups,
  type RoutineFilter,
} from "./display";
import { templates } from "./form";
import type { TemplateId } from "./paths";
import type { Routine, Trigger } from "./types";
import { useActiveRoutineRuns, useLastRuns, useRoutines } from "./use-routines";

/*
 * The Routines lists (W48): the person's own across teams ("Yours"), every paused one, and each
 * team folder's, its projects' included. Active ones first, then paused, each row with its
 * triggers, action, next and last run, today's runs against the daily limit, and its owner. A
 * team folder with none shows how routines work and three to start from.
 */

type Scope = { kind: "yours" } | { kind: "paused" } | { kind: "team"; team: TaskTeam | undefined; teamId: string };

/** "New routine", its C in a tooltip. The C key itself is bound once, by the Routines layout (./activity.tsx). */
export function NewRoutineButton({ teamId, label = "New routine", variant = "default" }: { teamId?: string; label?: string; variant?: "default" | "outline" }) {
  return (
    <KeyTooltip keys="c">
      <Link {...at.newRoutine()} search={teamId ? { team: teamId } : {}} aria-keyshortcuts="C" className={cn(buttonVariants({ variant }))}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
        {label}
      </Link>
    </KeyTooltip>
  );
}

export function YourRoutinesPage() {
  return <RoutinesList scope={{ kind: "yours" }} />;
}

export function PausedRoutinesPage() {
  return <RoutinesList scope={{ kind: "paused" }} />;
}

export function TeamRoutinesPage() {
  const params = useParams({ strict: false }) as { team: string };
  const teamId = idFromSlug(params.team) ?? "";
  const { byId, loading } = useTaskTeams();
  const team = byId.get(teamId);
  useCanonicalAddress(team ? at.teamRoutines(team) : null, team ? params.team === namedParam(team) : true);
  if (!team && !loading) {
    return <EmptyState title="This team folder isn't here" note="It may have been removed, or you can't open it." />;
  }
  return <RoutinesList scope={{ kind: "team", team, teamId }} />;
}

function RoutinesList({ scope }: { scope: Scope }) {
  const { me } = useActiveWorkspace();
  const routines = useRoutines();
  const [filter, setFilter] = useState<RoutineFilter>(NO_FILTER);
  const inScope = useMemo(() => {
    const all = routines.data ?? [];
    if (scope.kind === "yours") return all.filter((routine) => routine.owner.userId === me.user.id);
    if (scope.kind === "paused") return all.filter((routine) => routine.state === "paused");
    return all.filter((routine) => routine.folder.teamId === scope.teamId);
  }, [routines.data, scope, me.user.id]);
  const shown = useMemo(() => filterRoutines(inScope, filter, me.user.id), [inScope, filter, me.user.id]);
  const runsToday = inScope.reduce((sum, routine) => sum + routine.runsToday, 0);
  const teamId = scope.kind === "team" ? scope.teamId : undefined;

  const crumbs =
    scope.kind === "team" ? [{ label: scope.team?.name ?? "Team" }, { label: "Routines" }] : [{ label: "Routines" }, { label: scope.kind === "yours" ? "Yours" : "Paused" }];

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageHeader
        actions={
          <>
            {inScope.length > 0 ? (
              <span className="mr-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                <HugeiconsIcon icon={FlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                <span>
                  <span className="font-medium text-foreground tabular-nums">{runsToday}</span> {runsToday === 1 ? "run" : "runs"} today
                </span>
              </span>
            ) : null}
            <RoutineFilterMenu filter={filter} onChange={setFilter} />
            <NewRoutineButton teamId={teamId} />
          </>
        }
      >
        <Breadcrumb team={scope.kind === "team" ? scope.team : null} crumbs={crumbs} />
      </PageHeader>
      {routines.isError ? (
        <EmptyState title="Can't show routines" note={errorText(routines.error)} />
      ) : routines.isPending ? (
        <ListSkeleton />
      ) : inScope.length === 0 ? (
        scope.kind === "paused" ? (
          <EmptyState
            icon={<HugeiconsIcon icon={PauseCircleIcon} strokeWidth={1.5} className="size-[18px]" />}
            title="Nothing is paused"
            note="Routines pause after three failed runs in a row, when their owner leaves, or when someone pauses them."
          />
        ) : (
          <StartHere folder={scope.kind === "team" ? (scope.team ?? null) : null} />
        )
      ) : shown.length === 0 ? (
        <EmptyState title="No routines match this filter" action={<Button variant="outline" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>} />
      ) : (
        <>
          {/* Copies that differ only by their folder can become one routine with lanes (contracts/routines.md, "Combining copies"). */}
          <CombineOffers routineIds={new Set(inScope.map((routine) => routine.id))} />
          <RoutineTable routines={shown} crossTeam={scope.kind !== "team"} />
        </>
      )}
    </ShortcutScope>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label="Loading routines">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex h-9 items-center gap-3 border-b border-border px-4">
          <span className="size-3.5 animate-pulse rounded-full bg-muted" />
          <span className="h-3 w-48 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

// The table ---------------------------------------------------------------------------------

function RoutineTable({ routines, crossTeam }: { routines: readonly Routine[]; crossTeam: boolean }) {
  const groups = routineGroups(routines);
  const active = useActiveRoutineRuns();
  const lastRuns = useLastRuns(routines);
  const now = useNow(15_000);
  return (
    <div role="table" aria-label="Routines" className="min-h-0 flex-1 overflow-y-auto">
      <div role="row" className="sticky top-0 z-10 flex h-7.5 items-center gap-3 border-b border-border bg-background px-4 text-xs font-medium text-muted-foreground">
        <span className="w-4 shrink-0" />
        <span role="columnheader" className="min-w-0 flex-1">
          Name
        </span>
        <span role="columnheader" className="w-50 shrink-0">
          Triggers
        </span>
        <span role="columnheader" className="hidden w-21 shrink-0 lg:block">
          Action
        </span>
        <span role="columnheader" className="w-24 shrink-0">
          Next run
        </span>
        <span role="columnheader" className="hidden w-37.5 shrink-0 md:block">
          Last run
        </span>
        <span role="columnheader" className="w-19 shrink-0">
          Runs today
        </span>
        <span className="w-5 shrink-0" />
      </div>
      {groups.active.length ? (
        <Group label="Active" count={groups.active.length} state="active">
          {groups.active.map((routine) => (
            <RoutineRow key={routine.id} routine={routine} run={active.get(routine.id) ?? lastRuns.get(routine.lastFiring?.runId ?? "") ?? null} crossTeam={crossTeam} now={now} />
          ))}
        </Group>
      ) : null}
      {groups.paused.length ? (
        <Group label="Paused" count={groups.paused.length} state="paused">
          {groups.paused.map((routine) => (
            <RoutineRow key={routine.id} routine={routine} run={active.get(routine.id) ?? lastRuns.get(routine.lastFiring?.runId ?? "") ?? null} crossTeam={crossTeam} now={now} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}

function Group({ label, count, state, children }: { label: string; count: number; state: Routine["state"]; children: ReactNode }) {
  return (
    <div role="rowgroup" aria-label={label}>
      <div className="flex h-8 items-center gap-2 border-b border-border bg-sidebar pr-3 pl-4">
        <StateMark state={state} />
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      </div>
      {children}
    </div>
  );
}

function RoutineRow({ routine, run, crossTeam, now }: { routine: Routine; run: Run | null; crossTeam: boolean; now: Date }) {
  const navigate = useNavigate();
  const { me, workspace } = useActiveWorkspace();
  const { byId } = useTaskTeams();
  const last = lastRunOutcome(routine.lastFiring, run && (run.routineId === routine.id || run.id === routine.lastFiring?.runId) ? run : null, now);
  const running = last.running;
  const paused = routine.state === "paused";
  const ownerLeft = routine.pausedReason === "owner_left";
  const team = byId.get(routine.folder.teamId);
  const open = () => void navigate(at.routine(routine));

  return (
    <div
      role="row"
      onClick={open}
      className="group/row flex h-9 cursor-default items-center gap-3 border-b border-border px-4 hover:bg-muted/60"
    >
      <span role="cell" className="flex w-4 shrink-0 justify-center">
        <StateMark state={routine.state} running={running} />
      </span>
      <span role="cell" className="flex min-w-0 flex-1 items-center gap-2">
        <Link {...at.routine(routine)} onClick={(event) => event.stopPropagation()} className="shrink-0 truncate text-sm font-medium text-foreground outline-none hover:underline focus-visible:underline">
          {routine.name}
        </Link>
        {routine.lanes.length ? <LanesChip routine={routine} byId={byId} /> : null}
        {running && run ? (
          <span
            className={cn(
              "flex h-4.5 min-w-0 shrink items-center gap-1.25 rounded-sm pr-1.5 pl-1",
              // A run waiting for the person keeps its sea; its words turn amber.
              run.status === "waiting_approval" ? "bg-warning/10 text-warning" : "bg-tint text-tint-foreground",
            )}
          >
            <HalftoneSea state="working" size="glyph" />
            <span className="truncate text-2xs font-medium">
              {run.agent.name} for {firstName(routine.owner.name)}
              {run.taskId ? ` · ${run.taskId}` : ""}
            </span>
          </span>
        ) : paused && routine.pausedReason === "combined" ? (
          <span className="flex h-4.5 min-w-0 shrink items-center gap-1.25 rounded-sm bg-muted pr-1.5 pl-1.25 text-muted-foreground">
            <HugeiconsIcon icon={PauseCircleIcon} strokeWidth={2.25} aria-hidden className="size-[11px] shrink-0" />
            <span className="truncate text-2xs font-medium">{routine.combinedInto?.name ? `Combined into ${routine.combinedInto.name}` : "Combined"}</span>
          </span>
        ) : paused && routine.pausedReason === "failures" ? (
          <Chip tone="destructive" icon={Cancel01Icon}>
            {pausedText(routine, { userId: me.user.id }, workspace.name).chip}
          </Chip>
        ) : paused && routine.pausedReason && routine.pausedReason !== "manual" ? (
          <Chip tone="warning" icon={ownerLeft ? Login03Icon : PauseCircleIcon}>
            {pausedText(routine, { userId: me.user.id }, workspace.name).chip}
          </Chip>
        ) : routine.description ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{routine.description}</span>
        ) : null}
        {ownerLeft && canTakeOver(routine, { userId: me.user.id, role: workspace.role }) ? (
          <Link {...at.routine(routine)} onClick={(event) => event.stopPropagation()} className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
            Take over
          </Link>
        ) : null}
        {crossTeam && team ? <span className="ml-auto hidden shrink-0 text-xs text-muted-foreground xl:block">{team.name}</span> : null}
      </span>
      <span role="cell" className="w-50 shrink-0">
        <TriggerSummary triggers={routine.triggers} muted={paused} />
      </span>
      <span role="cell" className="hidden w-21 shrink-0 lg:block">
        <ActionLabel kind={routine.action.kind} />
      </span>
      <span role="cell" className={cn("w-24 shrink-0 truncate text-xs", paused || !routine.nextRunAt ? "text-muted-foreground" : "text-foreground")}>
        {nextRunLabel(routine, now)}
      </span>
      <span role="cell" className="hidden w-37.5 shrink-0 md:block">
        <Outcome tone={last.tone} label={last.label} />
      </span>
      <span role="cell" className="w-19 shrink-0">
        <RunsToday runsToday={routine.runsToday} max={routine.limits.maxRunsPerDay} />
      </span>
      <span role="cell" className="flex w-5 shrink-0 justify-center">
        <OwnerMark owner={routine.owner} left={ownerLeft} />
      </span>
    </div>
  );
}

/** W141's "3 clients": the lanes' folders as stacked squares, and how many. */
function LanesChip({ routine, byId }: { routine: Routine; byId: ReadonlyMap<string, TaskTeam> }) {
  const shown = routine.lanes.slice(0, 3);
  return (
    <span className="flex shrink-0 items-center gap-1.5" title={routine.lanes.map((lane) => lane.name).join(", ")}>
      <span className="flex items-center">
        {shown.map((lane, index) => (
          <span key={lane.id} className={cn("rounded-[5px] ring-2 ring-background", index > 0 && "-ml-1.5")}>
            <TaskTeamSquare team={lane.folder ? byId.get(lane.folder.teamId) : undefined} size={16} />
          </span>
        ))}
      </span>
      <span className="text-xs text-muted-foreground">
        {routine.lanes.length} {routine.lanes.length === 1 ? "lane" : "lanes"}
      </span>
    </span>
  );
}

function Chip({ tone, icon, children }: { tone: "warning" | "destructive"; icon: IconSvgElement; children: ReactNode }) {
  return (
    <span className={cn("flex h-4.5 min-w-0 shrink items-center gap-1.25 rounded-sm pr-1.5 pl-1.25", tone === "warning" ? "bg-warning/10 text-warning" : "bg-destructive/10 text-destructive")}>
      <HugeiconsIcon icon={icon} strokeWidth={2.25} aria-hidden className="size-[11px] shrink-0" />
      <span className="truncate text-2xs font-medium">{children}</span>
    </span>
  );
}

// Filter --------------------------------------------------------------------------------------

const TRIGGER_CHOICES: ReadonlyArray<{ kind: Trigger["kind"]; label: string }> = [
  { kind: "schedule", label: "Schedule" },
  { kind: "event", label: "Changes" },
  { kind: "webhook", label: "Webhook" },
];

function RoutineFilterMenu({ filter, onChange }: { filter: RoutineFilter; onChange: (filter: RoutineFilter) => void }) {
  const count = filterCount(filter);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" aria-label={count ? `Filter, ${count} on` : "Filter"} />}>
        <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
        Filter
        {count ? <span className="rounded-sm bg-tint px-1 text-2xs font-medium text-tint-foreground">{count}</span> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Triggers</DropdownMenuLabel>
          {TRIGGER_CHOICES.map((choice) => (
            <DropdownMenuCheckboxItem
              key={choice.kind}
              checked={filter.triggers.includes(choice.kind)}
              onCheckedChange={(checked) =>
                onChange({ ...filter, triggers: checked ? [...filter.triggers, choice.kind] : filter.triggers.filter((kind) => kind !== choice.kind) })
              }
            >
              <HugeiconsIcon icon={TRIGGER_ICONS[choice.kind]} strokeWidth={1.75} aria-hidden />
              {choice.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Each run</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={filter.action ?? "any"} onValueChange={(value) => onChange({ ...filter, action: value === "any" ? null : (value as "chat" | "task") })}>
            <DropdownMenuRadioItem value="any">Either</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="chat">
              <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} aria-hidden />
              Posts in its chat
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="task">
              <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} aria-hidden />
              Makes a task
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuCheckboxItem checked={filter.mine} onCheckedChange={(checked) => onChange({ ...filter, mine: Boolean(checked) })}>
            Only mine
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        {count ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(NO_FILTER)}>Clear filters</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Empty: how it works, and three to start from -------------------------------------------------

const TEMPLATE_LOOKS: Record<TemplateId, { icon: IconSvgElement; tile: string; steps: readonly [IconSvgElement, IconSvgElement, IconSvgElement] }> = {
  "morning-brief": { icon: SunriseIcon, tile: "bg-warning/12 text-warning", steps: [TRIGGER_ICONS.schedule, InboxIcon, BubbleChatIcon] },
  "watch-folder": { icon: FolderOpenIcon, tile: "bg-success/12 text-success", steps: [TRIGGER_ICONS.event, InboxIcon, BubbleChatIcon] },
  "webhook-task": { icon: WebhookIcon, tile: "bg-tint text-tint-foreground", steps: [TRIGGER_ICONS.webhook, CheckmarkSquare02Icon, InboxIcon] },
};

function StartHere({ folder }: { folder: TaskTeam | null }) {
  const { me } = useActiveWorkspace();
  const list = templates(folder?.name ?? "General");
  useTemplateKeys(
    list.map((template) => template.id),
    folder?.id,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-24 pb-16">
      <div className="flex w-full max-w-[840px] flex-col items-center gap-7">
        <HowItWorks ownerName={me.user.name} />
        <div className="flex flex-col items-center gap-1 text-center">
          <h2 className="text-md font-semibold text-foreground">{folder ? `No routines in ${folder.name} yet` : "No routines of yours yet"}</h2>
          <p className="text-sm text-muted-foreground">Start from one of these. Each runs as you, inside your access and budget.</p>
        </div>
        <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-3">
          {list.map((template, index) => (
            <TemplateCard key={template.id} template={template} number={index + 1} teamId={folder?.id} />
          ))}
        </div>
        <div className="flex items-center gap-4">
          <NewRoutineButton teamId={folder?.id} label="Start from scratch" variant="outline" />
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            or ask an agent in any chat
          </span>
        </div>
      </div>
    </div>
  );
}

/** 1, 2 and 3 start from the templates, wherever focus is, unless the person is typing or a menu is open. */
function useTemplateKeys(ids: readonly TemplateId[], teamId: string | undefined) {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const index = ["1", "2", "3"].indexOf(event.key);
      if (index === -1 || !ids[index] || isEditableTarget(event.target)) return;
      if (document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      event.preventDefault();
      void navigate({ ...at.newRoutine(), search: { template: ids[index], ...(teamId ? { team: teamId } : {}) } } as never);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ids.join(","), teamId, navigate]);
}

function TemplateCard({ template, number, teamId }: { template: ReturnType<typeof templates>[number]; number: number; teamId?: string }) {
  const target = { ...at.newRoutine(), search: { template: template.id, ...(teamId ? { team: teamId } : {}) } };
  const look = TEMPLATE_LOOKS[template.id];
  return (
    <Link
      {...target}
      aria-keyshortcuts={String(number)}
      className="flex flex-col gap-3.5 rounded-xl border border-border bg-background p-3.5 text-left outline-none hover:border-border-focus focus-visible:border-border-focus"
    >
      <span className="flex items-center gap-2.5">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", look.tile)}>
          <HugeiconsIcon icon={look.icon} strokeWidth={1.6} aria-hidden className="size-5" />
        </span>
        <span className="flex-1 text-[14px] leading-5 font-semibold text-foreground">{template.name}</span>
        <Kbd aria-hidden variant="quiet" size="sm">
          {number}
        </Kbd>
      </span>
      <span className="flex flex-col">
        {template.steps.map((step, index) => (
          <span key={step} className="flex flex-col">
            {index > 0 ? <span aria-hidden className="ml-[10.5px] h-2 w-px bg-border-focus" /> : null}
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  "flex size-5.5 shrink-0 items-center justify-center rounded-[5px] border",
                  index === 1 ? "border-agent/30 bg-agent-tint text-agent" : "border-border bg-muted text-foreground",
                )}
              >
                <HugeiconsIcon icon={look.steps[index]!} strokeWidth={2} aria-hidden className="size-3" />
              </span>
              <span className="text-xs text-foreground">{step}</span>
            </span>
          </span>
        ))}
      </span>
    </Link>
  );
}

/** Schedule, event or webhook → the agent, as you → its chat, or a task In review. */
function HowItWorks({ ownerName }: { ownerName: string }) {
  const pill = (icon: IconSvgElement, label: ReactNode) => (
    <span className="flex h-6.5 shrink-0 items-center gap-1.5 rounded-sm border border-border bg-background pr-2.25 pl-1.25 text-xs text-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      {label}
    </span>
  );
  return (
    <div aria-hidden className="flex items-center">
      <div className="flex flex-col gap-1.5">
        {pill(TRIGGER_ICONS.schedule, "Schedule")}
        {pill(TRIGGER_ICONS.event, "Event")}
        {pill(TRIGGER_ICONS.webhook, "Webhook")}
      </div>
      <svg width="44" height="90" viewBox="0 0 44 90" fill="none" className="shrink-0 text-border-focus">
        <path d="M0 13H10C14 13 16 15 16 19V41C16 43 17 45 20 45H44M0 45H44M0 77H10C14 77 16 75 16 71V49C16 47 17 45 20 45" stroke="currentColor" strokeWidth="1.25" />
      </svg>
      <div className="flex h-10 items-center gap-2 rounded-md border border-agent/30 bg-agent-tint pr-3 pl-2">
        <span className="flex size-6 items-center justify-center rounded-sm bg-background">
          <AgentTile size="xs" className="bg-transparent" />
        </span>
        <span className="flex flex-col">
          <span className="text-xs font-semibold text-agent-foreground">Agent</span>
          <span className="flex items-center gap-1">
            <span className="flex size-3 items-center justify-center rounded-full border border-border bg-background text-[6px] leading-2 font-semibold text-foreground">{initials(ownerName)}</span>
            <span className="text-2xs text-agent-foreground">as you</span>
          </span>
        </span>
      </div>
      <svg width="44" height="58" viewBox="0 0 44 58" fill="none" className="shrink-0 text-border-focus">
        <path d="M0 29H14C18 29 20 27 20 23V17C20 15 21 13 24 13H44M20 29V35C20 39 22 45 26 45H44" stroke="currentColor" strokeWidth="1.25" />
      </svg>
      <div className="flex flex-col gap-1.5">
        {pill(BubbleChatIcon, "Its chat")}
        {pill(
          CheckmarkSquare02Icon,
          <>
            Task <span className="text-muted-foreground">› In review</span>
          </>,
        )}
      </div>
    </div>
  );
}
