import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isOpenTask, leftOut } from "./counts";
import { inDueOrder, isDoneThisWeek, isDueThisWeek } from "./due-week";
import { todayIso } from "./format";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { useCanAddTasks, useCanChangeTask } from "./task-files";
import { applyFilter, filterCount, NO_FILTER, type TaskFilter } from "./task-filter";
import { useTaskLook } from "./task-look";
import type { TeamTasksSearch } from "./task-paths";
import { NoTasksAtAll } from "./tasks-empty";
import { countLine, TasksPageHead } from "./tasks-page-head";
import { tasksUi } from "./tasks-ui";
import { TasksView } from "./tasks-view";

/**
 * What is open and due by Sunday, from every team folder, the day that comes first on top. What is late is
 * in it. Done is what had its date in this week.
 */
export function DueTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as TeamTasksSearch;
  const navigate = useNavigate();
  const tasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const look = useTaskLook(workspace.id, "team");
  const canChange = useCanChangeTask();
  const canAdd = useCanAddTasks()();
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const view = search.view ?? "board";

  const all = tasks.data;
  const { now, reader } = look;
  const due = useMemo(() => all && inDueOrder(all.filter((task) => isDueThisWeek(task, now) || isDoneThisWeek(task, now)), reader), [all, now, reader]);
  const shown = useMemo(() => due && applyFilter(due, filter, me.user.id), [due, filter, me.user.id]);
  const cut = useMemo(() => leftOut(all ?? []), [all]);
  const open = shown?.filter(isOpenTask).length ?? 0;
  const filtered = filterCount(filter) > 0;
  const newTask = canAdd ? { due: todayIso(now) } : null;

  if (all?.length === 0) return <NoTasksAtAll newTask={newTask} />;
  return (
    <>
      <TasksPageHead
        title="Due this week"
        count={all && (open > 0 || filtered) ? countLine(open, all.filter(isOpenTask).length, cut.open) : null}
        view={view}
        onView={(next) => void navigate({ to: ".", search: (previous: object) => ({ ...previous, view: next === "board" ? undefined : next }) as never, replace: true })}
        filter={filter}
        onFilter={setFilter}
        projects={projects.data ?? []}
        newTask={newTask}
      />
      <TasksView
        tasks={shown}
        error={tasks.error}
        onRetry={() => void tasks.refetch()}
        view={view}
        look={look}
        byDue
        cut={cut}
        canChange={canChange}
        onAdd={newTask ? (status) => tasksUi.openQuickCreate({ ...newTask, status }) : undefined}
        filtered={filtered}
        onClearFilters={() => setFilter(NO_FILTER)}
        empty={
          <EmptyState
            title="Nothing due this week"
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
