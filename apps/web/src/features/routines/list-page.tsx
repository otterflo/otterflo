import { Link } from "@tanstack/react-router";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Face } from "@otterflo/ui/components/face";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { ListRow } from "@otterflo/ui/components/list-row";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Add01Icon, AiChat02Icon, FilterHorizontalIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { pageTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { ChangeTags } from "@/features/changes/change-tags";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { PageTop } from "@/shell/page-top";
import { errorText } from "./api";
import { CombineOffers } from "./combine-dialog";
import { canTakeOver } from "./display";
import { filterCount, filterWords, NO_FILTER, useRoutineFilter } from "./filter";
import { RoutineFilterItems } from "./filter-menu";
import { nextLine, nextWords, noRunsLeft } from "./next-run";
import { panelRoutines, routineRow } from "./panel";
import type { NewRoutineSearch } from "./paths";
import { useBringChat } from "./pointing";
import { RoutineMenuItems } from "./routine-menu";
import { StartHere } from "./start-here";
import type { Routine } from "./types";
import { useOpensWhatIsMade } from "./use-made-here";
import { useRoutineActions } from "./use-routine-actions";
import { useRoutineRuns, useRoutines, useRoutineTarget } from "./use-routines";

/*
 * All routines the person can see: the ones that are on, then the paused ones, each with what starts it,
 * when it runs next, what its last run did and when, whose it is and its folder. The side panel's team
 * folder and filter hold here too. A folder with none has a line to ask for the first one in.
 */

/** "New routine", its C in a tooltip. The C key itself is bound once, by the Routines layout (./activity.tsx). */
function NewRoutineButton({ search }: { search: NewRoutineSearch }) {
  return (
    <KeyTooltip keys="c">
      <Link {...at.newRoutine()} search={search} aria-keyshortcuts="C" className={buttonVariants({ size: "page" })}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
        New routine
      </Link>
    </KeyTooltip>
  );
}

export function AllRoutinesPage() {
  return <RoutinesPage />;
}

export function PausedRoutinesPage() {
  return <RoutinesPage onlyPaused />;
}

function RoutinesPage({ onlyPaused = false }: { onlyPaused?: boolean }) {
  const { me, workspace } = useActiveWorkspace();
  const routines = useRoutines();
  const { byId } = useTaskTeams();
  const [filter, setFilter] = useRoutineFilter(workspace.id);
  const { chosen, choose } = useTeamFilter();
  const team = chosen ? byId.get(chosen) : undefined;
  // A list is about no one thing. A new chat beside it works in the folder it shows.
  usePageAbout(null, team?.rootId);

  const { here, on, paused } = useMemo(() => {
    const all = routines.data ?? [];
    const groups = panelRoutines(all, { filter, team: chosen, readerId: me.user.id });
    return { here: all.filter((routine) => (!chosen || routine.folder.teamId === chosen) && (!onlyPaused || routine.state === "paused")), on: onlyPaused ? [] : groups.on, paused: groups.paused };
  }, [routines.data, filter, chosen, onlyPaused, me.user.id]);
  const shown = on.length + paused.length;
  const filtered = filterCount(filter) > 0;
  const startsToday = here.reduce((sum, routine) => sum + routine.runsToday, 0);
  const search: NewRoutineSearch = chosen ? { team: chosen } : {};

  const root = { icon: <ColorIcon name="routines" />, label: "Routines", render: chosen || onlyPaused ? <Link {...at.routines()} /> : undefined };
  const crumbs = [root, ...(team ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name }] : []), ...(onlyPaused ? [{ label: "Paused" }] : [])];
  const none = routines.data !== undefined && here.length === 0;
  const page = useRef<HTMLDivElement>(null);
  useOpensWhatIsMade(page, none && !onlyPaused);

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop>
        <Crumbs items={crumbs} />
      </PageTop>
      {routines.isPending ? (
        <ListLoading />
      ) : !routines.data ? (
        <EmptyState
          title="Can't show routines"
          note={errorText(routines.error)}
          action={
            <Button size="page" loading={routines.isFetching} onClick={() => void routines.refetch()}>
              Try again
            </Button>
          }
        />
      ) : none && onlyPaused ? (
        <EmptyState
          icon={<ColorIcon name="routines" size={72} />}
          title="Nothing is paused"
          note="Routines pause after three failed runs in a row, when their owner leaves, or when someone pauses them."
        />
      ) : none ? (
        <div ref={page} className="min-h-0 flex-1 overflow-y-auto">
          <StartHere title={team ? `Nothing runs on its own in ${team.name} yet` : "Nothing runs on its own yet"} search={search} focusId={team?.rootId} />
        </div>
      ) : (
        <PageBody width="list">
          <PageTitle
            count={[filtered && shown !== here.length ? `${shown} of ${here.length}` : here.length, startsToday ? `${startsToday} ${startsToday === 1 ? "run" : "runs"} today` : ""].filter(Boolean).join(" · ")}
            actions={
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <ChoiceButton icon={FilterHorizontalIcon} className="max-w-60">
                        {filtered ? filterWords(filter) : "Filter"}
                      </ChoiceButton>
                    }
                  />
                  <DropdownMenuContent align="end" className="w-52">
                    <RoutineFilterItems />
                  </DropdownMenuContent>
                </DropdownMenu>
                <NewRoutineButton search={search} />
              </>
            }
          >
            {onlyPaused ? "Paused routines" : team ? `Routines in ${team.name}` : "All routines"}
          </PageTitle>
          {/* Copies that differ only by their folder can become one routine with lanes (contracts/routines.md, "Combining copies"). */}
          {onlyPaused ? null : <CombineOffers routineIds={new Set(here.map((routine) => routine.id))} />}
          {shown === 0 ? (
            <EmptyState
              title="Nothing here for this filter"
              action={
                <Button variant="outline" size="page" onClick={() => setFilter(NO_FILTER)}>
                  Show all
                </Button>
              }
              className="flex-none pt-24"
            />
          ) : (
            <RoutineLists on={on} paused={paused} byId={byId} choose={chosen ? undefined : choose} />
          )}
        </PageBody>
      )}
    </ShortcutScope>
  );
}

