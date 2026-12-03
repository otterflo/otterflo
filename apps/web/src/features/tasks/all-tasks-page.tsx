import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { errorMessage } from "./api";
import { BoardView } from "./board-view";
import { ListView } from "./list-view";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { Breadcrumb, EmptyState, PageHeader } from "./task-bits";
import { applyFilter, NO_FILTER, TaskFilterMenu, type TaskFilter } from "./task-filter";
import type { TaskView, TeamTasksSearch } from "./task-paths";
import { tasksUi } from "./tasks-ui";
import type { TaskStatus } from "./types";
import { NewTaskButton, ViewSwitch } from "./team-tasks-page";

/** Every task across the workspace that the person can see, as a board or a list, each with its team. */
export function AllTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as TeamTasksSearch;
  const navigate = useNavigate();
  const tasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const view: TaskView = search.view ?? "list";

  const projectsById = useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project])), [projects.data]);
  const shown = useMemo(() => applyFilter(tasks.data ?? [], filter, me.user.id), [tasks.data, filter, me.user.id]);
  const add = (status?: TaskStatus) => tasksUi.openQuickCreate({ status });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <ViewSwitch
              view={view}
              onChange={(next) => void navigate({ to: ".", search: { view: next === "list" ? undefined : next }, replace: true })}
            />
            <TaskFilterMenu filter={filter} onChange={setFilter} projects={projects.data ?? []} />
            <NewTaskButton defaults={{}} />
          </>
        }
      >
        <Breadcrumb team={null} crumbs={[{ label: "All tasks" }]} />
      </PageHeader>
      {tasks.isError ? (
        <EmptyState title="Can't show these tasks" note={errorMessage(tasks.error)} />
      ) : view === "board" ? (
        <BoardView tasks={shown} loading={tasks.isPending} onAdd={(status) => add(status)} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ListView tasks={shown} projects={projectsById} loading={tasks.isPending} onAdd={(status) => add(status)} lane="team" />
        </div>
      )}
    </div>
  );
}
