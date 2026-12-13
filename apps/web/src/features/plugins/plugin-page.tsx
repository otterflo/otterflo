import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Comment01Icon,
  FlashIcon,
  HugeiconsIcon,
  AgentSparkleIcon,
  Mail01Icon,
  MailReply01Icon,
  PencilEdit02Icon,
  RepeatIcon,
  Settings02Icon,
  Tick02Icon,
  UnavailableIcon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { timeAgo } from "@/features/chats/format";
import { startNewChatWith } from "@/features/chats/new-chat-text";
import { routinesApi, useStoreRoutine } from "@/features/routines/api";
import { PageHeader, TaskTeamSquare, useTaskTeams } from "@/features/tasks/task-bits";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { groupRuleChanges, groupTakes, type AbilityGroup, type GroupItem, type GroupKind } from "./abilities";
import { ruleLabel } from "./format";
import { barHeights, latelyOutcome, latelyPlace, type LatelyTone } from "./lately";
import { pluginActivityQuery } from "./api";
import { ABILITY_ICONS, RuleChip } from "./rules";
import { starterRoutine, type Starter, type StarterIcon } from "./starters";
import type { LatelyItem, PluginLately, Rule } from "./types";

/*
 * The parts of a plugin's page in the Plugins activity (W142b; contracts/plugins.md, "A plugin's
 * page"): the top bar, what it can do in three columns with one rule per group, Lately, and the
 * starter routines of its triggers. Browse pages fill the width.
 */

/** Share the pane header and desktop drag region with tasks and mounted databases. */
export function PluginTopBar({ tile, name, actions }: { tile: ReactNode; name: string; actions?: ReactNode }) {
  return (
    <PageHeader actions={actions}>
      <Link {...at.plugins()} search={{}} className="shrink-0 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
        Plugins
      </Link>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {tile}
      <span className="truncate text-sm font-medium text-foreground" aria-current="page">{name}</span>
    </PageHeader>
  );
}

export interface PluginFact {
  key: string;
  icon: IconSvgElement;
  text: string;
}

/** Keep connection details aligned in the same pane at every width. */
export function PluginBody({ children }: { children: ReactNode }) {
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-8 px-4 pt-6 pb-16 @lg:px-8 @3xl:gap-10 @3xl:px-12 @3xl:pt-10">
        {children}
      </div>
    </div>
  );
}

/** The header: the tile, the name and its status, the facts in a line, and Use in a chat (⌘↵). */
export function PluginHeader({
  tile,
  name,
  status,
  facts,
  useInChat,
}: {
  tile: ReactNode;
  name: string;
  status: ReactNode;
  facts: PluginFact[];
  /** The words a new chat starts with (Q6); null when agents can't use it now. */
  useInChat: string | null;
}) {
  const navigate = useNavigate();
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-4">
      {tile}
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 title={name} className="min-w-0 truncate text-lg font-semibold tracking-[-0.03em] @lg:text-[26px] @lg:leading-8">{name}</h1>
          {status}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1.5">
          {facts.map((fact) => (
            <span key={fact.key} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span title={fact.text} className="truncate">{fact.text}</span>
            </span>
          ))}
        </div>
      </div>
      {useInChat !== null ? (
        <Button
          shortcut="mod+enter"
          className="shrink-0"
          onClick={() => {
            startNewChatWith(useInChat);
            void navigate(at.chats());
          }}
        >
          Use in a chat
        </Button>
      ) : null}
    </header>
  );
}

// What it can do -----------------------------------------------------------------------------------

const KIND: Record<GroupKind, { title: string; icon: IconSvgElement }> = {
  reads: { title: "Reads", icon: ViewIcon },
  changes: { title: "Changes", icon: PencilEdit02Icon },
  triggers: { title: "Triggers", icon: FlashIcon },
};

/** One row of a column: what it covers, and the item whose rule it follows. */
export interface ColumnRow {
  key: string;
  label: string;
  icon: IconSvgElement;
  /** Null for a trigger: its rule is the routine's. */
  item: GroupItem | null;
  hint?: string | null;
}

export interface AbilityColumn {
  kind: GroupKind;
  group: AbilityGroup | null;
  rows: ColumnRow[];
  /** What the header says at its right instead of a rule: "1 routine". */
  aside?: ReactNode;
  /** Under the rows: "Applies to every database". */
  note?: string | null;
  /** Shown when it has no rows. */
  empty: string;
}

