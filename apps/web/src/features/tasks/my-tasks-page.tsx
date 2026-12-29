import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useStoredState } from "@/lib/local-storage";
import { leftOut } from "./counts";
import type { TaskGroupOf } from "./list-view";
import { myTasks, myTasksCount } from "./my-tasks-data";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { useCanAddTasks, useCanChangeTask } from "./task-files";
import { applyFilter, filterCount, NO_FILTER, type TaskFilter } from "./task-filter";
import { useTaskLook } from "./task-look";
import type { TaskView } from "./task-paths";
import { NoTasksAtAll } from "./tasks-empty";
import { countLine, TasksPageHead } from "./tasks-page-head";
import { tasksUi } from "./tasks-ui";
import { TasksView } from "./tasks-view";

const isView = (value: unknown): value is TaskView => value === "board" || value === "list";

/** My tasks, across every team folder: what waits for the person, the agents they started, and what is assigned to them. */
export function MyTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const tasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const look = useTaskLook(workspace.id, "team");
  const canChange = useCanChangeTask();
  const canAdd = useCanAddTasks()();
  const [view, setView] = useStoredState<TaskView>(`otterflo.tasks.${workspace.id}.my-view`, "list", isView);
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);

  const { reader } = look;
  const mine = useMemo(() => tasks.data && myTasks(tasks.data, reader), [tasks.data, reader]);
  const groups = useMemo((): TaskGroupOf[] | null => {
    if (!mine) return null;
    const groups: TaskGroupOf[] = [
      { key: "waiting", title: "Waiting for you", tasks: applyFilter(mine.waiting, filter, me.user.id) },
      { key: "agents", title: "Agents you started", tasks: applyFilter(mine.agents, filter, me.user.id) },
      { key: "assigned", title: "Assigned to you", tasks: applyFilter(mine.assigned, filter, me.user.id) },
    ];
    return groups.filter((group) => group.tasks.length > 0);
  }, [mine, filter, me.user.id]);
  const shown = useMemo(() => groups?.flatMap((group) => group.tasks), [groups]);

  if (tasks.data?.length === 0) return <NoTasksAtAll newTask={canAdd ? { mine: true } : null} />;
  return (
    <>
      <TasksPageHead
        title="My tasks"
        count={mine && shown ? countLine(shown.length, myTasksCount(mine), leftOut(tasks.data ?? []).open) : null}
        view={view}
        onView={setView}
        filter={filter}
        onFilter={setFilter}
        projects={projects.data ?? []}
        newTask={canAdd ? { mine: true } : null}
        mine
      />
      <TasksView
        tasks={shown}
        error={tasks.error}
        onRetry={() => void tasks.refetch()}
        view={view}
        look={look}
        groups={groups ?? NO_GROUPS}
        canChange={canChange}
        onAdd={canAdd ? (status) => tasksUi.openQuickCreate({ status, mine: true }) : undefined}
        filtered={filterCount(filter) > 0}
        onClearFilters={() => setFilter(NO_FILTER)}
        empty={
          <EmptyState
            title="Nothing for you to do"
            note="Tasks assigned to you and agents you start show up here."
            action={
              <Link {...at.allTasks()} className={buttonVariants({ variant: "outline", size: "page" })}>
                See all tasks
              </Link>
            }
          />
        }
      />
    </>
  );
}

const NO_GROUPS: readonly TaskGroupOf[] = [];
