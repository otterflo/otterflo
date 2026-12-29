import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import { TeamBoxRow } from "@otterflo/ui/components/team-box";
import {
  Add01Icon,
  Calendar03Icon,
  CheckListIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  HugeiconsIcon,
  KanbanIcon,
  UserCheck01Icon,
} from "@otterflo/ui/lib/icons";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type Target } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, pathOf } from "@/lib/tree/tree-state";
import { useNow } from "@/lib/use-now";
import { fileRole } from "@/features/files/display-name";
import { ActivitySidePanel, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { FavoritesRows, type FavoritesFilter } from "@/features/side-panel/favorites-section";
import { useFavorites, type Favorite } from "@/features/side-panel/favorites";
import { usePanelOpen } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { teamKey } from "@/features/side-panel/teamspace-tree";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { countText, isOpenTask, leftOut } from "./counts";
import { isDueThisWeek } from "./due-week";
import { myTasksCount, useMyTasks } from "./my-tasks-data";
import { isActiveProject, markedFolder, panelFolders, panelSelection, type PanelFolder, type PanelSelection } from "./panel-groups";
import { projectsQuery, taskQuery, useWorkspaceTasks } from "./queries";
import { newTaskDefaults } from "./quick-create";
import { useCanAddTasks, useTaskFiles } from "./task-files";
import { NO_PROJECT, parseTasksPath, type TasksLocation } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import { ProjectIcon, TasksIcon } from "./work-icons";

/**
 * Tasks' side panel: + New task, then My tasks, Due this week, All tasks and Projects with their numbers,
 * Favorites (starred projects and tasks) while there are some, and Team Folders. A team folder leads to
 * its board and opens to its projects and to what is in none. Rows are lists and projects, never
 * single tasks, and each says how much its page shows.
 */
export function TasksSidePanel() {
  const { folders } = usePanelFolders();
  const { setAll } = useOpenFolders(folders);
  return (
    <ActivitySidePanel
      activity="tasks"
      title={<span className="truncate">Tasks</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => setAll(true)}>
            <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
            Expand all team folders
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setAll(false)}>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
            Collapse all team folders
          </DropdownMenuItem>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={<TasksPinnedRows />}
      sections={TASKS_SECTIONS}
    />
  );
}

function useTasksLocation(): TasksLocation {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return useMemo(() => parseTasksPath(pathname), [pathname]);
}

export { newTaskDefaults };

/** + New task and New project open the composer and the new project dialog, in the team folder and project in view. */
export function openNewTask(defaults: ComposerDefaults): void {
  tasksUi.openQuickCreate(defaults);
}

export function openNewProject(defaults: ComposerDefaults): void {
  tasksUi.openCreateProject(defaults.teamId ? { teamId: defaults.teamId } : {});
}

/** A row's link. Only its own page is the one a screen reader hears as open: My tasks is `/tasks`, which every other address starts with. */
const rowLink = (target: Target, search?: Record<string, unknown>) => <Link {...target} search={search as never} activeOptions={{ exact: true }} />;

/** The project and the task the page in view is about, as far as they are known. */
function useViewed(location: TasksLocation) {
  const { workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const task = useQuery({ ...taskQuery(workspace.id, location.view === "task" ? location.taskId : ""), enabled: location.view === "task" });
  const project = location.view === "project" ? projects.data?.find((candidate) => candidate.id === location.projectId) : null;
  return { projects, project, task: location.view === "task" ? (task.data ?? null) : null };
}

function TasksPinnedRows() {
  const { workspace } = useActiveWorkspace();
  const now = useNow();
  const location = useTasksLocation();
  const mine = useMyTasks(workspace.id);
  const { data: tasks } = useWorkspaceTasks(workspace.id);
  const { projects, project, task } = useViewed(location);
  const defaults = newTaskDefaults(location, { project, task }, now);
  const canAdd = useCanAddTasks()();
  const more = tasks ? leftOut(tasks).open : false;
  /** A number once it is known. Nothing shows for none. */
  const count = (value: number | undefined) => (value ? countText(value, more) : null);
  return (
    <PinnedRows>
      {/* C does the same on any page. */}
      {canAdd ? <NewRow label="New task" onOpen={() => openNewTask(defaults)} /> : null}
      <PinnedRow
        className={canAdd ? "mt-3.5" : undefined}
        label="My tasks"
        icon={UserCheck01Icon}
        selected={location.view === "my-tasks"}
        trailing={count(mine.groups ? myTasksCount(mine.groups) : undefined)}
        render={rowLink(at.tasks())}
      />
      <PinnedRow
        label="Due this week"
        icon={Calendar03Icon}
        selected={location.view === "due"}
        trailing={count(tasks?.filter((each) => isDueThisWeek(each, now)).length)}
        render={rowLink(at.dueTasks())}
      />
      <PinnedRow
        label="All tasks"
        icon={CheckListIcon}
        selected={location.view === "all-tasks"}
        trailing={count(tasks?.filter(isOpenTask).length)}
        render={rowLink(at.allTasks())}
      />
      <PinnedRow
        label="Projects"
        icon={KanbanIcon}
        selected={location.view === "all-projects"}
        trailing={projects.data?.filter(isActiveProject).length || null}
        render={rowLink(at.allProjects())}
        menu={canAdd ? <RowButton label="New project" icon={Add01Icon} onClick={() => openNewProject(defaults)} /> : null}
      />
    </PinnedRows>
  );
}

/** The team folders whose tasks the person can see, with what is open in each. No numbers until the tasks are known. */
function usePanelFolders() {
  const { workspace } = useActiveWorkspace();
  const { teams, byId } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id)).data;
  const tasks = useWorkspaceTasks(workspace.id).data;
  const folders = useMemo(() => panelFolders(teams, projects ?? [], tasks ?? []), [teams, projects, tasks]);
  const byTeam = useMemo(() => new Map(folders.map((folder) => [folder.team.id, folder])), [folders]);
  return { teams, byId, folders, byTeam, counted: Boolean(tasks), more: tasks ? leftOut(tasks).open : false };
}

