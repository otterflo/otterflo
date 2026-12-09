import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskList } from "@otterflo/ui/components/task-list";
import { CheckmarkSquare02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useStoredState } from "@/lib/local-storage";
import { errorMessage } from "./api";
import { taskKey } from "./board";
import { BoardView } from "./board-view";
import { ListRow } from "./list-view";
import { useMyTasks } from "./my-tasks-data";
import { projectsQuery } from "./queries";
import { AgentTile, EmptyState, PageHeader, PersonMark, useNow } from "./task-bits";
import { applyFilter, NO_FILTER, TaskFilterMenu, type TaskFilter } from "./task-filter";
import type { TaskView } from "./task-paths";
import { NewTaskButton, ViewSwitch } from "./team-tasks-page";
import { tasksUi } from "./tasks-ui";
import type { TaskSummary } from "./types";

const isView = (value: unknown): value is TaskView => value === "board" || value === "list";

/**
 * My tasks (W20): across every team, the agents the person started (waiting for them first),
 * then what is assigned to them.
 */
export function MyTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const mine = useMyTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const [view, setView] = useStoredState<TaskView>(`otterflo.tasks.${workspace.id}.my-view`, "list", isView);
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const now = useNow();
  const projectsById = useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project])), [projects.data]);
  const agents = useMemo(() => applyFilter(mine.agents, filter, me.user.id), [mine.agents, filter, me.user.id]);
  const assigned = useMemo(() => applyFilter(mine.assigned, filter, me.user.id), [mine.assigned, filter, me.user.id]);

  const row = (task: TaskSummary) => (
    <ListRow
      key={taskKey(task)}
      task={task}
      projects={projectsById}
      lane="team"
      now={now}
      waiting={task.id ? (mine.waiting.get(task.id) ?? null) : null}
      you={me.user.id}
    />
  );

  let body: ReactNode;
  if (mine.error) {
    body = <EmptyState title="Can't show your tasks" note={errorMessage(mine.error)} />;
  } else if (mine.loading) {
    body = (
      <div className="flex flex-col gap-2 px-4 pt-3" aria-busy="true" aria-label="Loading your tasks">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    );
  } else if (agents.length + assigned.length === 0) {
    body = (
      <EmptyState
        icon={<HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} className="size-[18px]" />}
        title={mine.count === 0 ? "Nothing on your plate" : "Nothing matches the filter"}
        note={mine.count === 0 ? "Tasks assigned to you and agents you start show up here." : undefined}
      />
    );
  } else if (view === "board") {
    body = <BoardView tasks={[...agents, ...assigned]} onAdd={(status) => tasksUi.openQuickCreate({ status })} />;
  } else {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <TaskList className="rounded-none border-0" aria-label="My tasks">
          {agents.length > 0 ? (
            <Section icon={<AgentTile size="xs" />} title="Agents you started" count={agents.length} />
          ) : null}
          {agents.map(row)}
          {assigned.length > 0 ? (
            <Section icon={<PersonMark name={me.user.name} />} title="Assigned to you" count={assigned.length} />
          ) : null}
          {assigned.map(row)}
        </TaskList>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <ViewSwitch view={view} onChange={setView} />
            <TaskFilterMenu filter={filter} onChange={setFilter} projects={projects.data ?? []} />
            <NewTaskButton defaults={{}} />
          </>
        }
      >
        <h1 className="text-sm font-semibold text-foreground">My tasks</h1>
        <span className="truncate text-xs text-muted-foreground">Every teamspace · yours and the agents you started</span>
      </PageHeader>
      {body}
    </div>
  );
}

/** A section header of My tasks: the sidebar gray, an icon, the name and a count. */
function Section({ icon, title, count }: { icon: ReactNode; title: string; count: number }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-sidebar pr-3 pl-4">
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}