/** An account's API or ability as a row, with the ability's icon. */
export function abilityRow(key: string, label: string, item: GroupItem): ColumnRow {
  return { key, label, icon: ABILITY_ICONS[item.id] ?? Settings02Icon, item };
}

const MAX_ROWS = 6;

/**
 * W142b's three columns: each with its kind, how many, and one rule for the group in its header;
 * an item whose rule isn't the group's shows its own. Who rules it changes either from its menu.
 */
export function AbilityColumns({
  columns,
  canManage,
  busy,
  onChange,
}: {
  columns: AbilityColumn[];
  canManage: boolean;
  busy: boolean;
  /** The items to change, and to what: a group's rule (Q3: exceptions stay) or one item's. */
  onChange: (changes: Array<{ id: string; rule: Rule }>) => void;
}) {
  return (
    <section aria-label="What it can do" className="grid min-w-0 grid-cols-1 gap-6 @4xl:grid-cols-3">
      {columns.map((column) => (
        <AbilityColumnCard key={column.kind} column={column} canManage={canManage} busy={busy} onChange={onChange} />
      ))}
    </section>
  );
}

function AbilityColumnCard({ column, canManage, busy, onChange }: { column: AbilityColumn; canManage: boolean; busy: boolean; onChange: (changes: Array<{ id: string; rule: Rule }>) => void }) {
  const [open, setOpen] = useState(false);
  const kind = KIND[column.kind];
  const group = column.group;
  const rows = open ? column.rows : column.rows.slice(0, MAX_ROWS);
  const more = column.rows.length - rows.length;
  return (
    <section aria-label={kind.title} className="flex min-w-0 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border py-2">
        <HugeiconsIcon icon={kind.icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-md font-semibold tracking-[-0.015em]">{kind.title}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{column.rows.length}</span>
        <span className="flex-1" />
        {column.aside ??
          (group?.rule ? (
            canManage ? (
              <RuleMenu
                rule={group.rule}
                takes={groupTakes(group)}
                label={`${kind.title}: ${ruleLabel(group.rule)}`}
                heading={`Every ${kind.title.toLowerCase().replace(/s$/, "")}${group.exceptions.length ? ", but the exceptions" : ""}`}
                disabled={busy}
                onPick={(rule) => onChange(groupRuleChanges(group, rule))}
              />
            ) : (
              <RuleChip rule={group.rule} />
            )
          ) : null)}
      </div>
      {column.rows.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">{column.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => {
            const exception = row.item && group?.rule && row.item.rule !== group.rule ? row.item : null;
            return (
              <li key={row.key} className="group/row flex h-10 shrink-0 items-center gap-2.5 border-b border-border last:border-b-0" title={row.hint ?? row.label}>
                <HugeiconsIcon icon={row.icon} strokeWidth={1.6} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{row.label}</span>
                {exception ? (
                  canManage ? (
                    <RuleMenu
                      rule={exception.rule}
                      takes={exception.takes}
                      label={`${row.label}: ${ruleLabel(exception.rule)}`}
                      heading={exception.label}
                      disabled={busy}
                      compact
                      onPick={(rule) => onChange(rule === exception.rule ? [] : [{ id: exception.id, rule }])}
                    />
                  ) : (
                    <RuleChip rule={exception.rule} className="h-5.5 px-1.5" />
                  )
                ) : row.item && canManage && group?.rule ? (
                  <RuleMenu
                    rule={row.item.rule}
                    takes={row.item.takes}
                    label={`${row.label}: ${ruleLabel(row.item.rule)}`}
                    heading={row.item.label}
                    disabled={busy}
                    hidden
                    onPick={(rule) => onChange(rule === row.item!.rule ? [] : [{ id: row.item!.id, rule }])}
                  />
                ) : null}
              </li>
            );
          })}
          {more > 0 ? (
            <li className="flex h-10 shrink-0 items-center">
              <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
                {more} more
              </button>
            </li>
          ) : null}
        </ul>
      )}
      {column.note ? <p className="border-t border-border py-2 text-xs text-muted-foreground">{column.note}</p> : null}
    </section>
  );
}

/**
 * A rule as a chip that opens a menu of the rules it takes. `hidden`: an item that follows its
 * group's rule, whose menu shows on hover or focus, so each item can become an exception.
 */
