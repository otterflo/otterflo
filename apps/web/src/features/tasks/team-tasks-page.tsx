import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Add01Icon, HugeiconsIcon, LeftToRightListBulletIcon, UserGroupIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { errorMessage } from "./api";
import { BoardView } from "./board-view";
import { ListView } from "./list-view";
import { projectsQuery, tasksQuery } from "./queries";
import { BoardViewIcon, Breadcrumb, EmptyState, PageHeader, useTaskTeams } from "./task-bits";
import { applyFilter, NO_FILTER, TaskFilterMenu, type TaskFilter } from "./task-filter";
import type { TaskView, TeamTasksSearch } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import type { TaskStatus } from "./types";

/** "New task" with its C chip (W13–W20). The C key itself is bound once, by the shell's task overlay. */
export function NewTaskButton({ defaults }: { defaults: ComposerDefaults }) {
  return (
    <Button size="lg" title="New task" onClick={() => tasksUi.openQuickCreate(defaults)}>
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
      <span className="@max-sm/task-bar:sr-only">New task</span>
      <Kbd aria-hidden variant="inverse" size="sm" className="@max-xl/task-bar:hidden">
        C
      </Kbd>
    </Button>
  );
}

/** Board and List switch (W13, W14). */
export function ViewSwitch({ view, onChange }: { view: TaskView; onChange: (view: TaskView) => void }) {
  return (
    <Tabs value={view} onValueChange={(value) => onChange(value as TaskView)}>
      <TabsList aria-label="View">
        <TabsTrigger title="Board" value="board" className="gap-1.5 pr-2.5 pl-2">
          <BoardViewIcon strokeWidth={1.75} className="size-3.5" />
          <span className="@max-xl/task-bar:sr-only">Board</span>
        </TabsTrigger>
        <TabsTrigger title="List" value="list" className="gap-1.5 pr-2.5 pl-2">
          <HugeiconsIcon icon={LeftToRightListBulletIcon} strokeWidth={1.75} className="size-3.5" />
          <span className="@max-xl/task-bar:sr-only">List</span>
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

/** A team's tasks (W13 board, W14 list). */
export function TeamTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { team: string };
  const teamId = idFromSlug(params.team) ?? "";
  const search = useSearch({ strict: false }) as TeamTasksSearch;
  const navigate = useNavigate();
  const { byId, loading: teamsLoading } = useTaskTeams();
  const team = byId.get(teamId);
  useCanonicalAddress(team ? at.team(team) : null, team ? params.team === namedParam(team) : true);
  const tasks = useQuery(tasksQuery(workspace.id, { teamId }));
  const projects = useQuery(projectsQuery(workspace.id));
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const view: TaskView = search.view ?? "board";

  const teamProjects = useMemo(() => (projects.data ?? []).filter((project) => project.teamId === teamId), [projects.data, teamId]);
  const projectsById = useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project])), [projects.data]);
  const shown = useMemo(() => applyFilter(tasks.data ?? [], filter, me.user.id), [tasks.data, filter, me.user.id]);
  const add = (status?: TaskStatus) => tasksUi.openQuickCreate({ teamId, status });

  if (!team && !teamsLoading) {
    return (
      <EmptyState
        icon={<HugeiconsIcon icon={UserGroupIcon} strokeWidth={1.5} className="size-[18px]" />}
        title="This team folder isn't here"
        note="It may have been removed, or you aren't in it."
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <ViewSwitch
              view={view}
              onChange={(next) => void navigate({ to: ".", search: { view: next === "board" ? undefined : next }, replace: true })}
            />
            <TaskFilterMenu filter={filter} onChange={setFilter} projects={teamProjects} />
            <NewTaskButton defaults={{ teamId }} />
          </>
        }
      >
        <Breadcrumb team={team} crumbs={[{ label: team?.name ?? "Team" }, { label: "Tasks" }]} />
      </PageHeader>
      {tasks.isError ? (
        <EmptyState title="Can't show these tasks" note={errorMessage(tasks.error)} />
      ) : view === "board" ? (
        <BoardView tasks={shown} loading={tasks.isPending} onAdd={(status) => add(status)} scopeName={team?.name} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ListView tasks={shown} projects={projectsById} loading={tasks.isPending} onAdd={(status) => add(status)} lane="folder" scopeName={team?.name} />
        </div>
      )}
    </div>
  );
}
