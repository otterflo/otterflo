import { ItemIcon } from "@/features/icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@otterflo/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, CheckmarkSquare02Icon, HugeiconsIcon, UnfoldLessIcon, UnfoldMoreIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { at } from "@/lib/links";
import { OPEN_STATUSES } from "./board";
import { useMyTasks } from "./my-tasks-data";
import { projectsQuery, taskQuery, tasksQuery, useWorkspaceTasks } from "./queries";
import { TaskTeamSquare, useTaskTeams, type TaskTeam } from "./task-bits";
import { ProjectIcon, TasksIcon } from "./work-icons";
import { parseTasksPath, type TasksLocation } from "./task-paths";
import { tasksUi } from "./tasks-ui";
import type { Project } from "./types";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";

const OPEN = new Set<string>(OPEN_STATUSES);

/**
 * The Work side panel (W13; the activity was "Tasks"): My tasks, All tasks and All projects across the workspace, then
 * the person's projects, then each team with its board and projects. Teams open and close like folders, remembered on this device.
 */
export function TasksSidePanel() {
  const { me, workspace } = useActiveWorkspace();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const location = parseTasksPath(pathname);
  const { teams, loading: teamsLoading } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id));
  const mine = useMyTasks(workspace.id);
  // Every task the person can see: the same query My tasks and the files tree keep current.
  const allTasks = useWorkspaceTasks(workspace.id);
  const allOpen = (allTasks.data ?? []).filter((task) => task.status && OPEN.has(task.status)).length;
  const viewedTask = useQuery({
    ...taskQuery(workspace.id, location.view === "task" ? location.taskId : ""),
    enabled: location.view === "task",
  });
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.tasks.${workspace.id}.teams-open`, [], isStringArray);

  // The team in view: the board's, the project's or the task's.
  const projectsById = useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project])), [projects.data]);
  const currentTeamId = teamOf(location, projectsById, viewedTask.data?.teamId ?? null);

  // Opening a team's screen opens its folder in the panel.
  useEffect(() => {
    if (currentTeamId && !expanded.includes(currentTeamId)) setExpanded((open) => [...open, currentTeamId]);
  }, [currentTeamId]);

  const activeProjects = (projects.data ?? []).filter((project) => project.status !== "completed" && project.status !== "canceled" && !project.error).length;

  const yourProjects = useMemo(() => {
    const active = (projects.data ?? []).filter((project) => project.status !== "completed" && project.status !== "canceled" && !project.error);
    return active.sort(
      (a, b) => Number(b.lead?.id === me.user.id) - Number(a.lead?.id === me.user.id) || a.name.localeCompare(b.name),
    );
  }, [projects.data, me.user.id]);

  const toggle = (teamId: string) =>
    setExpanded((open) => (open.includes(teamId) ? open.filter((id) => id !== teamId) : [...open, teamId]));

  return (
    <>
      <SidePanelHeader
        menu={
          <>
            <DropdownMenuItem onClick={() => setExpanded(teams.map((team) => team.id))}>
              <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.5} />
              Expand all teams
            </DropdownMenuItem>
            <DropdownMenuItem disabled={expanded.length === 0} onClick={() => setExpanded([])}>
              <HugeiconsIcon icon={UnfoldLessIcon} strokeWidth={1.5} />
              Collapse all teams
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <RefreshMenuItem />
          </>
        }
      >
        Tasks
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="New task"
                onClick={() => tasksUi.openQuickCreate({ teamId: currentTeamId ?? undefined })}
              />
            }
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} className="size-4" />
          </TooltipTrigger>
          <TooltipContent>New task · C</TooltipContent>
        </Tooltip>
      </SidePanelHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={location.view === "my-tasks"} className="font-medium" render={<Link {...at.tasks()} />}>
                <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} />
                <span>My tasks</span>
              </SidebarMenuButton>
              {mine.count > 0 ? <SidebarMenuBadge>{mine.count}</SidebarMenuBadge> : null}
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={location.view === "all-tasks"} className="font-medium" render={<Link {...at.allTasks()} />}>
                <TasksIcon />
                <span>All tasks</span>
              </SidebarMenuButton>
              {allTasks.data ? <SidebarMenuBadge>{allOpen}</SidebarMenuBadge> : null}
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={location.view === "all-projects"} className="font-medium" render={<Link {...at.allProjects()} />}>
                <ProjectIcon />
                <span>All projects</span>
              </SidebarMenuButton>
              {projects.data ? <SidebarMenuBadge>{activeProjects}</SidebarMenuBadge> : null}
            </SidebarMenuItem>
          </SidebarMenu>

          {yourProjects.length > 0 ? (
            <>
              <SidebarGroupLabel>Your projects</SidebarGroupLabel>
              <SidebarMenu>
                {yourProjects.map((project) => (
                  <SidebarMenuItem key={project.id}>
                    <SidebarMenuButton
                      isActive={location.view === "project" && location.projectId === project.id}
                      className="font-medium"
                      render={<Link {...at.project(project)} />}
                    >
                      <ItemIcon nodeId={project.nodeId} icon={project.icon} fallback={<ProjectIcon />} />
                      <span>{project.name}</span>
                    </SidebarMenuButton>
                    <SidebarMenuBadge>
                      {project.progress.done}/{project.progress.total}
                    </SidebarMenuBadge>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </>
          ) : null}

          <SidebarGroupLabel>Teamspaces</SidebarGroupLabel>
          <SidebarMenu>
            {teamsLoading
              ? Array.from({ length: 3 }, (_, index) => <SidebarMenuSkeleton key={index} showIcon />)
              : teams.map((team) => (
                  <TeamRows
                    key={team.id}
                    team={team}
                    open={expanded.includes(team.id)}
                    location={location}
                    viewedTeamId={location.view === "task" ? (viewedTask.data?.teamId ?? null) : null}
                    projectCount={(projects.data ?? []).filter((project) => project.teamId === team.id).length}
                    onToggle={() => toggle(team.id)}
                  />
                ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </>
  );
}

function teamOf(location: TasksLocation, projects: ReadonlyMap<string, Project>, taskTeamId: string | null): string | null {
  switch (location.view) {
    case "team":
    case "team-projects":
      return location.teamId;
    case "project":
      return projects.get(location.projectId)?.teamId ?? null;
    case "task":
      return taskTeamId;
    default:
      return null;
  }
}

/** A team folder row and, while open, its board and projects. */
function TeamRows({
  team,
  open,
  location,
  viewedTeamId,
  projectCount,
  onToggle,
}: {
  team: TaskTeam;
  open: boolean;
  location: TasksLocation;
  viewedTeamId: string | null;
  projectCount: number;
  onToggle: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const tasks = useQuery({ ...tasksQuery(workspace.id, { teamId: team.id }), enabled: open });
  const openCount = (tasks.data ?? []).filter((task) => task.status && OPEN.has(task.status)).length;
  const boardActive = (location.view === "team" && location.teamId === team.id) || viewedTeamId === team.id;
  const projectsActive = location.view === "team-projects" && location.teamId === team.id;

  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton className="pr-1.5 pl-1 font-medium" aria-expanded={open} onClick={onToggle}>
          <span className="flex w-4 shrink-0 justify-center">
            <HugeiconsIcon
              icon={open ? ArrowDown01Icon : ArrowRight01Icon}
              strokeWidth={1.75}
              aria-hidden
              className="size-3.5 text-muted-foreground"
            />
          </span>
          <TaskTeamSquare team={team} size={16} />
          <span>{team.name}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open ? (
        <>
          <SidebarMenuItem>
            <SidebarMenuButton isActive={boardActive} className="pl-6.5 font-medium" render={<Link {...at.team(team)} />}>
              <TasksIcon />
              <span>Tasks</span>
            </SidebarMenuButton>
            {tasks.data ? <SidebarMenuBadge>{openCount}</SidebarMenuBadge> : null}
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={projectsActive}
              className="pl-6.5 font-medium"
              render={<Link {...at.teamProjects(team)} />}
            >
              <ProjectIcon />
              <span>Projects</span>
            </SidebarMenuButton>
            <SidebarMenuBadge>{projectCount}</SidebarMenuBadge>
          </SidebarMenuItem>
        </>
      ) : null}
    </>
  );
}
