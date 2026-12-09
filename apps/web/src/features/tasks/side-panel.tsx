import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { CheckmarkSquare02Icon, Folder01Icon, FolderOpenIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, pathOf } from "@/lib/tree/tree-state";
import { fileRole } from "@/features/files/display-name";
import { ItemIcon } from "@/features/icons";
import { ActivitySidePanel, MetaCount, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { FavoritesRows, type FavoritesFilter } from "@/features/side-panel/favorites-section";
import { useFavorites, type Favorite } from "@/features/side-panel/favorites";
import { expandableKeys, PanelTree, usePanelOpen, type PanelNode } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { defaultOpenKeys, projectKey, teamKey, teamspaceNodes } from "@/features/side-panel/teamspace-tree";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { useMyTasks } from "./my-tasks-data";
import { isActiveProject, tasksPanelGroups, yourProjects } from "./panel-groups";
import { projectsQuery, taskQuery, useWorkspaceTasks } from "./queries";
import { useTaskFiles } from "./task-files";
import { useTaskTeams } from "./task-bits";
import { parseTasksPath, type TasksLocation } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import type { Project } from "./types";
import { ProjectIcon, TasksIcon } from "./work-icons";
import { OPEN_STATUSES } from "./board";

const OPEN = new Set<string>(OPEN_STATUSES);

/**
 * Tasks' side panel (W13; 2026-12-08 the frame every activity has): + New task, + New project, My
 * tasks, All tasks and All projects pinned (the last three with their counts), then Your projects (those the person leads), Favorites (starred
 * projects and tasks) and Teamspaces: each teamspace's projects under a "Projects" label, each
 * opening its board, then under "Not in a project" its own Tasks board. Rows are boards and
 * projects, never single tasks.
 */
export function TasksSidePanel() {
  const { workspace } = useActiveWorkspace();
  const location = useTasksLocation();
  const viewedTeamId = useViewedTeamId(location);
  const nodes = useTeamspaceNodes(location, viewedTeamId);
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes]);
  const [, , setOpen] = usePanelOpen("tasks", workspace.id, defaults);

  return (
    <ActivitySidePanel
      activity="tasks"
      title={<span className="truncate">Tasks</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => setOpen(expandableKeys(nodes))}>
            <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
            Expand all teamspaces
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setOpen([])}>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
            Collapse all teamspaces
          </DropdownMenuItem>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={<TasksPinnedRows location={location} />}
      sections={TASKS_SECTIONS}
    />
  );
}

function useTasksLocation(): TasksLocation {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return parseTasksPath(pathname);
}

/**
 * What + New task starts with: the teamspace and project in view (a board's teamspace, a project
 * and its teamspace, a task's), as C does on these pages. Nothing elsewhere: the composer asks.
 */
export function newTaskDefaults(
  location: TasksLocation,
  known: { project?: Pick<Project, "id" | "teamId"> | null; task?: { teamId: string | null; projectId: string | null } | null },
): ComposerDefaults {
  const from = (teamId: string | null | undefined, projectId?: string | null): ComposerDefaults => ({
    ...(teamId ? { teamId } : {}),
    ...(projectId ? { projectId } : {}),
  });
  switch (location.view) {
    case "team":
    case "team-projects":
      return from(location.teamId);
    case "project":
      return from(known.project?.teamId, location.projectId);
    case "task":
      return from(known.task?.teamId, known.task?.projectId);
    default:
      return {};
  }
}

/** + New task and + New project open the composer and the new project dialog, in the teamspace and project in view. */
export function openNewTask(defaults: ComposerDefaults): void {
  tasksUi.openQuickCreate(defaults);
}

export function openNewProject(defaults: ComposerDefaults): void {
  tasksUi.openCreateProject(defaults.teamId ? { teamId: defaults.teamId } : {});
}

