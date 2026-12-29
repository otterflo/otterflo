import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { PanelItem } from "@otterflo/ui/components/panel-item";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Cancel01Icon, FilterHorizontalIcon, HugeiconsIcon, LeftToRightListBulletIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useNow } from "@/lib/use-now";
import { ChangeTags } from "@/features/changes/change-tags";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { ActivitySidePanel, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { useFavorites } from "@/features/side-panel/favorites";
import { FavoritesRows } from "@/features/side-panel/favorites-section";
import { PanelError, PanelLoading, PanelNote } from "@/features/side-panel/panel-state";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { filterCount, filterWords, NO_FILTER, useRoutineFilter } from "./filter";
import { RoutineFilterItems } from "./filter-menu";
import { panelRoutines, routineRow } from "./panel";
import { openRoutineId, type NewRoutineSearch } from "./paths";
import { RoutineMenuItems } from "./routine-menu";
import type { Routine } from "./types";
import { useRoutineActions } from "./use-routine-actions";
import { useRoutineRuns, useRoutines, useRoutinesLocation, useRoutineTarget } from "./use-routines";

/**
 * Routines' side panel: + New routine, then the routines that are on and the paused ones, each with
 * what starts it, what its last run did and when that was. The person's favorites among them, and the
 * team folders, where a click shows only that folder's. ··· holds the other filters.
 */
export function RoutinesSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const location = useRoutinesLocation();
  const { chosen } = useTeamFilter();
  const [filter, setFilter] = useRoutineFilter(workspace.id);
  return (
    <ActivitySidePanel
      activity="routines"
      title={<span className="truncate">Routines</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => void navigate(at.routines())}>
            <HugeiconsIcon icon={LeftToRightListBulletIcon} strokeWidth={1.5} />
            All routines
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.5} />
              Filter
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              <RoutineFilterItems />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          {/* C on Routines pages does the same (./activity.tsx). */}
          <NewRow label="New routine" selected={location.view === "new"} onOpen={() => void navigate(newRoutineTarget(chosen ?? undefined, openRoutineId(location)))} />
          {filterCount(filter) ? (
            <PinnedRow
              icon={FilterHorizontalIcon}
              label={filterWords(filter)}
              selected={false}
              end={<RowButton label="Show all routines" icon={Cancel01Icon} onClick={() => setFilter(NO_FILTER)} />}
            />
          ) : null}
        </PinnedRows>
      }
      sections={ROUTINES_SECTIONS}
    />
  );
}

/** + New routine: in the team folder that is picked, else in the folder of the routine on screen. */
export function newRoutineTarget(teamId: string | undefined, from?: string | null): ReturnType<typeof at.newRoutine> & { search: NewRoutineSearch } {
  return { ...at.newRoutine(), search: teamId ? { team: teamId } : from ? { from } : {} };
}

function usePanelRoutines() {
  const { me, workspace } = useActiveWorkspace();
  const routines = useRoutines();
  const [filter] = useRoutineFilter(workspace.id);
  const { chosen, team } = useTeamFilter();
  const shown = useMemo(() => panelRoutines(routines.data ?? [], { filter, team: chosen, readerId: me.user.id }), [routines.data, filter, chosen, me.user.id]);
  return {
    ...shown,
    team,
    filtered: filterCount(filter) > 0,
    /** There are some, and none of them is what the person looks for. */
    noMatch: Boolean(routines.data?.length) && shown.on.length + shown.paused.length === 0,
    loading: routines.isPending,
    failed: !routines.data && routines.isError,
    retry: () => void routines.refetch(),
  };
}

function RoutinesOn() {
  const { on, noMatch, loading, failed, retry, team, filtered } = usePanelRoutines();
  if (loading) return <PanelLoading rows={5} tall label="Loading routines" />;
  if (failed) return <PanelError what="routines" onRetry={retry} />;
  if (noMatch) return <PanelNote>{filtered ? "Nothing here for this filter" : `Nothing in ${team?.name ?? "this folder"} yet`}</PanelNote>;
  return <RoutineRows label="Routines that are on" routines={on} />;
}

function RoutinesPaused() {
  return <RoutineRows label="Paused routines" routines={usePanelRoutines().paused} />;
}

function RoutineRows({ label, routines }: { label: string; routines: readonly Routine[] }) {
  const { me, workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const openId = openRoutineId(useRoutinesLocation());
  const runs = useRoutineRuns();
  const now = useNow(60_000);
  const targetOf = useRoutineTarget();
  const actions = useRoutineActions();
  return (
    <ul aria-label={label} className="flex flex-col px-2">
      {routines.map((routine) => {
        const { icon, text, tags, time, working } = routineRow(routine, { readerId: me.user.id, run: runs.get(routine.id), now });
        const team = teams?.find((each) => each.id === routine.folder.teamId);
        const items = <RoutineMenuItems routine={routine} actions={actions} />;
        return (
          <li key={routine.id}>
            <ContextMenu>
              <ContextMenuTrigger
                render={
                  <PanelItem
                    title={routine.name}
                    muted={routine.state === "paused"}
                    selected={routine.id === openId}
                    time={time}
                    working={working ? "Running" : false}
                    line={{ icon, text, tags: <ChangeTags size="row" tags={tags} /> }}
                    endIcon={team ? <TeamFolderSquare team={team} size={11} /> : undefined}
                    render={<Link {...targetOf(routine)} />}
                    menu={
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<RowButton label={`More for ${routine.name}`} />} />
                        <DropdownMenuContent align="start" side="right" className="w-52">
                          {items}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    }
                  />
                }
              />
              <ContextMenuContent className="w-52">{items}</ContextMenuContent>
            </ContextMenu>
          </li>
        );
      })}
    </ul>
  );
}

function RoutineFavorites() {
  const navigate = useNavigate();
  const openId = openRoutineId(useRoutinesLocation());
  const routines = useRoutines().data;
  const targetOf = useRoutineTarget();
  return (
    <FavoritesRows
      only={(item) => item.kind === "routine"}
      isSelected={(item) => item.id === openId}
      openItem={(item) => {
        const routine = routines?.find((each) => each.id === item.id);
        if (routine) void navigate(targetOf(routine));
        return Boolean(routine);
      }}
    />
  );
}

/** Each team folder with how many routines it has. A click shows only its own, a second one all of them again. */
function RoutinesByTeam() {
  const { byTeam } = usePanelRoutines();
  return <TeamFolders filter={useTeamFilter()} count={(team) => byTeam.get(team.id)} />;
}

const ROUTINES_SECTIONS: readonly SidePanelSection[] = [
  {
    id: "on",
    label: "On",
    Body: RoutinesOn,
    // What the times at the right of the rows are.
    useAction: () => (usePanelRoutines().on.length ? "Last run" : null),
    useVisible: () => {
      const { on, noMatch, loading, failed } = usePanelRoutines();
      return on.length > 0 || noMatch || loading || failed;
    },
    useLatest: () => usePanelRoutines().on.reduce<number | null>((latest, { lastRun }) => Math.max(latest ?? 0, Date.parse(lastRun?.finishedAt ?? "") || 0), null),
  },
  { id: "paused", label: "Paused", Body: RoutinesPaused, useVisible: () => usePanelRoutines().paused.length > 0 },
  {
    id: "favorites",
    label: "Favorites",
    Body: RoutineFavorites,
    useVisible: () => {
      const { workspace } = useActiveWorkspace();
      return useFavorites(workspace.id).items.some((item) => item.kind === "routine");
    },
  },
  { id: "teamspaces", label: "Team Folders", Body: RoutinesByTeam, useVisible: useHasTeamFolders },
];
