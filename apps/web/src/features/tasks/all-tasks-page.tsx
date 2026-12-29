import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isOpenTask, leftOut } from "./counts";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { useCanAddTasks, useCanChangeTask } from "./task-files";
import { applyFilter, filterCount, NO_FILTER, type TaskFilter } from "./task-filter";
import { useTaskLook } from "./task-look";
import type { TeamTasksSearch } from "./task-paths";
import { NoTasksAtAll } from "./tasks-empty";
import { countLine, TasksPageHead } from "./tasks-page-head";
import { tasksUi } from "./tasks-ui";
import { TasksView } from "./tasks-view";

/** Every task across the workspace that the person can see, as a list or a board, each with its team folder. */
export function AllTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as TeamTasksSearch;
  const navigate = useNavigate();
  const tasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const look = useTaskLook(workspace.id, "team");
  const canChange = useCanChangeTask();
  const canAdd = useCanAddTasks()();
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const view = search.view ?? "list";

  const all = tasks.data;
  const shown = useMemo(() => all && applyFilter(all, filter, me.user.id), [all, filter, me.user.id]);
  const cut = useMemo(() => leftOut(all ?? []), [all]);

  if (all?.length === 0) return <NoTasksAtAll newTask={canAdd ? {} : null} />;
  return (
    <>
      <TasksPageHead
        title="All tasks"
        count={all && shown ? countLine(shown.filter(isOpenTask).length, all.filter(isOpenTask).length, cut.open) : null}
        view={view}
        onView={(next) => void navigate({ to: ".", search: (previous: object) => ({ ...previous, view: next === "list" ? undefined : next }) as never, replace: true })}
        filter={filter}
        onFilter={setFilter}
        projects={projects.data ?? []}
        newTask={canAdd ? {} : null}
      />
      <TasksView
        tasks={shown}
        error={tasks.error}
        onRetry={() => void tasks.refetch()}
        view={view}
        look={look}
        cut={cut}
        canChange={canChange}
        onAdd={canAdd ? (status) => tasksUi.openQuickCreate({ status }) : undefined}
        filtered={filterCount(filter) > 0}
        onClearFilters={() => setFilter(NO_FILTER)}
      />
    </>
  );
}
