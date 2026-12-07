import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Popover, PopoverContent, PopoverFooter, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, GitPullRequestIcon, HugeiconsIcon, RoboticIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { taskBranchesQuery } from "@/features/github/api";
import { PlaceList } from "@/features/run-locations/place-picker";
import { AUTO_WHERE } from "@/features/run-locations/choices";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { SpokenAs } from "@/features/chats/working-word";
import { errorMessage, tasksApi } from "./api";
import {
  groupLine,
  isMovable,
  movedText,
  placeOf,
  placePhrase,
  progressText,
  runGroups,
  runKeys,
  runState,
  useMoveRuns,
  type RunGroup,
  type RunGroupEntry,
  type RunStateTone,
} from "./batch-runs";
import type { Run } from "./types";

/*
 * The board's run strip for runs started together (contracts/github.md, "Running several at
 * once"): "8 runs started · 3 on Alex's MacBook Pro, 5 in Otterflo cloud", and opened, each run
 * with its task, its place, its state and its pull request. Runs that are working or waiting can
 * be picked and moved together ("Move to…"); one run's own move stays where it was.
 */

const runQuery = (workspaceId: string, runId: string) => ({
  queryKey: runKeys.run(workspaceId, runId),
  queryFn: () => tasksApi.getRun(runId),
  staleTime: 5_000,
  // While it works or waits, its state and place change; after that it is done changing.
  refetchInterval: (query: { state: { data?: Run } }) => (query.state.data && !isMovable(query.state.data) ? false : 10_000),
});

/** Every group this device started in the workspace, newest first. Nothing without one. */
export function RunGroupStrip({ workspaceId, workspaceName, className }: { workspaceId: string; workspaceName: string; className?: string }) {
  const store = runGroups(workspaceId);
  const groups = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (groups.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {groups.map((group) => (
        <RunGroupCard
          key={group.id}
          group={group}
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          onDismiss={() => store.dismiss(group.id)}
          onMoved={(moved) => store.moved(group.id, moved)}
        />
      ))}
    </div>
  );
}