/** Which folders are open, on this device: at first the ones with a project in them. */
function useOpenFolders(folders: readonly PanelFolder<TaskTeam>[]) {
  const { workspace } = useActiveWorkspace();
  const defaults = useMemo(() => folders.filter(hasRows).map((folder) => teamKey(folder.team.id)), [folders]);
  const [keys, set, setAll] = usePanelOpen("tasks", workspace.id, defaults);
  const open = useMemo(() => new Set(folders.filter((folder) => keys.has(teamKey(folder.team.id))).map((folder) => folder.team.id)), [folders, keys]);
  return {
    open,
    set: (teamId: string, value: boolean) => set(teamKey(teamId), value),
    setAll: (value: boolean) => setAll(value ? folders.map((folder) => teamKey(folder.team.id)) : []),
  };
}

const hasRows = (folder: PanelFolder<unknown>) => folder.projects.length > 0;

function TeamFolderRows() {
  const navigate = useNavigate();
  const location = useTasksLocation();
  const search = useSearch({ strict: false }) as { project?: string };
  const { teams, byId, folders, byTeam, counted, more } = usePanelFolders();
  const { open, set } = useOpenFolders(folders);
  const { projects, task } = useViewed(location);
  const selection = panelSelection(location, search.project, projects.data ?? [], task);
  const canAdd = useCanAddTasks();
  const count = (value: number) => (counted && value ? countText(value, more) : null);

  // The folder of the page in view opens by itself.
  useEffect(() => {
    if (selection.teamId && !open.has(selection.teamId)) set(selection.teamId, true);
  }, [selection.teamId]);

  return (
    <TeamFolders
      folders={teams}
      filter={{
        chosen: markedFolder(selection, folders, open),
        link: (teamId) => {
          const team = teamId ? byId.get(teamId) : undefined;
          return { ...(team ? at.team(team) : at.allTasks()), activeOptions: { exact: true } };
        },
      }}
      count={(team) => count(byTeam.get(team.id)?.open ?? 0)}
      open={open}
      opens={(team) => hasRows(byTeam.get(team.id)!)}
      onToggle={set}
      rows={(team) => <FolderRows folder={byTeam.get(team.id)!} selection={selection} count={count} />}
      menuItems={(team) => (
        <>
          <DropdownMenuItem onClick={() => void navigate(at.teamProjects(team))}>
            <HugeiconsIcon icon={KanbanIcon} strokeWidth={1.5} />
            Projects
          </DropdownMenuItem>
          {canAdd(team.id) ? (
            <DropdownMenuItem onClick={() => openNewProject({ teamId: team.id })}>
              <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />
              New project
            </DropdownMenuItem>
          ) : null}
        </>
      )}
    />
  );
}

/** What is in an open team folder: its projects, each leading to its tasks, then its tasks in none. */
function FolderRows({ folder, selection, count }: { folder: PanelFolder<TaskTeam>; selection: PanelSelection; count: (value: number) => string | null }) {
  const { team, projects, loose } = folder;
  return (
    <>
      {projects.map(({ project, open }) => (
        <TeamBoxRow
          key={project.id}
          label={project.name}
          icon={<ProjectIcon project={project} />}
          tag={
            project.error ? (
              <Tag tone="red" size="row">
                Needs fixing
              </Tag>
            ) : null
          }
          count={count(open)}
          selected={selection.projectId === project.id}
          render={rowLink(at.project(project), { tab: "tasks" })}
        />
      ))}
      {loose === null ? null : (
        <TeamBoxRow
          label="Tasks"
          icon={<TasksIcon />}
          count={count(loose)}
          selected={selection.teamId === team.id && selection.loose}
          title={`Tasks of ${team.name} in no project`}
          render={rowLink(at.team(team), { project: NO_PROJECT })}
        />
      )}
    </>
  );
}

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
    label: "Team Folders",
    Body: TeamFolderRows,
    useVisible: useHasTeamFolders,
    useLatest: () => {
      const { workspace } = useActiveWorkspace();
      const tasks = useWorkspaceTasks(workspace.id);
      return (tasks.data ?? []).reduce<number | null>((latest, task) => Math.max(latest ?? 0, Date.parse(task.updatedAt) || 0), null);
    },
  },
];
