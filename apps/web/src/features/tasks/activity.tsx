import { createRoute, Outlet, type AnyRoute } from "@tanstack/react-router";
import { CheckmarkSquare02Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { defineActivity } from "@/shell/activity";
import { MyTasksPage } from "./my-tasks-page";
import { ProjectPage, validateProjectSearch } from "./project-page";
import { useTaskFileUpdates } from "./queries";
import { useQuickCreateKey } from "./quick-create";
import { TasksSidePanel } from "./side-panel";
import { TaskDialogs } from "./task-dialogs";
import { TaskPage } from "./task-page";
import { TeamProjectsPage } from "./team-projects-page";
import { TeamTasksPage, validateTeamTasksSearch } from "./team-tasks-page";

/**
 * Every task screen: keeps boards current as task files change, binds C to the composer and
 * holds the task dialogs, whether or not the side panel is open.
 */
function TasksLayout() {
  const { workspace } = useActiveWorkspace();
  useTaskFileUpdates(workspace.id);
  useQuickCreateKey(workspace.id);
  return (
    <>
      <Outlet />
      <TaskDialogs />
    </>
  );
}

/**
 * Tasks (W13–W21): My tasks at `/tasks`, each team's board and list, its projects, a project's
 * page and a task's page (`/tasks/MKT-12`).
 */
export const tasksActivity = defineActivity({
  id: "tasks",
  label: "Tasks",
  icon: CheckmarkSquare02Icon,
  path: "/tasks",
  sidePanel: TasksSidePanel,
  routes: (parent: AnyRoute) => {
    const tasks = createRoute({ getParentRoute: () => parent, path: "/tasks", component: TasksLayout });
    const mine = createRoute({ getParentRoute: () => tasks, path: "/", component: MyTasksPage });
    const team = createRoute({
      getParentRoute: () => tasks,
      path: "teams/$teamId",
      validateSearch: validateTeamTasksSearch,
      component: TeamTasksPage,
    });
    const teamProjects = createRoute({ getParentRoute: () => tasks, path: "teams/$teamId/projects", component: TeamProjectsPage });
    const project = createRoute({
      getParentRoute: () => tasks,
      path: "projects/$projectId",
      validateSearch: validateProjectSearch,
      component: ProjectPage,
    });
    const task = createRoute({ getParentRoute: () => tasks, path: "$taskId", component: TaskPage });
    return [tasks.addChildren([mine, team, teamProjects, project, task])];
  },
});