export function RunGroupCard({
  group,
  workspaceId,
  workspaceName,
  onDismiss,
  onMoved,
  defaultOpen = false,
  defaultPicked = [],
}: {
  group: RunGroup;
  workspaceId: string;
  workspaceName: string;
  onDismiss: () => void;
  onMoved: (moved: Array<{ runId: string; run: Run }>) => void;
  defaultOpen?: boolean;
  defaultPicked?: readonly string[];
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(defaultOpen);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(defaultPicked));
  const results = useQueries({ queries: group.entries.map((entry) => runQuery(workspaceId, entry.runId)) });
  const runs = results.map((result) => result.data ?? null);
  const loaded = runs.filter((run): run is Run => run !== null);
  const movable = new Set(loaded.filter(isMovable).map((run) => run.id));
  const pickedRuns = loaded.filter((run) => picked.has(run.id) && movable.has(run.id));
  const move = useMoveRuns(workspaceId);

  const moveTo = (where: string, done: () => void) =>
    move.mutate(
      { runIds: pickedRuns.map((run) => run.id), where },
      {
        onSuccess: (result) => {
          for (const { run } of result.moved) queryClient.setQueryData(runKeys.run(workspaceId, run.id), run);
          onMoved(result.moved);
          setPicked(new Set());
          done();
          const titled = (runId: string) => group.entries.find((entry) => entry.runId === runId);
          const skipped = result.skipped.map(({ runId, reason }) => ({ key: runId, label: titled(runId)?.taskId ?? "A run", title: titled(runId)?.title ?? "", reason }));
          const notify = result.moved.length ? toast.success : toast.error;
          notify(movedText(result), skipped.length ? { description: <SkippedReasons items={skipped} /> } : undefined);
        },
        onError: (error) => toast.error("Couldn't move the runs", { description: errorMessage(error) }),
      },
    );

  return (
    <section aria-label="Runs started together" className="flex flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="flex h-10 items-center gap-2 pr-1.5 pl-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-agent-tint text-agent-foreground">
            <HugeiconsIcon icon={RoboticIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-foreground">{groupLine(loaded, group.entries.length)}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{progressText(loaded)}</span>
        </button>
        <Button variant="ghost" size="icon-sm" aria-label="Hide these runs" onClick={onDismiss}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
        </Button>
      </div>
      {open ? (
        <>
          <ul className="flex flex-col border-t border-border">
            {group.entries.map((entry, index) => (
              <RunGroupItem
                key={entry.runId}
                entry={entry}
                run={runs[index] ?? null}
                workspaceId={workspaceId}
                picked={picked.has(entry.runId)}
                onPick={(on) =>
                  setPicked((current) => {
                    const next = new Set(current);
                    if (on) next.add(entry.runId);
                    else next.delete(entry.runId);
                    return next;
                  })
                }
              />
            ))}
          </ul>
          {movable.size > 0 ? (
            <div className="flex h-10 items-center gap-2 border-t border-border bg-muted/40 px-3">
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {pickedRuns.length ? `${pickedRuns.length} picked` : "Pick runs that are working or waiting to move them"}
              </span>
              {pickedRuns.length ? (
                <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
                  Clear
                </Button>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => setPicked(new Set(movable))}>
                  Pick all
                </Button>
              )}
              <MoveRunsButton
                workspaceId={workspaceId}
                workspaceName={workspaceName}
                runs={pickedRuns}
                moving={move.isPending}
                onMove={moveTo}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const TONE_DOT: Record<RunStateTone, string> = {
  working: "bg-agent",
  waiting: "bg-warning",
  done: "bg-success",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground/60",
};

/** One run of the group: pick, task, place, state, pull request. */
export function RunGroupItem({
  entry,
  run,
  workspaceId,
  picked,
  onPick,
}: {
  entry: RunGroupEntry;
  run: Run | null;
  workspaceId: string;
  picked: boolean;
  onPick: (on: boolean) => void;
}) {
  const branches = useQuery({ ...taskBranchesQuery(workspaceId, entry.taskId), enabled: Boolean(run) });
  const pull = branches.data?.find((branch) => branch.pullRequest)?.pullRequest ?? null;
  const place = run ? placeOf(run) : null;
  const state = run ? runState(run) : null;
  const canPick = run ? isMovable(run) : false;
  return (
    <li className="flex h-9 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
      <span className="flex w-4 shrink-0 justify-center">
        {canPick ? <Checkbox checked={picked} onCheckedChange={(on) => onPick(Boolean(on))} aria-label={`Pick ${entry.taskId}`} /> : null}
      </span>
      <Link
        {...at.task({ id: entry.taskId, title: entry.title })}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-sm outline-none hover:underline focus-visible:bg-accent"
      >
        <span className="w-[52px] shrink-0 truncate text-xs text-muted-foreground">{entry.taskId}</span>
        <span className="min-w-0 truncate font-medium text-foreground">{entry.title}</span>
      </Link>
      <span className="w-[176px] shrink-0 truncate text-xs text-muted-foreground">{place ? placePhrase(place) : run ? "Finding a place" : ""}</span>
      <span className="flex w-[124px] shrink-0 items-center gap-1.5 text-xs text-foreground">
        {state ? (
          <>
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[state.tone], state.tone === "working" && "animate-pulse")} />
            <span className="truncate">
              <SpokenAs spoken={state.spoken}>{state.label}</SpokenAs>
            </span>
          </>
        ) : (
          <span className="h-3 w-16 animate-pulse rounded-sm bg-muted" />
        )}
      </span>
      <span className="flex w-14 shrink-0 justify-end">
        {pull ? (
          <a
            href={pull.url}
            target="_blank"
            rel="noreferrer"
            className="flex h-5 items-center gap-1 rounded-sm px-1 text-xs text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
            aria-label={`Pull request #${pull.number}`}
          >
            <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.5} aria-hidden className={cn("size-3.5", pull.state === "merged" ? "text-[#8250df]" : pull.state === "closed" ? "text-destructive" : "text-success")} />
            #{pull.number}
          </a>
        ) : null}
      </span>
    </li>
  );
}

/** "Move to…": the place picker for the picked runs, Automatic first. */
function MoveRunsButton({
  workspaceId,
  workspaceName,
  runs,
  moving,
  onMove,
}: {
  workspaceId: string;
  workspaceName: string;
  runs: readonly Run[];
  moving: boolean;
  onMove: (where: string, done: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [where, setWhere] = useState<string>(AUTO_WHERE);
  const agent = runs[0]?.agent.id ?? null;
  const choices = usePlaceChoices(workspaceId, agent, { enabled: open });
  const count = runs.length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" disabled={count === 0} />}>Move to…</PopoverTrigger>
      <PopoverContent align="end" className="w-[400px] max-w-[calc(100vw-24px)] p-1.5">
        <PopoverTitle className="sr-only">Move {count} runs</PopoverTitle>
        {choices.choices ? (
          <PlaceList
            places={choices.choices.places}
            order={choices.choices.order}
            value={where}
            onChange={setWhere}
            workspaceName={workspaceName}
            harness={agent}
            label="Move to"
          />
        ) : (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">{choices.loaded ? "No other place can take these runs." : "Loading the places"}</p>
        )}
        <PopoverFooter>
          <span className="min-w-0 truncate text-xs text-muted-foreground">Their branches are pushed first, so the code moves too</span>
          <Button loading={moving} disabled={!choices.choices || count === 0} onClick={() => onMove(where, () => setOpen(false))}>
            Move {count} {count === 1 ? "run" : "runs"}
          </Button>
        </PopoverFooter>
      </PopoverContent>
    </Popover>
  );
}

/** A toast's "Why" list: each task or run that was skipped, and why, in the API's words. */
export function SkippedReasons({ items, initiallyOpen = false }: { items: ReadonlyArray<{ key: string; label: string; title: string; reason: string }>; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const shown = useMemo(() => items.slice(0, 20), [items]);
  return (
    <div className="flex flex-col gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
        {open ? "Hide why" : `Why ${items.length === 1 ? "one was" : `${items.length} were`} skipped`}
      </button>
      {open ? (
        <ul className="flex flex-col gap-0.5 text-xs">
          {shown.map((item) => (
            <li key={item.key} className="flex min-w-0 gap-1.5">
              <span className="shrink-0 font-medium text-foreground">{item.label}</span>
              <span className="min-w-0 text-muted-foreground">{item.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
