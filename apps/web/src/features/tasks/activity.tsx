import { createRoute, lazyRouteComponent, Outlet, type AnyRoute } from "@tanstack/react-router";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { useTaskFileUpdates } from "./queries";
import { TasksSidePanel } from "./side-panel";
import { validateProjectSearch, validateTeamTasksSearch } from "./task-paths";

/**
 * Every task screen keeps boards current as task files change. The composer and its C key work
 * on every screen, so they live in the shell's overlays (./overlay.tsx), not here.
 */
function TasksLayout() {
  const { workspace } = useActiveWorkspace();
  useTaskFileUpdates(workspace.id);
  return <Outlet />;
}

/**
 * Tasks: My tasks at `/tasks`, Due this week at `/tasks/due`, All tasks at `/tasks/all`, Projects at
 * `/tasks/projects`, each team's board and list, its projects, a project's page (`/projects/…`) and a
 * task's page (`/tasks/MKT-12/…`). Each page loads when it's first opened.
 */
export const tasksActivity = defineActivity({
  id: "tasks",
  label: "Tasks",
  icon: menuIcon("tasks"),
  path: "/tasks",
  sidePanel: TasksSidePanel,
  routes: (parent: AnyRoute) => {
    const tasks = createRoute({ getParentRoute: () => parent, path: "/tasks", component: TasksLayout });
    const mine = createRoute({
      getParentRoute: () => tasks,
      path: "/",
      component: lazyRouteComponent(() => import("./my-tasks-page"), "MyTasksPage"),
    });
    // Across the workspace: what is due this week, every task (each as a board or a list) and every project.
    const due = createRoute({
      getParentRoute: () => tasks,
      path: "due",
      validateSearch: validateTeamTasksSearch,
      component: lazyRouteComponent(() => import("./due-tasks-page"), "DueTasksPage"),
    });
    const all = createRoute({
      getParentRoute: () => tasks,
      path: "all",
      validateSearch: validateTeamTasksSearch,
      component: lazyRouteComponent(() => import("./all-tasks-page"), "AllTasksPage"),
    });
    const allProjects = createRoute({
      getParentRoute: () => tasks,
      path: "projects",
      component: lazyRouteComponent(() => import("./projects-page"), "AllProjectsPage"),
    });
    // Teams and projects by `{name}-{id}`, tasks by readable ID and title (contracts/web-addresses.md).
    const team = createRoute({
      getParentRoute: () => tasks,
      path: "teams/$team",
      validateSearch: validateTeamTasksSearch,
      component: lazyRouteComponent(() => import("./team-tasks-page"), "TeamTasksPage"),
    });
    const teamProjects = createRoute({
      getParentRoute: () => tasks,
      path: "teams/$team/projects",
      component: lazyRouteComponent(() => import("./projects-page"), "TeamProjectsPage"),
    });
    // The title is a child with no view of its own, so putting it right doesn't remount the page.
    const task = createRoute({
      getParentRoute: () => tasks,
      path: "$taskId",
      component: lazyRouteComponent(() => import("./task-page"), "TaskPage"),
    });
    const titledTask = createRoute({ getParentRoute: () => task, path: "$title" });
    // A project is `/w/{ws}/projects/{name}-{id}`, still part of Tasks.
    const projects = createRoute({ getParentRoute: () => parent, path: "/projects", component: TasksLayout });
    const project = createRoute({
      getParentRoute: () => projects,
      path: "$project",
      validateSearch: validateProjectSearch,
      component: lazyRouteComponent(() => import("./project-page"), "ProjectPage"),
    });
    return [tasks.addChildren([mine, due, all, allProjects, team, teamProjects, task.addChildren([titledTask])]), projects.addChildren([project])];
  },
});