function useNewTaskDefaults(location: TasksLocation): ComposerDefaults {
  const { workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const viewedTask = useQuery({ ...taskQuery(workspace.id, location.view === "task" ? location.taskId : ""), enabled: location.view === "task" });
  const project = location.view === "project" ? projects.data?.find((candidate) => candidate.id === location.projectId) : null;
  return newTaskDefaults(location, { project, task: viewedTask.data ?? null });
}

/** The team in view: the board's, the project's or the task's. */
function useViewedTeamId(location: TasksLocation): string | null {
  const { workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const viewedTask = useQuery({ ...taskQuery(workspace.id, location.view === "task" ? location.taskId : ""), enabled: location.view === "task" });
  switch (location.view) {
    case "team":
    case "team-projects":
      return location.teamId;
    case "project":
      return projects.data?.find((project) => project.id === location.projectId)?.teamId ?? null;
    case "task":
      return viewedTask.data?.teamId ?? null;
    default:
      return null;
  }
}

function TasksPinnedRows({ location }: { location: TasksLocation }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const mine = useMyTasks(workspace.id);
  const allTasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const allOpen = (allTasks.data ?? []).filter((task) => task.status && OPEN.has(task.status)).length;
  const activeProjects = (projects.data ?? []).filter(isActiveProject).length;
  const defaults = useNewTaskDefaults(location);
  return (
    <PinnedRows>
      {/* C does the same on any page. */}
      <NewRow label="New task" onOpen={() => openNewTask(defaults)} />
      <NewRow label="New project" onOpen={() => openNewProject(defaults)} />
      <PinnedRow
        label="My tasks"
        icon={CheckmarkSquare02Icon}
        selected={location.view === "my-tasks"}
        trailing={mine.count > 0 ? <MetaCount value={mine.count} /> : null}
        onOpen={() => void navigate(at.tasks())}
      />
      <PinnedRow
        label="All tasks"
        icon={<TasksIcon />}
        selected={location.view === "all-tasks"}
        trailing={allTasks.data ? <MetaCount value={allOpen} /> : null}
        onOpen={() => void navigate(at.allTasks())}
      />
      <PinnedRow
        label="All projects"
        icon={<ProjectIcon />}
        selected={location.view === "all-projects"}
        trailing={projects.data ? <MetaCount value={activeProjects} /> : null}
        onOpen={() => void navigate(at.allProjects())}
      />
    </PinnedRows>
  );
}

function projectRow(project: Project, location: TasksLocation, open: () => void): PanelNode {
  return {
    key: projectKey(project.id),
    label: project.name,
    icon: <ItemIcon nodeId={project.nodeId} icon={project.icon} fallback={<ProjectIcon />} />,
    meta: project.progress.total > 0 ? <MetaCount value={`${project.progress.done}/${project.progress.total}`} /> : null,
    selected: location.view === "project" && location.projectId === project.id,
    onOpen: open,
  };
}

function useTeamspaceNodes(location: TasksLocation, viewedTeamId: string | null): PanelNode[] {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { teams } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id));
  const tasks = useWorkspaceTasks(workspace.id);
  const groups = useMemo(() => tasksPanelGroups(teams, projects.data ?? [], tasks.data ?? []), [teams, projects.data, tasks.data]);
  return useMemo(
    () =>
      teamspaceNodes(
        // Rows are boards and projects: the open tasks only count.
        groups.teams.map((group) => ({ ...group, items: [] })),
        {
          item: () => ({ key: "", label: "", icon: null }),
          project: ({ project }) => projectRow(project, location, () => void navigate(at.project(project))),
          teamMeta: (group) => (tasks.data ? <MetaCount value={group.count} /> : null),
          hasAny: (group) => group.count > 0 || group.projects.length > 0,
          extra: (group) => [
            {
              key: `board:${group.team.id}`,
              label: "Tasks",
              icon: <TasksIcon />,
              meta: tasks.data ? <MetaCount value={groups.openOnBoard.get(group.team.id) ?? 0} /> : null,
              selected: (location.view === "team" && location.teamId === group.team.id) || (location.view === "task" && viewedTeamId === group.team.id),
              onOpen: () => void navigate(at.team(group.team)),
            },
          ],
        },
      ),
    [groups, location, viewedTeamId, tasks.data],
  );
}

