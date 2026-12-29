import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { usePageAbout } from "@/features/chats/beside/about";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { isOpenTask, leftOut, tasksIn } from "./counts";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { useCanAddTasks, useCanChangeTask } from "./task-files";
import { applyFilter, filterCount, NO_FILTER, type TaskFilter } from "./task-filter";
import { useTaskLook } from "./task-look";
import { NO_PROJECT, type TeamTasksSearch } from "./task-paths";
import { NoTasksAtAll } from "./tasks-empty";
import { countLine, TasksPageHead } from "./tasks-page-head";
import { tasksUi } from "./tasks-ui";
import { TasksView } from "./tasks-view";

/** A team folder's tasks, as a board or a list. */
export function TeamTasksPage() {
  const { me, workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { team: string };
  const teamId = idFromSlug(params.team) ?? "";
  const search = useSearch({ strict: false }) as TeamTasksSearch;
  const navigate = useNavigate();
  const { byId, loading: teamsLoading } = useTaskTeams();
  const team = byId.get(teamId);
  useCanonicalAddress(team ? at.team(team) : null, team ? params.team === namedParam(team) : true);
  usePageAbout(null, team?.rootId);
  // From the one list every page and the side panel read, so its row there says what this page shows.
  const tasks = useWorkspaceTasks(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const look = useTaskLook(workspace.id, "project");
  const canChange = useCanChangeTask();
  const canAdd = useCanAddTasks()(teamId);
  const [who, setWho] = useState<TaskFilter>(NO_FILTER);
  const view = search.view ?? "board";
  // Which project's tasks is in the address: the side panel leads to those in none.
  const project = search.project ?? NO_FILTER.project;
  const filter = useMemo(() => ({ ...who, project }), [who, project]);
  const setSearch = (next: TeamTasksSearch) => void navigate({ to: ".", search: (previous: object) => ({ ...previous, ...next }) as never, replace: true });
  const setFilter = (next: TaskFilter) => {
    setWho(next);
    if (next.project !== project) setSearch({ project: next.project === NO_FILTER.project ? undefined : next.project });
  };

  const teamProjects = useMemo(() => (projects.data ?? []).filter((each) => each.teamId === teamId), [projects.data, teamId]);
  const inTeam = useMemo(() => tasks.data && tasksIn({ kind: "team", teamId }, tasks.data), [tasks.data, teamId]);
  const shown = useMemo(() => inTeam && applyFilter(inTeam, filter, me.user.id), [inTeam, filter, me.user.id]);
  const cut = useMemo(() => leftOut(tasks.data ?? []), [tasks.data]);

  if (!team && !teamsLoading) return <MissingPage name={missingName(params.team)} />;

  // A new task goes where the page is: into the project the filter names too.
  const start = { teamId, ...(project !== NO_FILTER.project && project !== NO_PROJECT ? { projectId: project } : {}) };
  if (tasks.data?.length === 0) return <NoTasksAtAll newTask={canAdd ? start : null} folderId={team?.rootId} />;
  return (
    <>
      <TasksPageHead
        title={team?.name ?? "Team folder"}
        icon={<TeamFolderSquare team={team} size={28} />}
        count={inTeam && shown ? countLine(shown.filter(isOpenTask).length, inTeam.filter(isOpenTask).length, cut.open) : null}
        view={view}
        onView={(next) => setSearch({ view: next === "board" ? undefined : next })}
        filter={filter}
        onFilter={setFilter}
        projects={teamProjects}
        newTask={canAdd ? start : null}
      />
      <TasksView
        // Another folder's board starts at its top.
        key={teamId}
        tasks={shown}
        error={tasks.error}
        onRetry={() => void tasks.refetch()}
        view={view}
        look={look}
        cut={cut}
        canChange={canChange}
        onAdd={canAdd ? (status) => tasksUi.openQuickCreate({ ...start, status }) : undefined}
        scopeName={team?.name}
        filtered={filterCount(filter) > 0}
        onClearFilters={() => setFilter(NO_FILTER)}
      />
    </>
  );
}
