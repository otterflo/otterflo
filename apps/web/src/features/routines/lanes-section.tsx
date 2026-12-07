import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Alert02Icon, Cancel01Icon, CheckmarkSquare02Icon, Clock01Icon, HugeiconsIcon, InboxIcon, LockKeyIcon, SkipForwardIcon, Tick02Icon, Undo02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { laneCounts, laneRows, resultLabel, resultMark, type ResultMark } from "./lanes";
import type { Firing, PersonRef, Routine, RoutineResult } from "./types";

/*
 * A routine's lanes on its page (W141b): a row per lane with the folder it is kept to, who keeps
 * it, its last result and its last 8 as bars; and each firing's lanes as states (done, waiting for
 * review, failed, late). Only an agent working gets the halftone sea; late is amber with the
 * warning triangle.
 */

const MARK_ICONS: Partial<Record<ResultMark, IconSvgElement>> = {
  queued: Clock01Icon,
  waiting: InboxIcon,
  late: Alert02Icon,
  kept: Tick02Icon,
  rewound: Undo02Icon,
  failed: Cancel01Icon,
  skipped: SkipForwardIcon,
};

const MARK_TEXT: Record<ResultMark, string> = {
  queued: "text-muted-foreground",
  running: "text-tint-foreground",
  waiting: "text-foreground",
  late: "text-warning",
  kept: "text-success",
  rewound: "text-muted-foreground",
  failed: "text-destructive",
  skipped: "text-muted-foreground",
};

