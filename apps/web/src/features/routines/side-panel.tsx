import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@otterflo/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, PauseCircleIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { TaskTeamSquare, useTaskTeams } from "@/features/tasks/task-bits";
import { routineCounts } from "./display";
import { parseRoutinesPath } from "./paths";
import { useRoutines } from "./use-routines";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";

/**
 * The Routines side panel (W48): the person's own across teams and every paused one, then each
 * team folder with how many it holds. The founder's answer to "where are routines listed" was
 * both: "Yours" across teams, and each team folder its own.
 */
export function RoutinesSidePanel() {
  const { me } = useActiveWorkspace();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const location = parseRoutinesPath(pathname);
  const navigate = useNavigate();
  const routines = useRoutines();
  const { teams, byId, loading } = useTaskTeams();
  const counts = useMemo(() => routineCounts(routines.data ?? [], me.user.id), [routines.data, me.user.id]);
  const loaded = routines.isSuccess;
  const viewedTeam = location.view === "team" ? byId.get(location.teamId) : undefined;

  const count = (value: number, warn = false) =>
    loaded ? (
      <span className={cn("shrink-0 text-xs tabular-nums", warn && value > 0 ? "text-warning" : "text-muted-foreground group-data-active/menu-button:text-selected-foreground")}>{value}</span>
    ) : null;

  return (
    <>
      <SidePanelHeader menu={<RefreshMenuItem />}>
        Routines
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="New routine"
                onClick={() => void navigate({ ...at.newRoutine(), search: viewedTeam ? { team: viewedTeam.id } : {} })}
              />
            }
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} className="size-4" />
          </TooltipTrigger>
          <TooltipContent>New routine · C</TooltipContent>
        </Tooltip>
      </SidePanelHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={location.view === "yours"} render={<Link {...at.routines()} />}>
                <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} />
                <span className="min-w-0 flex-1 truncate">Yours</span>
                {count(counts.yours)}
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={location.view === "paused"} render={<Link {...at.pausedRoutines()} />}>
                <HugeiconsIcon icon={PauseCircleIcon} strokeWidth={1.5} />
                <span className="min-w-0 flex-1 truncate">Paused</span>
                {count(counts.paused, true)}
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>

          <SidebarGroupLabel>Teamspaces</SidebarGroupLabel>
          <SidebarMenu>
            {loading
              ? Array.from({ length: 3 }, (_, index) => <SidebarMenuSkeleton key={index} showIcon />)
              : teams.map((team) => (
                  <SidebarMenuItem key={team.id}>
                    <SidebarMenuButton isActive={location.view === "team" && location.teamId === team.id} render={<Link {...at.teamRoutines(team)} />}>
                      <TaskTeamSquare team={team} size={16} />
                      <span className="min-w-0 flex-1 truncate">{team.name}</span>
                      {count(counts.byTeam.get(team.id) ?? 0)}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}
