import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  ArrowUpRight01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  CheckmarkSquare02Icon,
  Delete02Icon,
  FileEditIcon,
  HugeiconsIcon,
  InboxIcon,
  LockKeyIcon,
  Login03Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilEdit02Icon,
  PlayIcon,
  Shield01Icon,
  MagicWand01Icon,
  DollarCircleIcon,
  UserSwitchIcon,
  Wallet01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace, initials } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { firstName } from "@/features/chats/format";
import { SpokenAs } from "@/features/chats/working-word";
import { workingText } from "@/features/chats/working-words";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { formatCents, monthLabel, currentMonth } from "@/features/spend/money";
import { modelLabel } from "@/features/tasks/format";
import { runModeLabels } from "@/features/tasks/picker-state";
import { Breadcrumb, EmptyState, PageHeader, useNow, useTaskTeams } from "@/features/tasks/task-bits";
import type { Run } from "@/features/tasks/types";
import { teamIconFor } from "@/lib/teams/team-icons";
import { errorText, firingsQuery, ownerLeftRefusal, routineKeys, routineQuery, useDeleteRoutine, useRoutineAction, useRunNow } from "./api";
import { isAgentTone, OutcomeIcon, TONE_TEXT, TRIGGER_ICONS } from "./bits";
import {
  canResume,
  canTakeOver,
  firingLine,
  firingOutcome,
  firingTab,
  firingTabCounts,
  goingRun,
  isRunActive,
  pausedText,
  rowTime,
  runClock,
  runDuration,
  runResult,
  whenLabel,
  type FiringTab,
  type Outcome,
  type Tone,
} from "./display";
import { nextTimes } from "./cron";
import { describeTrigger } from "./triggers";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { eventLine, firedByLine, listeningLine, problemWords, shortHandle, triggerFact } from "./plugin-triggers";
import { keeperLine } from "./lanes";
import { LanesFact, LanesTable, LaneStates } from "./lanes-section";
import { shownSecrets } from "./secret-store";
import type { Firing, FiringPluginEvent, Routine } from "./types";
import { useActiveRoutineRuns, useRuns } from "./use-routines";
import { WebhookSection } from "./webhook-section";

/*
 * A routine's page (W50): what it does, its runs (time, cost, result) and every firing with what
 * happened, and its facts at the right. Paused, a banner says why (W51) and Resume takes the main
 * key; when its owner left, owners and admins take it over from here. A webhook routine shows its
 * URL, the secret once, how to sign a request and its last deliveries (W52). What the person can
 * do follows `canEdit` (its owner) and `canManage` (its owner, owners and admins).
 */

export function RoutinePage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { routine: string };
  const routineId = idFromSlug(params.routine) ?? "";
  const routine = useQuery({ ...routineQuery(workspace.id, routineId), enabled: Boolean(routineId) });
  useSyncList(routine.data);
  useCanonicalAddress(routine.data ? at.routine(routine.data) : null, routine.data ? params.routine === namedParam(routine.data) : true);

  if (!routineId || routine.isError) {
    return (
      <EmptyState
        title="This routine isn't here"
        note={routine.error ? errorText(routine.error, "It may have been deleted, or you can't see its folder.") : "It may have been deleted, or you can't see its folder."}
        action={
          <Link {...at.routines()} className="text-xs font-medium text-link hover:underline">
            Your routines
          </Link>
        }
      />
    );
  }
  if (!routine.data) return <PageSkeleton />;
  return <RoutineView routine={routine.data} />;
}

/** What the page reads of its routine goes into the list too, so the side panel's counts follow at once. */
function useSyncList(routine: Routine | undefined) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!routine) return;
    queryClient.setQueryData<Routine[]>(routineKeys.list(workspace.id), (list) => list?.map((item) => (item.id === routine.id ? routine : item)));
  }, [routine?.id, routine?.updatedAt, routine?.state, routine?.runsToday, routine?.lastFiring?.id]);
}

function PageSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="Loading the routine">
      <div className="flex h-10 items-center border-b border-border px-4">
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-14 w-full max-w-[788px]" />
        <Skeleton className="h-40 w-full max-w-[788px]" />
      </div>
    </div>
  );
}