/** A result's mark: the halftone sea while its agent works, else its icon. */
export function ResultMarkIcon({ mark, className }: { mark: ResultMark; className?: string }) {
  if (mark === "running") return <HalftoneSea state="working" size="glyph" className={className} />;
  return <HugeiconsIcon icon={MARK_ICONS[mark] ?? Tick02Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", mark === "waiting" ? "text-muted-foreground" : MARK_TEXT[mark], className)} />;
}

const BAR: Record<ResultMark, string> = {
  queued: "h-1.5 bg-border-focus",
  running: "h-3.5 bg-tint-foreground/60",
  waiting: "h-3.5 bg-border-focus",
  late: "h-3.5 bg-warning",
  kept: "h-3.5 bg-success",
  rewound: "h-3.5 bg-muted-foreground/40",
  failed: "h-3.5 bg-destructive",
  skipped: "h-1.5 bg-border-focus",
};

const BAR_WORDS: Record<ResultMark, string> = {
  queued: "waiting to start",
  running: "running",
  waiting: "waiting for review",
  late: "late",
  kept: "kept",
  rewound: "rewound",
  failed: "failed",
  skipped: "skipped",
};

/** A lane's last results as bars, oldest at the left (W141b's "Last 8 Mondays"). */
function HealthBars({ results }: { results: readonly RoutineResult[] }) {
  const shown = [...results].reverse();
  const words = shown.map((result) => BAR_WORDS[resultMark(result)]).join(", ");
  return (
    <span className="flex h-3.5 w-24 shrink-0 items-end gap-0.75" role="img" aria-label={shown.length ? `Last ${shown.length}: ${words}` : "No results yet"}>
      {shown.map((result) => (
        <span key={result.id} className={cn("w-1 shrink-0 rounded-[1px]", BAR[resultMark(result)])} title={BAR_WORDS[resultMark(result)]} />
      ))}
    </span>
  );
}

function Person({ person, you }: { person: PersonRef; you: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Avatar size="2xs" aria-hidden>
        <AvatarFallback>{initials(person.name)}</AvatarFallback>
      </Avatar>
      <span className="truncate">{you ? "You" : person.name.split(/\s+/)[0]}</span>
    </span>
  );
}

/** A result's line, linking its task when it has one. */
function ResultLine({ result, viewerId }: { result: RoutineResult; viewerId: string }) {
  const mark = resultMark(result);
  const label = resultLabel(result, viewerId);
  const text = <span className={cn("truncate", mark === "running" && "font-medium", MARK_TEXT[mark])}>{label}</span>;
  const body: ReactNode = (
    <>
      <ResultMarkIcon mark={mark} />
      {result.taskId ? <span className="shrink-0 text-foreground">{result.taskId}</span> : null}
      {text}
    </>
  );
  if (result.taskId) {
    return (
      <Link {...at.task({ id: result.taskId })} title={result.error ?? undefined} className="flex min-w-0 items-center gap-1.5 outline-none hover:underline focus-visible:underline">
        {body}
      </Link>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={result.error ?? undefined}>
      {body}
    </span>
  );
}

/** The lanes as rows: the folder each is kept to, who keeps it, its last result and its health. */
export function LanesTable({ routine, firings, viewerId, loading }: { routine: Routine; firings: readonly Firing[]; viewerId: string; loading: boolean }) {
  const { byId } = useTaskTeams();
  const rows = laneRows(routine.lanes, firings);
  const last = firings.find((firing) => firing.results?.some((result) => result.lane));
  return (
    <section className="flex flex-col gap-2" aria-label="Lanes">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">Lanes</h2>
        <span className="truncate text-xs text-muted-foreground">
          {routine.lanes.length} {routine.lanes.length === 1 ? "folder" : "folders"}, a run in each at every firing
          {last?.results?.length ? ` · last firing: ${laneCounts(last.results)}` : ""}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex h-7.5 items-center gap-3 border-b border-border bg-sidebar px-3 text-xs font-medium text-muted-foreground">
          <span className="w-48 shrink-0">Lane</span>
          <span className="w-28 shrink-0">Keeps</span>
          <span className="min-w-0 flex-1">Last result</span>
          <span className="w-24 shrink-0">Last 8</span>
        </div>
        {loading ? (
          <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">Loading lanes</div>
        ) : (
          rows.map(({ lane, last: result, recent }) => {
            const team = lane.folder ? byId.get(lane.folder.teamId) : undefined;
            const keeper = lane.keeper ?? routine.keeper ?? routine.owner;
            const holder = result?.holder && result.holder.userId !== keeper.userId && (result.state === "review" || result.state === "running") ? result.holder : null;
            return (
              <div key={lane.id} className={cn("flex h-11 items-center gap-3 border-b border-border px-3 last:border-b-0", result?.state === "running" && "bg-tint")}>
                <span className="flex w-48 shrink-0 items-center gap-2">
                  <TeamSquare color={team?.color} icon={team ? teamIconFor(team) : undefined} size={20} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-foreground">{lane.name}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
                      <span className="truncate">{lane.folder ? `Only ${lane.folder.path}` : "Its folder is gone"}</span>
                    </span>
                  </span>
                </span>
                <span className="flex w-28 shrink-0 items-center gap-1 text-xs text-foreground">
                  <Person person={keeper} you={keeper.userId === viewerId} />
                  {holder ? <span className="shrink-0 text-muted-foreground">→ {holder.userId === viewerId ? "you" : holder.name.split(/\s+/)[0]}</span> : null}
                </span>
                <span className="flex min-w-0 flex-1 items-center text-xs">
                  {result ? <ResultLine result={result} viewerId={viewerId} /> : <span className="text-muted-foreground">No runs yet</span>}
                </span>
                <HealthBars results={recent} />
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

/** A firing's lanes, each with its state; past four, their counts. */
export function LaneStates({ results, viewerId }: { results: readonly RoutineResult[]; viewerId: string }) {
  if (results.length > 4) {
    return <span className="shrink-0 truncate text-xs text-muted-foreground">{laneCounts(results)}</span>;
  }
  return (
    <span className="flex min-w-0 shrink items-center gap-1">
      {results.map((result) => {
        const mark = resultMark(result);
        return (
          <span
            key={result.id}
            title={`${result.lane?.name ?? "Result"}: ${resultLabel(result, viewerId)}`}
            className={cn("flex h-5 max-w-36 min-w-0 items-center gap-1 rounded-sm border border-border px-1.5 text-xs", mark === "running" && "border-transparent bg-tint")}
          >
            <ResultMarkIcon mark={mark} className="size-3" />
            <span className="truncate text-foreground">{result.lane?.name ?? resultLabel(result, viewerId)}</span>
          </span>
        );
      })}
    </span>
  );
}

/** The lanes' facts: "For 3 lanes, one folder each". */
export function LanesFact({ routine }: { routine: Routine }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-2">
        <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
        A task in each lane's folder
      </span>
      <span className="text-xs text-muted-foreground">
        {routine.lanes.length} {routine.lanes.length === 1 ? "lane" : "lanes"}, each run kept to its folder · {routine.limits.maxLanesAtOnce} at once
      </span>
    </span>
  );
}