function ListLoading() {
  return (
    <div className="flex flex-col gap-6 px-12 pt-6" role="status" aria-label="Loading routines">
      <span className="h-6 w-44 animate-pulse rounded-md bg-muted" />
      <div className="flex flex-col">
        {[52, 40, 60, 46].map((width) => (
          <div key={width} className="flex h-[54px] items-center gap-3 px-1">
            <span className="size-7 shrink-0 animate-pulse rounded-full bg-muted" />
            <span className="flex flex-1 flex-col gap-2">
              <span className="h-3 animate-pulse rounded bg-muted" style={{ width: `${width}%` }} />
              <span className="h-2.5 w-1/4 animate-pulse rounded bg-muted" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// The rows ----------------------------------------------------------------------------------

function RoutineLists({ on, paused, byId, choose }: { on: readonly Routine[]; paused: readonly Routine[]; byId: ReadonlyMap<string, TaskTeam>; choose?: (teamId: string) => void }) {
  const { me, workspace } = useActiveWorkspace();
  const runs = useRoutineRuns();
  const now = useNow(60_000);
  const targetOf = useRoutineTarget();
  const actions = useRoutineActions();
  const bringChat = useBringChat();
  // "Ask about this" on a row: its name goes on the message box, and the cursor into it.
  const [askedId, setAskedId] = useState<string | null>(null);
  const asked = [...on, ...paused].find((routine) => routine.id === askedId);
  usePointedAt(asked ? { kind: "routine", id: asked.id, label: asked.name, placeholder: "Ask about this routine", onClear: () => setAskedId(null) } : null);

  const row = (routine: Routine) => {
    const { tags, time, working } = routineRow(routine, { readerId: me.user.id, run: runs.get(routine.id), now, timeOf: pageTime });
    const team = byId.get(routine.folder.teamId);
    const ask = () => {
      setAskedId(routine.id === askedId ? null : routine.id);
      if (routine.id !== askedId) bringChat(routine);
    };
    return (
      <li key={routine.id}>
        <ListRow
          title={routine.name}
          picture={<Face name={routine.owner.name} className={cn(routine.pausedReason === "owner_left" && "opacity-50")} />}
          note={rowFacts(routine, me.user.id, now)}
          tags={<ChangeTags tags={tags} />}
          place={{ icon: <TeamFolderSquare team={team} size={14} />, name: routine.folder.name }}
          time={time}
          working={working ? "Running" : false}
          pointed={routine.id === askedId}
          render={<Link {...targetOf(routine)} />}
          onAsk={ask}
          actions={
            routine.pausedReason === "owner_left" && canTakeOver(routine, { userId: me.user.id, role: workspace.role }) ? (
              <Link {...targetOf(routine)} className={buttonVariants({ variant: "outline" })}>
                Take over
              </Link>
            ) : undefined
          }
          menu={
            <DropdownMenu>
              <DropdownMenuTrigger render={<RowButton label={`More for ${routine.name}`} />} />
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={ask}>
                  <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} />
                  Ask about this
                </DropdownMenuItem>
                {choose && team ? (
                  <DropdownMenuItem onClick={() => choose(team.id)}>
                    <TeamFolderSquare team={team} size={16} />
                    Only {team.name}'s
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <RoutineMenuItems routine={routine} actions={actions} />
              </DropdownMenuContent>
            </DropdownMenu>
          }
        />
      </li>
    );
  };

  return (
    <>
      {on.length ? (
        <section aria-label="Routines that are on" className="pt-5">
          <SectionTitle note={on.length} action="Last run">
            On
          </SectionTitle>
          <ul>{on.map(row)}</ul>
        </section>
      ) : null}
      {paused.length ? (
        <section aria-label="Paused routines" className="pt-6">
          <SectionTitle note={paused.length}>Paused</SectionTitle>
          <ul>{paused.map(row)}</ul>
        </section>
      ) : null}
    </>
  );
}

/**
 * A row's second line: what starts it and what comes next, or why it is paused, and what else sets it apart.
 * One line of words, so without room for all of them it loses its end and never what starts the routine.
 */
function rowFacts(routine: Routine, readerId: string, now: Date): ReactNode {
  const { text } = routineRow(routine, { readerId, now });
  const { lanes, action, combinedInto, runsToday, limits } = routine;
  const facts: ReactNode[] = [
    routine.state === "paused" && combinedInto?.name ? `Combined into ${combinedInto.name}` : text,
    nextLine(nextWords(routine, now)),
    noRunsLeft(routine) ? <span className="text-destructive">No runs left today</span> : runsToday > 0 && `${runsToday} of ${limits.maxRunsPerDay} today`,
    lanes.length > 0 && <span title={lanes.map((lane) => lane.name).join(", ")}>{lanes.length === 1 ? "1 lane" : `${lanes.length} lanes`}</span>,
    action.kind === "task" && !lanes.length && "Makes a task",
  ].filter(Boolean);
  return (
    <>
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <>
              <span className="sr-only">, </span>
              <span aria-hidden className="mx-1.5 inline-block size-[3px] rounded-full bg-current align-middle opacity-50" />
            </>
          ) : null}
          {fact}
        </Fragment>
      ))}
    </>
  );
}