function TeamspacesRows() {
  const { workspace } = useActiveWorkspace();
  const { loading } = useTaskTeams();
  const location = useTasksLocation();
  const viewedTeamId = useViewedTeamId(location);
  const nodes = useTeamspaceNodes(location, viewedTeamId);
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes]);
  const [open, toggle] = usePanelOpen("tasks", workspace.id, defaults);
  // Opening a team's screen opens its teamspace in the panel.
  useEffect(() => {
    if (viewedTeamId && !open.has(teamKey(viewedTeamId))) toggle(teamKey(viewedTeamId), true);
  }, [viewedTeamId]);
  return <PanelTree label="Teamspaces" nodes={nodes} open={open} onToggle={toggle} loading={loading} />;
}

function YourProjectsRows() {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const location = useTasksLocation();
  const projects = useQuery(projectsQuery(workspace.id));
  const nodes = yourProjects(projects.data ?? [], me.user.id).map((project) => projectRow(project, location, () => void navigate(at.project(project))));
  const [open, toggle] = usePanelOpen("tasks-yours", workspace.id, NONE);
  return <PanelTree label="Your projects" nodes={nodes} open={open} onToggle={toggle} />;
}

const NONE: readonly string[] = [];

/** Favorites of Tasks' kind: projects (their folders or project.md) and task files. */
function isTasksFavorite(item: Favorite, role: string | null): boolean {
  return item.kind === "node" && (role === "projectFolder" || role === "project" || role === "task");
}

function useTasksFavorites(): FavoritesFilter {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const state = useTreeState();
  const taskFiles = useTaskFiles();
  const projects = useQuery(projectsQuery(workspace.id));
  const location = useTasksLocation();
  const projectAt = (nodeId: string) => {
    const node = getNode(state, nodeId);
    const folderId = node && fileRole(node, state) === "project" ? node.parentId : nodeId;
    const path = folderId ? pathOf(state, folderId)?.toLowerCase() : undefined;
    return path ? projects.data?.find((project) => project.path.toLowerCase() === path) : undefined;
  };
  return {
    only: (item, node, tree) => isTasksFavorite(item, node ? fileRole(node, tree) : null),
    openItem: (item, node) => {
      if (!node) return false;
      const project = projectAt(node.id);
      if (project) {
        void navigate(at.project(project));
        return true;
      }
      const task = taskFiles.taskOf(node);
      if (task?.id) {
        void navigate(at.task({ id: task.id, title: task.title }));
        return true;
      }
      return false;
    },
    isSelected: (item) => {
      if (location.view === "project") return projectAt(item.id)?.id === location.projectId;
      if (location.view === "task") {
        const node = getNode(state, item.id);
        return Boolean(node && taskFiles.taskOf(node)?.id?.toUpperCase() === location.taskId.toUpperCase());
      }
      return false;
    },
  };
}

function TasksFavorites() {
  return <FavoritesRows {...useTasksFavorites()} />;
}

const TASKS_SECTIONS: readonly SidePanelSection[] = [
  {
    id: "yours",
    label: "Your projects",
    Body: YourProjectsRows,
    useVisible: () => {
      const { workspace, me } = useActiveWorkspace();
      const projects = useQuery(projectsQuery(workspace.id));
      return yourProjects(projects.data ?? [], me.user.id).length > 0;
    },
  },
  {
    id: "favorites",
    label: "Favorites",
    Body: TasksFavorites,
    useVisible: () => {
      const { workspace } = useActiveWorkspace();
      const state = useTreeState();
      return useFavorites(workspace.id).items.some((item) => {
        const node = item.kind === "node" ? getNode(state, item.id) : undefined;
        return isTasksFavorite(item, node ? fileRole(node, state) : null);
      });
    },
  },
  {
    id: "teamspaces",
    label: "Teamspaces",
    Body: TeamspacesRows,
    useLatest: () => {
      const { workspace } = useActiveWorkspace();
      const tasks = useWorkspaceTasks(workspace.id);
      return (tasks.data ?? []).reduce<number | null>((latest, task) => Math.max(latest ?? 0, Date.parse(task.updatedAt) || 0), null);
    },
  },
];
