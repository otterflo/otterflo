import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { Folder01Icon, FolderOpenIcon, HugeiconsIcon, PauseCircleIcon, RepeatIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { ItemIcon } from "@/features/icons";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { ActivitySidePanel, MetaCount, NewRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { FavoritesRows } from "@/features/side-panel/favorites-section";
import { useFavorites } from "@/features/side-panel/favorites";
import { expandableKeys, PanelTree, usePanelOpen, type PanelNode } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { defaultOpenKeys, projectKey, teamspaceNodes } from "@/features/side-panel/teamspace-tree";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { routineCounts } from "./display";
import { routinesPanelGroups } from "./panel-groups";
import { parseRoutinesPath, type RoutinesLocation } from "./paths";
import type { Routine } from "./types";
import { useRoutines } from "./use-routines";

/**
 * Routines' side panel (W48; 2026-12-08 the frame every activity has): + New routine pinned, then
 * Views (the person's own across teams, and every paused one, with counts), Favorites (starred
 * routines) and Teamspaces: each teamspace's routines, those for a project under it. A teamspace's
 * name opens its routines; a routine opens its page.
 */
export function RoutinesSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const location = useRoutinesLocation();
  const routines = useRoutines();
  const nodes = useTeamspaceNodes();
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes]);
  const [, , setOpen] = usePanelOpen("routines", workspace.id, defaults);
  const viewedTeam =
    location.view === "team" ? location.teamId : location.view === "routine" ? routines.data?.find((routine) => routine.id === location.routineId)?.folder.teamId : undefined;

  return (
    <ActivitySidePanel
      activity="routines"
      title={<span className="truncate">Routines</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => setOpen(expandableKeys(nodes))}>
            <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
            Expand all team folders
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setOpen([])}>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
            Collapse all team folders
          </DropdownMenuItem>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          {/* C on Routines pages does the same (./activity.tsx). */}
          <NewRow label="New routine" selected={location.view === "new"} onOpen={() => void navigate(newRoutineTarget(viewedTeam))} />
        </PinnedRows>
      }
      sections={ROUTINES_SECTIONS}
    />
  );
}

/** + New routine: the editor, in the teamspace in view (a teamspace's routines, or a routine's). */
export function newRoutineTarget(teamId: string | undefined) {
  return { ...at.newRoutine(), search: teamId ? { team: teamId } : {} };
}

function useRoutinesLocation(): RoutinesLocation {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return parseRoutinesPath(pathname);
}

function routineRow(routine: Routine, location: RoutinesLocation, open: () => void): PanelNode {
  return {
    key: `routine:${routine.id}`,
    label: routine.name,
    icon: <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.5} aria-hidden />,
    meta: routine.state === "paused" ? <HugeiconsIcon icon={PauseCircleIcon} strokeWidth={1.75} role="img" aria-label="Paused" className="size-3.5 text-warning" /> : null,
    selected: (location.view === "routine" || location.view === "edit") && location.routineId === routine.id,
    onOpen: open,
  };
}

function useTeamspaceNodes(): PanelNode[] {
  const tree = useTreeState();
  const navigate = useNavigate();
  const location = useRoutinesLocation();
  const routines = useRoutines();
  const { teams } = useTaskTeams();
  const groups = useMemo(() => routinesPanelGroups(teams, routines.data ?? []), [teams, routines.data]);
  return useMemo(
    () =>
      teamspaceNodes(groups.teams, {
        item: (routine) => routineRow(routine, location, () => void navigate(at.routine(routine))),
        project: ({ project, items }) => ({
          key: projectKey(project.id),
          label: project.name,
          icon: <ItemIcon nodeId={nodeAtPath(tree, project.path)?.id} fallback={<ProjectIcon />} />,
          meta: <MetaCount value={items.length} />,
          children: items.map((routine) => routineRow(routine, location, () => void navigate(at.routine(routine)))),
        }),
        teamMeta: (group) => (routines.isSuccess ? <MetaCount value={group.count} /> : null),
        teamOpen: (team) => () => void navigate(at.teamRoutines(team)),
        teamSelected: (team) => location.view === "team" && location.teamId === team.id,
      }),
    [groups, location, routines.isSuccess, tree],
  );
}

function TeamspacesRows() {
  const { workspace } = useActiveWorkspace();
  const { loading } = useTaskTeams();
  const nodes = useTeamspaceNodes();
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes]);
  const [open, toggle] = usePanelOpen("routines", workspace.id, defaults);
  return <PanelTree label="Team Folders" nodes={nodes} open={open} onToggle={toggle} loading={loading} />;
}

/** Your routines and Paused, each with how many: the lists the Routines page shows. */
function ViewsRows() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const location = useRoutinesLocation();
  const routines = useRoutines();
  const counts = useMemo(() => routineCounts(routines.data ?? [], me.user.id), [routines.data, me.user.id]);
  const loaded = routines.isSuccess;
  const nodes: PanelNode[] = [
    {
      key: "yours",
      label: "Your routines",
      icon: <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} aria-hidden />,
      meta: loaded ? <MetaCount value={counts.yours} /> : null,
      selected: location.view === "yours",
      onOpen: () => void navigate(at.routines()),
    },
    {
      key: "paused",
      label: "Paused",
      icon: <HugeiconsIcon icon={PauseCircleIcon} strokeWidth={1.5} aria-hidden />,
      meta: loaded ? <MetaCount value={counts.paused} tone="warning" /> : null,
      selected: location.view === "paused",
      onOpen: () => void navigate(at.pausedRoutines()),
    },
  ];
  const [open, toggle] = usePanelOpen("routines-views", workspace.id, NONE);
  return <PanelTree label="Views" nodes={nodes} open={open} onToggle={toggle} />;
}

const NONE: readonly string[] = [];

function RoutineFavorites() {
  const location = useRoutinesLocation();
  return (
    <FavoritesRows
      only={(item) => item.kind === "routine"}
      isSelected={(item) => item.kind === "routine" && (location.view === "routine" || location.view === "edit") && location.routineId === item.id}
    />
  );
}

const ROUTINES_SECTIONS: readonly SidePanelSection[] = [
  { id: "views", label: "Views", Body: ViewsRows },
  {
    id: "favorites",
    label: "Favorites",
    Body: RoutineFavorites,
    useVisible: () => {
      const { workspace } = useActiveWorkspace();
      return useFavorites(workspace.id).items.some((item) => item.kind === "routine");
    },
  },
  {
    id: "teamspaces",
    label: "Team Folders",
    Body: TeamspacesRows,
    useLatest: () => (useRoutines().data ?? []).reduce<number | null>((latest, routine) => Math.max(latest ?? 0, Date.parse(routine.updatedAt) || 0), null),
  },
];