function RuleMenu({
  rule,
  takes,
  label,
  heading,
  disabled,
  compact = false,
  hidden = false,
  onPick,
}: {
  rule: Rule;
  takes: readonly Rule[];
  label: string;
  heading: string;
  disabled: boolean;
  compact?: boolean;
  hidden?: boolean;
  onPick: (rule: Rule) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={label}
        className={cn(
          "shrink-0 rounded-sm outline-none disabled:opacity-60",
          hidden && "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100",
        )}
      >
        <RuleChip rule={rule} menu className={compact || hidden ? "h-5.5 px-1.5" : undefined} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{heading}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={rule} onValueChange={(value) => onPick(value as Rule)}>
            {(["allowed", "ask", "off"] as const)
              .filter((candidate) => takes.includes(candidate))
              .map((candidate) => (
                <DropdownMenuRadioItem key={candidate} value={candidate}>
                  {ruleLabel(candidate)}
                </DropdownMenuRadioItem>
              ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Lately --------------------------------------------------------------------------------------------

/** The last seven days as bars, oldest first, with the week's total beside them. */
export function WeekBars({ days, label }: { days: readonly number[]; label?: string }) {
  const heights = barHeights(days);
  const total = days.reduce((sum, count) => sum + count, 0);
  return (
    <span className="flex items-center gap-2" title={`${total} in the last 7 days`}>
      <span aria-hidden className="flex h-3.5 items-end gap-[3px]">
        {heights.map((height, index) => (
          <span
            key={index}
            className={cn("w-[5px] rounded-[1.5px]", height === 0 ? "h-[2px] bg-border" : index === heights.length - 1 ? "bg-primary" : "bg-primary/45")}
            style={height === 0 ? undefined : { height: `${Math.round(height * 14)}px` }}
          />
        ))}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">{label ?? total}</span>
    </span>
  );
}

const OUTCOME_CHIP: Record<LatelyTone, string> = {
  working: "text-tint-foreground",
  waiting: "bg-warning/10 text-warning",
  success: "bg-success/8 text-success",
  muted: "bg-muted text-muted-foreground",
  destructive: "bg-destructive/6 text-destructive",
  off: "bg-muted text-muted-foreground",
};

/** What happened, in the item's leading slot: the sea while its run works, else how it ended. */
function ItemState({ item, tone }: { item: LatelyItem; tone: LatelyTone }) {
  if (tone === "working") return <HalftoneSea state="working" size="row" label="An agent is working" />;
  const icon = tone === "waiting" ? Clock01Icon : tone === "off" ? UnavailableIcon : tone === "destructive" ? Alert02Icon : item.agent ? AgentSparkleIcon : Tick02Icon;
  return (
    <span
      className={cn(
        "flex size-5.5 items-center justify-center rounded-[6px]",
        tone === "waiting" ? "bg-warning/10 text-warning" : item.agent && tone !== "off" && tone !== "destructive" ? "bg-agent-tint text-agent" : "bg-muted text-muted-foreground",
      )}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
    </span>
  );
}

export function LatelyRow({ item, viewerId }: { item: LatelyItem; viewerId: string }) {
  const outcome = latelyOutcome(item, viewerId);
  return (
    <li className="grid shrink-0 grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-border py-3 last:border-b-0 @xl/lately:grid-cols-[22px_minmax(0,1fr)_10rem_4rem]">
      <span className="flex justify-center">
        <ItemState item={item} tone={outcome.tone} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span title={item.summary} className="truncate text-sm text-foreground">{item.summary}</span>
        <span className="truncate text-xs text-muted-foreground">{latelyPlace(item, viewerId)}</span>
      </span>
      <span className="col-start-2 row-start-2 flex min-w-0 @xl/lately:col-start-3 @xl/lately:row-start-1">
        <span className={cn("flex h-5.5 max-w-full items-center rounded-[6px] text-xs font-medium", outcome.tone === "working" ? "" : "px-2", OUTCOME_CHIP[outcome.tone])}>
          <span className="truncate">{outcome.text}</span>
        </span>
      </span>
      <span className="col-start-3 row-start-1 text-right text-xs text-muted-foreground @xl/lately:col-start-4">{item.live ? "now" : timeAgo(item.at)}</span>
    </li>
  );
}

/** A plugin's Lately (W142b): this week's bars, then its items, 20 at a time. */
export function LatelyList({ workspaceId, pluginId, viewerId, empty }: { workspaceId: string; pluginId: string; viewerId: string; empty: string }) {
  const activity = useInfiniteQuery(pluginActivityQuery(workspaceId, pluginId));
  const summary: PluginLately | undefined = activity.data?.pages[0]?.plugins[0];
  const items = useMemo(() => activity.data?.pages.flatMap((page) => page.items) ?? [], [activity.data]);
  return (
    <section aria-label="Lately" className="@container/lately flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-3 border-b border-border py-2">
        <h2 className="text-md font-semibold tracking-[-0.015em]">Lately</h2>
        {summary ? <WeekBars days={summary.days} label={`${summary.total} this week`} /> : null}
      </div>
      {activity.isPending ? (
        <div className="flex flex-col gap-2 p-3.5" aria-busy="true">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : activity.isError ? (
        <p className="px-3.5 py-4 text-xs text-muted-foreground">Can’t load what happened lately.</p>
      ) : items.length === 0 ? (
        <p className="px-3.5 py-4 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <LatelyRow key={item.id} item={item} viewerId={viewerId} />
          ))}
          {activity.hasNextPage ? (
            <li className="flex h-10 items-center px-3.5">
              <Button variant="ghost" size="sm" loading={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
                More
              </Button>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

// Start a routine -------------------------------------------------------------------------------------

const STARTER_ICONS: Record<StarterIcon, IconSvgElement> = { mail: Mail01Icon, reply: MailReply01Icon, comment: Comment01Icon, check: CheckmarkCircle02Icon };

/**
 * W142b's starters: each names its trigger, the agent and what it makes. Use saves the routine
 * paused in the team folder picked here, and opens it to review and start (Q4).
 */
export function StartRoutine({ starters, teamIds, accountId }: { starters: Starter[]; teamIds: readonly string[] | null; accountId?: string | null }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const store = useStoreRoutine(workspace.id);
  const { teams } = useTaskTeams();
  const choices = useMemo(() => teams.filter((team) => !teamIds || teamIds.includes(team.id)), [teams, teamIds]);
  const [picked, setPicked] = useState<string | null>(null);
  const teamId = picked && choices.some((team) => team.id === picked) ? picked : (choices.find((team) => !team.isGeneral)?.id ?? choices[0]?.id ?? null);
  const team = choices.find((candidate) => candidate.id === teamId) ?? null;
  const use = useMutation({
    mutationFn: async (starter: Starter) => {
      const created = await routinesApi.create(workspace.id, starterRoutine(starter, { teamId: teamId!, accountId }));
      return routinesApi.pause(created.id);
    },
    onSuccess: (routine) => {
      store(routine);
      toast.success(`Saved “${routine.name}”, paused`, { description: `In ${team?.name ?? "the team"}'s routines. Look it over, then start it.` });
      void navigate(at.routine(routine));
    },
    onError: (error) => toast.error("Couldn't save the routine", { description: error instanceof Error ? error.message : undefined }),
  });
  if (!starters.length) return null;
  return (
    <section aria-label="Start a routine" className="flex w-full min-w-0 flex-col overflow-hidden rounded-[10px] border border-border bg-background @4xl:w-86 @4xl:shrink-0">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-sidebar py-2 pr-2 pl-3.5">
        <h2 className="text-md font-semibold tracking-[-0.015em]">Start a routine</h2>
        <span className="flex-1" />
        {choices.length ? (
          <Select value={teamId ?? undefined} onValueChange={(value) => setPicked(String(value))}>
            <SelectTrigger size="sm" aria-label="Which team folder’s routines" className="h-6 max-w-40 gap-1.5 text-xs">
              <TaskTeamSquare team={team} size={14} />
              <SelectValue>{team ? `${team.name}/routines` : "Pick a team folder"}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {choices.map((choice) => (
                <SelectItem key={choice.id} value={choice.id}>
                  <TaskTeamSquare team={choice} size={14} />
                  {choice.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      <ul className="flex flex-col">
        {starters.map((starter) => (
          <li key={starter.id} className="flex flex-col gap-2 border-b border-border px-3.5 py-3 last:border-b-0">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{starter.name}</span>
              <Button size="sm" variant="outline" disabled={!teamId || use.isPending} loading={use.isPending && use.variables?.id === starter.id} onClick={() => use.mutate(starter)}>
                Use
              </Button>
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="flex min-w-0 items-center gap-1">
                <HugeiconsIcon icon={STARTER_ICONS[starter.icon]} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{starter.when}</span>
              </span>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
              <span className="flex shrink-0 items-center gap-1 text-foreground">
                <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-agent" />
                An agent
              </span>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
              <span className="flex min-w-0 items-center gap-1">
                <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{starter.makes}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