function RoutineView({ routine }: { routine: Routine }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: FiringTab };
  const { byId } = useTaskTeams();
  const team = byId.get(routine.folder.teamId);
  const firings = useQuery(firingsQuery(workspace.id, routine.id));
  const now = useNow(1_000);
  const active = useActiveRoutineRuns();
  const [secret, setSecret] = useState<string | null>(() => shownSecrets.peek(routine.id));
  useEffect(() => () => shownSecrets.forget(routine.id), [routine.id]);
  const [takingOver, setTakingOver] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const pause = useRoutineAction(workspace.id, "pause");
  const resume = useRoutineAction(workspace.id, "resume");
  const takeOver = useRoutineAction(workspace.id, "takeOver");
  const runNow = useRunNow(workspace.id);
  const remove = useDeleteRoutine(workspace.id);

  const viewer = { userId: me.user.id, role: workspace.role };
  const paused = routine.state === "paused";
  const ownerLeft = routine.pausedReason === "owner_left";
  const mayTakeOver = canTakeOver(routine, viewer);
  const webhook = routine.triggers.find((trigger) => trigger.kind === "webhook");
  const webhookOnly = Boolean(webhook) && routine.triggers.length === 1;

  // Runs: the firings that started one, newest first; each run read for its time, cost and result.
  const list = firings.data ?? [];
  const withRuns = list.filter((firing) => firing.run);
  const month = currentMonth();
  const thisMonth = withRuns.filter((firing) => currentMonth(new Date(firing.receivedAt)) === month);
  const activeRun = active.get(routine.id) ?? null;
  const activeIds = useMemo(() => new Set(withRuns.filter((firing) => isRunActive(firing.run?.status)).map((firing) => firing.run!.id)), [withRuns]);
  const runs = useRuns(
    thisMonth
      .slice(0, 50)
      .map((firing) => firing.run!.id)
      .concat(withRuns.slice(0, 10).map((firing) => firing.run!.id))
      .concat(activeRun ? [activeRun.id] : []),
    activeRun ? new Set([...activeIds, activeRun.id]) : activeIds,
  );
  const monthCost = thisMonth.reduce((sum, firing) => sum + (runs.get(firing.run!.id)?.usage.costCents ?? 0), 0);
  // Read fresh: a run that ended never shows as running beside its Stopped row.
  const running = goingRun(
    activeRun,
    withRuns.map((firing) => runs.get(firing.run!.id)),
    runs,
  );
  // A routine with lanes: its lanes' runs going now (contracts/routines.md, "Results").
  const lanesRunning = routine.lanes.length ? list.flatMap((firing) => firing.results ?? []).filter((result) => result.lane && result.state === "running").length : 0;

  const doRunNow = () =>
    runNow.mutate(routine.id, {
      onSuccess: (outcome) => {
        switch (outcome.kind) {
          case "started":
            toast.success(paused ? "Running once" : "Running now", {
              description:
                routine.action.kind === "chat"
                  ? "It posts in its chat."
                  : routine.lanes.length
                    ? `It makes a task in each of its ${routine.lanes.length} lanes.`
                    : "It makes a task and starts it.",
            });
            break;
          case "still_running":
            toast.info("Still running", { description: outcome.message });
            break;
          case "daily_limit":
            toast.warning("No runs left today", { description: outcome.message });
            break;
          case "failed_to_start":
            toast.error("Couldn't start", { description: outcome.message });
            break;
          case "error":
            toast.error("Couldn't run it", { description: outcome.message });
            break;
        }
      },
    });

  const doPause = () =>
    pause.mutate(routine.id, {
      onSuccess: () => toast.success("Paused", { description: "Nothing runs until it's resumed." }),
      onError: (error) => toast.error("Couldn't pause", { description: errorText(error) }),
    });
  const doResume = () =>
    resume.mutate(routine.id, {
      onSuccess: () => toast.success("Resumed", { description: "It waits for its next trigger. Missed firings aren't replayed." }),
      onError: (error) =>
        toast.error("Couldn't resume", { description: ownerLeftRefusal(error) ? "Its owner left. Take it over to keep it running." : errorText(error) }),
    });
  const doTakeOver = () =>
    takeOver.mutate(routine.id, {
      onSuccess: (taken) => {
        setTakingOver(false);
        if (taken.webhookSecret) setSecret(taken.webhookSecret);
        toast.success("It's yours now", { description: "It stays paused until you resume it." });
      },
      onError: (error) => toast.error("Couldn't take it over", { description: errorText(error) }),
    });
  const doDelete = () =>
    remove.mutate(routine.id, {
      onSuccess: () => {
        setDeleting(false);
        toast.success(`Deleted ${routine.name}`);
        void navigate(team ? at.teamRoutines(team) : at.routines());
      },
      onError: (error) => toast.error("Couldn't delete", { description: errorText(error) }),
    });

  const chatId = routine.action.kind === "chat" ? routine.action.chatId : null;

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageHeader
        actions={
          <>
            {chatId ? (
              <Link {...at.chat({ id: chatId, title: routine.name })} className={headerLink}>
                <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} className="size-3.5" />
                Its chat
              </Link>
            ) : routine.action.kind === "task" && team && !routine.lanes.length ? (
              <Link {...at.team(team)} className={headerLink}>
                <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} className="size-3.5" />
                Its tasks
              </Link>
            ) : null}
            {routine.canEdit ? (
              <Button variant="ghost" shortcut="e" onClick={() => void navigate(at.editRoutine(routine))}>
                <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Edit
              </Button>
            ) : null}
            {ownerLeft && routine.canManage ? (
              <Button variant="destructive" shortcut="mod+backspace" onClick={() => setDeleting(true)}>
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Delete
              </Button>
            ) : null}
            {!paused && routine.canManage ? (
              <Button variant="outline" shortcut="p" loading={pause.isPending} onClick={doPause}>
                <HugeiconsIcon icon={PauseIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
                Pause
              </Button>
            ) : null}
            {paused && routine.canEdit ? (
              <Button variant="outline" shortcut="r" loading={runNow.isPending} onClick={doRunNow}>
                <HugeiconsIcon icon={PlayIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
                Run once
              </Button>
            ) : null}
            {paused && canResume(routine) ? (
              <Button shortcut="mod+enter" loading={resume.isPending} onClick={doResume}>
                <HugeiconsIcon icon={PlayIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
                Resume
              </Button>
            ) : !paused && routine.canEdit ? (
              <Button shortcut="mod+enter" loading={runNow.isPending} onClick={doRunNow}>
                <HugeiconsIcon icon={PlayIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
                Run now
              </Button>
            ) : null}
            {ownerLeft && mayTakeOver && !takingOver ? (
              <Button shortcut="t" onClick={() => setTakingOver(true)}>
                <HugeiconsIcon icon={UserSwitchIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Take over
              </Button>
            ) : null}
            <MoreMenu
              routine={routine}
              mayTakeOver={mayTakeOver && !ownerLeft}
              onTakeOver={() => setTakingOver(true)}
              onDelete={() => setDeleting(true)}
            />
          </>
        }
      >
        <Breadcrumb
          team={team}
          crumbs={[
            { label: team?.name ?? routine.folder.name, ...(team ? at.teamRoutines(team) : at.routines()) },
            { label: "Routines", ...at.routines() },
            { label: routine.name },
          ]}
        />
        <StateBadge routine={routine} />
        {running ? (
          <span
            className={cn(
              "flex h-5 shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-xs font-medium",
              running.status === "waiting_approval" ? "bg-warning/10 text-warning" : "bg-tint text-tint-foreground",
            )}
          >
            <HalftoneSea state="working" size="row" />
            {running.status === "waiting_approval" ? "Waiting for you" : `Running · ${runClock(runDuration(running, now) ?? 0)}`}
          </span>
        ) : lanesRunning ? (
          <span className="flex h-5 shrink-0 items-center gap-1.5 rounded-sm bg-tint px-1.5 text-xs font-medium text-tint-foreground">
            <HalftoneSea state="working" size="row" />
            Running · {lanesRunning} {lanesRunning === 1 ? "lane" : "lanes"}
          </span>
        ) : null}
      </PageHeader>

      {paused ? <PausedBanner routine={routine} lastError={lastFailure(list, runs)} /> : null}

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-[836px] flex-col gap-6 px-6 pt-5 pb-12">
            {takingOver || (ownerLeft && mayTakeOver) ? (
              <TakeOverCard
                routine={routine}
                teamName={team?.name ?? routine.folder.name}
                busy={takeOver.isPending}
                onCancel={ownerLeft ? undefined : () => setTakingOver(false)}
                onConfirm={doTakeOver}
              />
            ) : null}
            {webhook?.kind === "webhook" ? (
              <WebhookSection
                routine={routine}
                trigger={webhook}
                secret={secret}
                onSecret={setSecret}
                firings={webhookOnly ? list : null}
                runs={runs}
              />
            ) : null}
            <Instruction routine={routine} />
            {routine.lanes.length ? <LanesTable routine={routine} firings={list} viewerId={me.user.id} loading={firings.isPending} /> : null}
            {!webhookOnly ? (
              <>
                {routine.lanes.length ? null : (
                  <RunsTable routine={routine} firings={withRuns} runs={runs} thisMonth={thisMonth.length} monthCost={monthCost} now={now} loading={firings.isPending} />
                )}
                <FiringsList routine={routine} firings={list} tab={search.tab ?? "all"} loading={firings.isPending} />
              </>
            ) : null}
          </div>
        </div>
        <Facts routine={routine} thisMonth={thisMonth.length} monthCost={monthCost} />
      </div>

      <AlertDialog open={deleting} onOpenChange={(open) => !open && setDeleting(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="text-destructive">
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete {routine.name}?</AlertDialogTitle>
            <AlertDialogDescription>It stops for good. Its firings and Inbox items go with it; its runs and its chat stay.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={remove.isPending} onClick={doDelete}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ShortcutScope>
  );
}

const headerLink =
  "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:shrink-0";

function MoreMenu({ routine, mayTakeOver, onTakeOver, onDelete }: { routine: Routine; mayTakeOver: boolean; onTakeOver: () => void; onDelete: () => void }) {
  const navigate = useNavigate();
  if (!routine.canEdit && !routine.canManage && !mayTakeOver) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          {routine.canEdit ? (
            <DropdownMenuItem onClick={() => void navigate(at.editRoutine(routine))}>
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} />
              Edit
            </DropdownMenuItem>
          ) : null}
          {mayTakeOver ? (
            <DropdownMenuItem onClick={onTakeOver}>
              <HugeiconsIcon icon={UserSwitchIcon} strokeWidth={1.75} />
              Take over
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        {routine.canManage ? (
          <>
            {routine.canEdit || mayTakeOver ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} />
                Delete
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StateBadge({ routine }: { routine: Routine }) {
  if (routine.state === "active") {
    return (
      <span className="flex h-5 shrink-0 items-center gap-1.25 rounded-sm bg-success/10 px-1.5 text-xs font-medium text-success">
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        Active
      </span>
    );
  }
  return (
    <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-warning/10 px-1.5 text-xs font-medium text-warning">
      <HugeiconsIcon icon={PauseIcon} strokeWidth={2.25} aria-hidden className="size-3" />
      {routine.pausedReason === "owner_left" ? "Paused · no owner" : "Paused"}
    </span>
  );
}

/** The error of the newest failed run, for the failures banner. */
function lastFailure(firings: readonly Firing[], runs: ReadonlyMap<string, Run>): string | null {
  for (const firing of firings) {
    if (firing.status === "failed_to_start" && firing.error) return firing.error;
    const run = firing.run ? runs.get(firing.run.id) : null;
    if (run?.status === "failed" && run.error) return run.error.split("\n")[0]!;
  }
  return null;
}

// Paused (W51) ------------------------------------------------------------------------------

function PausedBanner({ routine, lastError }: { routine: Routine; lastError: string | null }) {
  const { me, workspace } = useActiveWorkspace();
  const text = pausedText(routine, { userId: me.user.id }, workspace.name);
  const reason = routine.pausedReason ?? "manual";
  const when = routine.pausedAt ? whenLabel(routine.pausedAt, new Date(), { capital: true }) : null;
  return (
    <div role="status" className="flex h-11 shrink-0 items-center gap-3 border-b border-border bg-warning/6 px-4">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-sm bg-warning/14 text-warning">
        <HugeiconsIcon icon={reason === "owner_left" ? Login03Icon : reason === "lost_access" ? LockKeyIcon : PauseIcon} strokeWidth={2} aria-hidden className="size-3.5" />
      </span>
      <span className="shrink-0 text-sm font-semibold text-foreground">{text.title}</span>
      {reason === "failures" ? (
        <span aria-hidden className="flex items-center gap-1">
          {[0, 1, 2].map((index) => (
            <span key={index} className="flex size-3.5 items-center justify-center rounded-[4px] bg-destructive/12 text-destructive">
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.5} className="size-2.5" />
            </span>
          ))}
        </span>
      ) : null}
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
      {reason === "owner_left" ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus text-[7px] font-semibold text-muted-foreground">
            {initials(routine.owner.name)}
          </span>
          <span className="truncate text-foreground">{text.chip}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{when ? `${when} · ` : ""}it can't run without an owner</span>
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          {reason === "failures" && lastError ? (
            <span className="min-w-0 truncate text-foreground" title={lastError}>
              {lastError}
            </span>
          ) : null}
          {/* A combined copy says where its lane went (contracts/routines.md, "Combining copies"). */}
          {reason === "combined" && routine.combinedInto?.name ? (
            <Link
              {...at.routine({ id: routine.combinedInto.id, name: routine.combinedInto.name })}
              className="min-w-0 truncate font-medium text-link outline-none hover:underline focus-visible:underline"
            >
              {routine.combinedInto.name}
            </Link>
          ) : null}
          <span className="shrink-0 text-xs text-muted-foreground">
            {when ? `${when} · ` : ""}
            {reason === "lost_access" ? "it checks again at its next firing once resumed" : "nothing runs until it's resumed"}
          </span>
        </span>
      )}
    </div>
  );
}

function TakeOverCard({
  routine,
  teamName,
  busy,
  onCancel,
  onConfirm,
}: {
  routine: Routine;
  teamName: string;
  busy: boolean;
  onCancel?: () => void;
  onConfirm: () => void;
}) {
  const { me, workspace } = useActiveWorkspace();
  const ownerLeft = routine.pausedReason === "owner_left";
  const charged = routine.action.kind === "task" ? `you, ${teamName} and ${workspace.name}` : `you and ${workspace.name}`;
  const points: ReadonlyArray<{ icon: IconSvgElement; text: ReactNode; warn?: boolean }> = [
    { icon: Shield01Icon, text: <>Runs inside <span className="font-semibold">your</span> access</> },
    { icon: DollarCircleIcon, text: `Spend is charged to ${charged}` },
    { icon: InboxIcon, text: "Approvals and pauses come to your inbox" },
    { icon: PauseIcon, text: "Stays paused until you resume it", warn: true },
  ];
  return (
    <ShortcutScope className="flex flex-col rounded-xl border border-border bg-background" aria-label={`Take over ${routine.name}`}>
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <span className="text-sm font-semibold text-foreground">Take over {routine.name}?</span>
        <span className="text-xs text-muted-foreground">Owners and admins can</span>
      </div>
      <div className="flex flex-wrap items-center gap-6 px-4 pt-3.5 pb-4">
        <div aria-hidden className="flex h-21 w-55 shrink-0 items-center justify-center gap-5 rounded-lg border border-border bg-muted">
          <span className="flex flex-col items-center gap-1">
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-full text-[10px] font-semibold",
                ownerLeft ? "border border-dashed border-border-focus text-muted-foreground" : "border border-border bg-background text-foreground",
              )}
            >
              {initials(routine.owner.name)}
            </span>
            <span className={cn("text-xs text-muted-foreground", ownerLeft && "line-through")}>{firstName(routine.owner.name)}</span>
          </span>
          <svg width="40" height="10" viewBox="0 0 40 10" fill="none" className="text-border-focus">
            <path d="M0 5H38M34 1L38 5L34 9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="flex flex-col items-center gap-1">
            <Avatar size="default" className="after:border-primary">
              <AvatarFallback className="bg-tint text-[10px] text-tint-foreground">{initials(me.user.name)}</AvatarFallback>
            </Avatar>
            <span className="text-xs font-medium text-foreground">You</span>
          </span>
        </div>
        <ul className="flex min-w-56 flex-1 flex-col gap-2.5">
          {points.map((point, index) => (
            <li key={index} className="flex items-center gap-2.5 text-sm text-foreground">
              <span className={cn("flex size-5.5 shrink-0 items-center justify-center rounded-[5px] border", point.warn ? "border-warning/20 bg-warning/10 text-warning" : "border-border bg-muted text-foreground")}>
                <HugeiconsIcon icon={point.icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              </span>
              <span>{point.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
        <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="flex-1 text-xs text-muted-foreground">After this, only you can edit what it does</span>
        {onCancel ? (
          <Button variant="ghost" shortcut="escape" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        ) : null}
        <Button shortcut="mod+enter" loading={busy} onClick={onConfirm}>
          Take over
        </Button>
      </div>
    </ShortcutScope>
  );
}

// What it does --------------------------------------------------------------------------------

function Instruction({ routine }: { routine: Routine }) {
  return (
    <div className="flex gap-3 rounded-lg border border-border bg-muted/50 px-3.5 py-3">
      <HugeiconsIcon
        icon={routine.canEdit ? FileEditIcon : LockKeyIcon}
        strokeWidth={1.75}
        aria-label={routine.canEdit ? "Instruction" : "Only its owner can change this"}
        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
      />
      <p className="min-w-0 text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{routine.instruction}</p>
    </div>
  );
}

// Runs ----------------------------------------------------------------------------------------

const RUNS_SHOWN = 6;

function RunsTable({
  routine,
  firings,
  runs,
  thisMonth,
  monthCost,
  now,
  loading,
}: {
  routine: Routine;
  firings: readonly Firing[];
  runs: ReadonlyMap<string, Run>;
  thisMonth: number;
  monthCost: number;
  now: Date;
  loading: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? firings : firings.slice(0, RUNS_SHOWN);
  return (
    <section className="flex flex-col gap-2" aria-label="Runs">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">Runs</h2>
        <span className="text-xs text-muted-foreground">
          {thisMonth} this month{monthCost > 0 ? ` · ${formatCents(monthCost)}` : ""}
        </span>
        <span className="flex-1" />
        {firings.length > RUNS_SHOWN ? (
          <button type="button" onClick={() => setAll((value) => !value)} className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
            {all ? "Fewer runs" : "All runs"}
          </button>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex h-7.5 items-center gap-3 border-b border-border bg-sidebar pr-3 pl-3 text-xs font-medium text-muted-foreground">
          <span className="w-3.5 shrink-0" />
          <span className="w-24 shrink-0">Started</span>
          <span className="min-w-0 flex-1">Fired by</span>
          <span className="w-12 shrink-0 text-right">Time</span>
          <span className="w-12 shrink-0 text-right">Cost</span>
          <span className="w-48 shrink-0">Result</span>
        </div>
        {loading ? (
          <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">Loading runs</div>
        ) : shown.length === 0 ? (
          <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">No runs yet. {routine.canEdit ? "Run now starts one." : ""}</div>
        ) : (
          shown.map((firing) => <RunRow key={firing.id} routine={routine} firing={firing} run={runs.get(firing.run!.id) ?? null} now={now} />)
        )}
      </div>
    </section>
  );
}

function RunRow({ routine, firing, run, now }: { routine: Routine; firing: Firing; run: Run | null; now: Date }) {
  const status = run?.status ?? firing.run?.status ?? "queued";
  const active = isRunActive(status);
  // Before its run is read, the firing's word for it: at work, the run's otter word.
  const working = workingText(firing.run?.id);
  const plain: Outcome = run
    ? runResult(run)
    : active
      ? { tone: "agent", label: working.text, spoken: working.spoken }
      : { tone: status === "failed" ? "destructive" : "success", label: status === "failed" ? "Failed" : "Done" };
  // A plugin's run that failed on its account: what to do, in W154's words ("Reconnect sales@").
  const account = firing.plugin?.events[0]?.account.handle;
  const result: Outcome = account && run?.status === "failed" && /connected again|reconnect/i.test(run.error ?? "") ? { tone: "destructive", label: `Reconnect ${shortHandle(account)}` } : plain;
  const took = run ? runDuration(run, now) : null;
  const cost = run?.usage.costCents;
  const waiting = status === "waiting_approval";
  const icon: Tone = waiting ? "waiting" : active ? "agent" : status === "failed" ? "destructive" : status === "stopped" ? "muted" : "success";
  return (
    <div className={cn("flex h-8.5 items-center gap-3 border-b border-border pr-3 pl-3 last:border-b-0", active && "bg-tint")}>
      <span className="flex w-3.5 shrink-0 justify-center">
        <OutcomeIcon tone={icon} />
      </span>
      <span className={cn("w-24 shrink-0 truncate text-sm", active ? "text-tint-foreground" : "text-foreground")}>{rowTime(firing.receivedAt, now)}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
        <FiringMark firing={firing} />
        <span className="truncate">
          {firing.trigger.kind === "manual" ? `Run now${firing.by ? ` · ${firstName(firing.by.name)}` : ""}` : firing.plugin ? firedByLine(firing) : firingLine(firing, routine)}
        </span>
        {active && run ? (
          <span
            className={cn(
              "flex h-4.5 shrink-0 items-center gap-1 rounded-sm border bg-background pr-1.5 pl-1 text-2xs font-medium",
              run.status === "waiting_approval" ? "border-warning/25 text-warning" : "border-tint-foreground/20 text-tint-foreground",
            )}
          >
            <AgentLogo agent={{ id: run.agent.id }} size={12} builtInMark="sparkle" />
            {run.status === "waiting_approval" ? "Waiting for you" : `${run.agent.name} working`}
          </span>
        ) : null}
      </span>
      <span className={cn("w-12 shrink-0 text-right text-xs tabular-nums", active ? "text-tint-foreground" : "text-muted-foreground")}>{took !== null ? runClock(took) : "–"}</span>
      <span className={cn("w-12 shrink-0 text-right text-xs tabular-nums", active ? "text-tint-foreground" : "text-foreground")}>
        {typeof cost === "number" ? formatCents(cost) : "–"}
      </span>
      <span className="flex w-48 shrink-0 items-center gap-1.5 text-xs">
        <RunResultLink routine={routine} run={run} tone={result.tone} label={result.label} spoken={result.spoken} />
      </span>
    </div>
  );
}

function RunResultLink({ routine, run, tone, label, spoken }: { routine: Routine; run: Run | null; tone: Tone; label: string; spoken?: string }) {
  const chatId = run?.chatId ?? (routine.action.kind === "chat" ? routine.action.chatId : null);
  const textClass = cn("truncate", tone === "destructive" ? TONE_TEXT.destructive : isAgentTone(tone) ? cn(TONE_TEXT[tone], "font-medium") : "text-foreground");
  const icon = run?.kind === "task" ? CheckmarkSquare02Icon : BubbleChatIcon;
  const text = <SpokenAs spoken={spoken}>{label}</SpokenAs>;
  if (run?.taskId) {
    return (
      <Link {...at.task({ id: run.taskId })} title={run.error ?? undefined} className="flex min-w-0 items-center gap-1.5 outline-none hover:underline focus-visible:underline">
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-foreground">{run.taskId}</span>
        <span className={textClass}>{text}</span>
      </Link>
    );
  }
  if (chatId && tone !== "destructive") {
    return (
      <Link {...at.chat({ id: chatId, title: routine.name })} className="flex min-w-0 items-center gap-1.5 outline-none hover:underline focus-visible:underline">
        {isAgentTone(tone) ? null : <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className={textClass}>{text}</span>
        {isAgentTone(tone) ? <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className={cn("size-3 shrink-0", TONE_TEXT[tone])} /> : null}
      </Link>
    );
  }
  return <span className={textClass} title={run?.error ?? undefined}>{text}</span>;
}

// Firings -------------------------------------------------------------------------------------

const TABS: ReadonlyArray<{ id: FiringTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "started", label: "Started" },
  { id: "skipped", label: "Skipped" },
  { id: "failed", label: "Failed" },
];

function pausedLine(routine: Routine): string {
  const by = routine.pausedBy?.name;
  switch (routine.pausedReason) {
    case "failures":
      return `Paused itself after 3 failed runs · inbox item sent to ${firstName(routine.owner.name)}`;
    case "owner_left":
      return `Paused itself · ${routine.owner.name} left · inbox item sent to owners and admins`;
    case "lost_access":
      return `Paused itself · ${firstName(routine.owner.name)} can no longer open ${routine.folder.path}`;
    case "taken_over":
      return `${by ?? "Someone"} took it over · paused until resumed`;
    case "plugin_disconnected":
      return `Paused itself · a plugin it uses was disconnected · inbox item sent to ${firstName(routine.owner.name)}`;
    default:
      return by ? `Paused by ${by}` : "Paused";
  }
}

function FiringsList({ routine, firings, tab, loading }: { routine: Routine; firings: readonly Firing[]; tab: FiringTab; loading: boolean }) {
  const navigate = useNavigate();
  const counts = firingTabCounts(firings);
  const shown = tab === "all" ? firings : firings.filter((firing) => firingTab(firing) === tab);
  const now = useNow(30_000);
  // Where it paused, among the firings: the moment it stopped listening.
  const pausedAt = routine.state === "paused" && routine.pausedAt && tab === "all" ? Date.parse(routine.pausedAt) : null;
  const pausedIndex = pausedAt === null ? -1 : shown.findIndex((firing) => Date.parse(firing.receivedAt) <= pausedAt);
  const rows: ReactNode[] = shown.map((firing) => <FiringRow key={firing.id} routine={routine} firing={firing} now={now} />);
  if (pausedAt !== null) {
    const marker = (
      <div key="paused" className="flex h-7.5 items-center gap-3 border-b border-border bg-sidebar px-3 last:border-b-0">
        <span className="w-24 shrink-0 text-xs text-muted-foreground">{rowTime(routine.pausedAt!, now)}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-warning">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
          <span className="truncate">{pausedLine(routine)}</span>
        </span>
      </div>
    );
    rows.splice(pausedIndex === -1 ? rows.length : pausedIndex, 0, marker);
  }
  return (
    <section className="flex flex-col gap-2" aria-label="Firings">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">Firings</h2>
        <span className="truncate text-xs text-muted-foreground">
          {routine.triggers.some((trigger) => trigger.kind === "plugin")
            ? `Every event that matched, and what happened. ${routine.canEdit ? "Only you see subjects." : `Senders and subjects are ${firstName(routine.owner.name)}’s only.`}`
            : "Every time a trigger fired, and what happened"}
        </span>
        <span className="flex-1" />
        <Tabs value={tab} onValueChange={(value) => void navigate({ to: ".", search: value === "all" ? {} : { tab: value }, replace: true } as never)}>
          <TabsList aria-label="Show">
            {TABS.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id} className="gap-1 px-2">
                {entry.label}
                <span className="text-muted-foreground tabular-nums">{counts[entry.id]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        {loading ? (
          <div className="flex h-8 items-center px-3 text-xs text-muted-foreground">Loading firings</div>
        ) : rows.length === 0 ? (
          <div className="flex h-8 items-center px-3 text-xs text-muted-foreground">{tab === "all" ? "Nothing has fired yet." : "None here."}</div>
        ) : (
          rows
        )}
      </div>
    </section>
  );
}

const CHIP: Record<Tone, string> = {
  muted: "bg-muted text-muted-foreground",
  success: "bg-success/10 text-success",
  agent: "bg-tint text-tint-foreground",
  waiting: "bg-warning/10 text-warning",
  destructive: "bg-destructive/10 text-destructive",
  warning: "bg-warning/10 text-warning",
};

function FiringChip({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={cn("flex h-5 max-w-72 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-medium", CHIP[tone])} title={label}>
      {isAgentTone(tone) ? <HalftoneSea state="working" size="row" /> : <OutcomeIcon tone={tone} className={cn("size-3", tone === "muted" && "text-muted-foreground")} />}
      <span className="truncate">{label}</span>
    </span>
  );
}

function FiringRow({ routine, firing, now }: { routine: Routine; firing: Firing; now: Date }) {
  const { me } = useActiveWorkspace();
  const problem = firing.status === "failed_to_start" ? problemWords(firing) : null;
  const outcome = problem ? { tone: "destructive" as Tone, label: `Failed to start · ${problem}` } : firingOutcome(firing);
  const event = firing.plugin?.events[0];
  const hidden = firing.plugin?.events.some((entry) => entry.hidden) ?? false;
  return (
    <div className="flex h-8 items-center gap-3 border-b border-border px-3 last:border-b-0">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{rowTime(firing.receivedAt, now)}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
        <FiringMark firing={firing} />
        {event ? <PluginEventText event={event} more={(firing.plugin?.total ?? 1) - 1} /> : <span className="truncate">{firingLine(firing, routine)}</span>}
        {firing.total && firing.total > 1 ? <span className="shrink-0 text-xs text-muted-foreground">{firing.total} changes</span> : null}
      </span>
      {hidden ? (
        <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-2.75" />
          sender and subject for {firstName(routine.owner.name)} only
        </span>
      ) : null}
      {/* Which lanes are done, waiting for review, failed or late (contracts/routines.md, "Results"). */}
      {firing.status === "started" && firing.results?.length ? <LaneStates results={firing.results} viewerId={me.user.id} /> : <FiringChip tone={outcome.tone} label={outcome.label} />}
    </div>
  );
}

/** What fired a firing, as a mark: the plugin account's provider for a plugin event, else the trigger's icon. */
function FiringMark({ firing }: { firing: Firing }) {
  const account = firing.plugin?.events[0]?.account;
  if (account) return <ProviderTile provider={account.provider} size={14} className="rounded-[3px]" />;
  return <HugeiconsIcon icon={TRIGGER_ICONS[firing.trigger.kind]} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

/** W154's line for a plugin event: "Email from riley@globex.example · “Pricing for 40 seats”", or which account for those who don't see more. */
function PluginEventText({ event, more }: { event: FiringPluginEvent; more: number }) {
  const line = eventLine(event);
  return (
    <span className="min-w-0 truncate text-xs text-foreground">
      {line.text}
      {line.subject ? <span className="text-muted-foreground"> · “{line.subject}”</span> : null}
      {more > 0 ? <span className="text-muted-foreground"> and {more} more</span> : null}
    </span>
  );
}

// Facts ---------------------------------------------------------------------------------------

function Facts({ routine, thisMonth, monthCost }: { routine: Routine; thisMonth: number; monthCost: number }) {
  const { me, workspace } = useActiveWorkspace();
  const { byId } = useTaskTeams();
  const team = byId.get(routine.folder.teamId);
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const agent = agents.data?.find((entry) => entry.id === routine.agent.id) ?? { id: routine.agent.id };
  const ownerLeft = routine.pausedReason === "owner_left";
  const mine = routine.owner.userId === me.user.id;
  const now = useNow(60_000);
  // Paused, its schedules have no next slot; say when the next one would be once resumed.
  const whenResumed = routine.state === "paused" ? nextScheduled(routine, now) : null;
  // Plugin triggers wait for their events (W154's "Listening").
  const listening = listeningLine(routine.triggers);
  return (
    <aside className="hidden w-75 shrink-0 overflow-y-auto border-l border-border px-4 pt-5 pb-8 lg:block" aria-label="About this routine">
      <dl className="flex flex-col gap-3">
        <Fact label="Acts for">
          <span className="flex items-center gap-2">
            {ownerLeft ? (
              <span className="flex size-4 items-center justify-center rounded-full border border-dashed border-border-focus text-[7px] font-semibold text-muted-foreground">{initials(routine.owner.name)}</span>
            ) : (
              <Avatar size="2xs" aria-hidden>
                <AvatarFallback>{initials(routine.owner.name)}</AvatarFallback>
              </Avatar>
            )}
            <span className={cn("truncate", ownerLeft ? "text-muted-foreground line-through" : "text-foreground")}>{routine.owner.name}</span>
            <span className={cn("shrink-0 text-xs", ownerLeft ? "text-warning" : "text-muted-foreground")}>{ownerLeft ? "left" : mine ? "you" : "owner"}</span>
          </span>
        </Fact>
        <Fact label="Agent">
          <span className="flex min-w-0 items-center gap-2">
            <AgentLogo agent={agent} size={16} builtInMark="sparkle" />
            <span className="truncate">{routine.agent.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{modelLabel(routine.agent.model.id)}</span>
          </span>
        </Fact>
        <Fact label="Mode">
          <span className="flex items-center gap-2">
            <HugeiconsIcon icon={routine.mode === "ask_before_changes" ? Shield01Icon : routine.mode === "accept_edits" ? PencilEdit02Icon : routine.mode === "auto" ? MagicWand01Icon : TRIGGER_ICONS.event} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            {runModeLabels[routine.mode]}
          </span>
        </Fact>
        <Fact label={routine.triggers.length === 1 ? "Trigger" : "Triggers"}>
          <span className="flex flex-col gap-1.5">
            {routine.triggers.map((trigger) =>
              trigger.kind === "plugin" ? (
                <span key={trigger.id} className="flex items-center gap-2" title={describeTrigger(trigger)}>
                  {trigger.account ? (
                    <ProviderTile provider={trigger.account.provider} name={trigger.account.providerName} size={14} className="rounded-[3px]" />
                  ) : (
                    <HugeiconsIcon icon={TRIGGER_ICONS.plugin} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate">{triggerFact(trigger)}</span>
                </span>
              ) : (
                <span key={trigger.id} className="flex items-start gap-2">
                  <HugeiconsIcon icon={TRIGGER_ICONS[trigger.kind]} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-words">{describeTrigger(trigger)}</span>
                </span>
              ),
            )}
          </span>
        </Fact>
        {listening ? <Fact label="Listening">{routine.state === "paused" ? <span className="text-muted-foreground">Paused · events are dropped</span> : listening}</Fact> : null}
        {listening && !routine.triggers.some((trigger) => trigger.kind === "schedule") ? null : (
        <Fact label="Next run">
          {routine.state === "paused" ? (
            <span className="text-muted-foreground">Paused{whenResumed ? ` · ${whenLabel(whenResumed.toISOString(), now)} when resumed` : ""}</span>
          ) : routine.nextRunAt ? (
            whenLabel(routine.nextRunAt, now, { capital: true })
          ) : (
            <span className="text-muted-foreground">{routine.triggers.some((trigger) => trigger.kind === "event") ? "On change" : "On delivery"}</span>
          )}
        </Fact>
        )}
        <Fact label="Each run">
          {routine.action.kind === "chat" ? (
            routine.action.chatId ? (
              <Link
                {...at.chat({ id: routine.action.chatId, title: routine.name })}
                className="flex h-6 w-fit max-w-full items-center gap-1.5 rounded-sm border border-border px-1.5 text-xs font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{routine.name} chat</span>
                <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </Link>
            ) : (
              "Posts in its chat"
            )
          ) : (
            <span className="flex flex-col gap-1">
              <span className="flex items-center gap-2">
                <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                New task, started
              </span>
              <span className="flex items-center gap-2">
                <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                In review for {routine.keeper ? (routine.keeper.userId === me.user.id ? "you" : firstName(routine.keeper.name)) : mine ? "you" : firstName(routine.owner.name)}
              </span>
            </span>
          )}
        </Fact>
        {routine.lanes.length ? (
          <Fact label="Lanes">
            <LanesFact routine={routine} />
          </Fact>
        ) : null}
        {routine.keeper ? <Fact label="Keeper">{keeperLine(routine.keeper, me.user.id)}</Fact> : null}
      </dl>
      <div className="my-4 h-px bg-border" />
      <dl className="flex flex-col gap-3">
        <Fact label="Runs today">
          <RunsTodayFact routine={routine} />
        </Fact>
        <Fact label="Budget">
          <span>
            {routine.budget.maxCostCents !== null ? `${formatCents(routine.budget.maxCostCents)} ${routine.lanes.length ? "a lane" : "a run"}` : "Workspace default"}
            <span className="text-muted-foreground"> · {routine.lanes.length ? "one at a time in each lane" : "one at a time"}</span>
          </span>
        </Fact>
        <Fact label={monthLabel(currentMonth())}>
          <span className="flex flex-col gap-1">
            <span>
              {formatCents(monthCost)}
              <span className="text-muted-foreground">
                {" "}
                · {thisMonth} {thisMonth === 1 ? "run" : "runs"}
              </span>
            </span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Avatar size="2xs" aria-label={routine.owner.name}>
                <AvatarFallback>{initials(routine.owner.name)}</AvatarFallback>
              </Avatar>
              {routine.action.kind === "task" && team ? (
                <>
                  +
                  <TeamSquare color={team.color} icon={teamIconFor(team)} size={16} label={team.name} />
                </>
              ) : null}
              +
              <TeamSquare color="indigo" icon={Wallet01Icon} size={16} label={workspace.name} />
              <span className="ml-0.5">each charged</span>
            </span>
          </span>
        </Fact>
        <Fact label="Created">
          <span>
            {new Date(routine.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            <span className="text-muted-foreground"> · in {routine.folder.path}</span>
          </span>
        </Fact>
      </dl>
    </aside>
  );
}

function RunsTodayFact({ routine }: { routine: Routine }) {
  const width = Math.min(100, Math.round((routine.runsToday / Math.max(1, routine.limits.maxRunsPerDay)) * 100));
  return (
    <span className="flex items-center gap-3">
      <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-accent" aria-hidden>
        {routine.runsToday > 0 ? <span className="h-1.5 rounded-full bg-foreground" style={{ width: `${Math.max(4, width)}%` }} /> : null}
      </span>
      <span className="shrink-0 tabular-nums">
        {routine.runsToday} <span className="text-muted-foreground">/ {routine.limits.maxRunsPerDay}</span>
      </span>
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <dt className="w-20 shrink-0 pt-px text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-foreground">{children}</dd>
    </div>
  );
}

/** The next slot of its schedules from now, as if it were active. */
function nextScheduled(routine: Routine, now: Date): Date | null {
  const times = routine.triggers.flatMap((trigger) => (trigger.kind === "schedule" ? nextTimes(trigger.cron, trigger.timeZone, now, 1) : []));
  return times.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}
