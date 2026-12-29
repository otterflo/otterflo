import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ListRow } from "@otterflo/ui/components/list-row";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { usePageAbout } from "@/features/chats/beside/about";
import { AskFirst } from "@/features/empty/ask-first";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { TasksPicture } from "@/features/empty/pictures";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { PageTop } from "@/shell/page-top";
import { errorMessage } from "./api";
import { formatDay, plural } from "./format";
import { useEscape } from "./page-keys";
import { usePointed, type Pointed } from "./pointing";
import { ProjectBar } from "./project-progress";
import { inOrder, projectStatusLabels, yoursFirst } from "./projects";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import { useCanAddTasks } from "./task-files";
import { tasksUi } from "./tasks-ui";
import type { Project } from "./types";
import { aboutProject } from "./work-about";
import { ProjectIcon, TasksIcon } from "./work-icons";

const NONE: readonly Project[] = [];
const idOf = (project: Project) => project.id;

/** "Ask about this" on a project's row. The box is about it until the ring goes. */
function usePointedProject(projects: readonly Project[], area: RefObject<HTMLElement | null>): Pointed<Project> {
  const pointed = usePointed(projects, idOf, aboutProject, area, "projects");
  useEscape(area, [pointed.clear]);
  return pointed;
}

/** Every project the person can see, theirs first. */
export function AllProjectsPage() {
  const { me, workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const tasks = useWorkspaceTasks(workspace.id);
  const canAdd = useCanAddTasks()();
  usePageAbout(null);
  const area = useRef<HTMLDivElement>(null);
  const pointed = usePointedProject(projects.data ?? NONE, area);
  const { yours, others } = useMemo(() => yoursFirst(projects.data ?? [], tasks.data ?? [], me.user.id), [projects.data, tasks.data, me.user.id]);
  return (
    <ProjectsPage title="Projects" projects={projects} onNew={canAdd ? () => tasksUi.openCreateProject() : undefined}>
      {yours.length > 0 && others.length > 0 ? (
        <div ref={area} className="flex flex-col gap-6">
          <section aria-label="Yours">
            <SectionTitle>Yours</SectionTitle>
            <ProjectRows projects={yours} pointed={pointed} showTeam />
          </section>
          <section aria-label="Others">
            <SectionTitle>Others</SectionTitle>
            <ProjectRows projects={others} pointed={pointed} showTeam />
          </section>
        </div>
      ) : (
        <div ref={area}>
          <ProjectRows projects={[...yours, ...others]} pointed={pointed} showTeam />
        </div>
      )}
    </ProjectsPage>
  );
}

/** A team folder's projects: each is a folder in it, with tasks and files of its own. */
export function TeamProjectsPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { team: string };
  const teamId = idFromSlug(params.team) ?? "";
  const { byId, loading: teamsLoading } = useTaskTeams();
  const team = byId.get(teamId);
  useCanonicalAddress(team ? at.teamProjects(team) : null, team ? params.team === namedParam(team) : true);
  usePageAbout(null, team?.rootId);
  const projects = useQuery(projectsQuery(workspace.id));
  const canAdd = useCanAddTasks()(teamId);
  const list = useMemo(() => inOrder((projects.data ?? []).filter((project) => project.teamId === teamId)), [projects.data, teamId]);
  const area = useRef<HTMLDivElement>(null);
  const pointed = usePointedProject(list, area);
  if (!team && !teamsLoading) return <MissingPage name={missingName(params.team)} />;
  return (
    <ProjectsPage title="Projects" team={team} projects={{ ...projects, data: projects.data && list }} onNew={canAdd ? () => tasksUi.openCreateProject({ teamId }) : undefined}>
      <div ref={area}>
        <ProjectRows projects={list} pointed={pointed} />
      </div>
    </ProjectsPage>
  );
}

/** What both pages share: the top row, the name with how many there are, New project, and what stands there while there is no list. */
function ProjectsPage({
  title,
  team,
  projects: { data, error, isError, isFetching, refetch },
  onNew,
  children,
}: {
  title: string;
  team?: TaskTeam;
  projects: { data: readonly Project[] | undefined; error: unknown; isError: boolean; isFetching: boolean; refetch: () => unknown };
  /** For who can make one. */
  onNew?: () => void;
  children: ReactNode;
}) {
  const top = (
    <PageTop>
      <Crumbs
        items={
          team
            ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name, render: <Link {...at.team(team)} /> }, { label: title }]
            : [{ icon: <TasksIcon />, label: "Tasks" }]
        }
      />
    </PageTop>
  );
  if (!data && isError) {
    return (
      <>
        {top}
        <EmptyState
          as="h1"
          title="Can't show the projects"
          note={errorMessage(error)}
          action={
            <Button variant="outline" size="page" loading={isFetching} onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      </>
    );
  }
  if (data?.length === 0) {
    return (
      <>
        {top}
        <EmptyState
          as="h1"
          picture={<TasksPicture />}
          title="No projects yet"
          note={`A project keeps its tasks and files together in ${team ? team.name : "a team folder"}.`}
          ask={onNew ? <AskFirst words="Plan our first project" focusId={team?.rootId} label="What to plan" /> : undefined}
          action={
            onNew ? (
              <Button variant="ghost" size="page" onClick={onNew}>
                New project
              </Button>
            ) : undefined
          }
        />
      </>
    );
  }
  return (
    <>
      {top}
      <PageBody width="list" className="px-6">
        <PageTitle
          className="min-h-9 pb-3.5"
          count={data ? plural(data.length, "project", "projects") : null}
          actions={
            onNew ? (
              <Button size="page" onClick={onNew}>
                New project
              </Button>
            ) : null
          }
        >
          {title}
        </PageTitle>
        {data ? (
          children
        ) : (
          <div aria-busy="true" aria-label="Loading projects" className="flex flex-col">
            {["w-40", "w-56", "w-48"].map((width) => (
              <div key={width} className="flex min-h-[54px] items-center gap-3 border-b border-line-subtle">
                <Skeleton className="size-7 rounded-md" />
                <Skeleton className={`h-3.5 ${width}`} />
              </div>
            ))}
          </div>
        )}
      </PageBody>
    </>
  );
}

/** Projects, a row each: how it stands, who leads it, until when and how much is done. With `showTeam`, its team folder too. */
export function ProjectRows({ projects, pointed, showTeam = false }: { projects: readonly Project[]; pointed?: Pointed<Project>; showTeam?: boolean }) {
  const { byId } = useTaskTeams();
  return (
    <div role="list" aria-label="Projects" className="flex min-w-0 flex-col">
      {projects.map((project) => {
        const team = project.teamId ? byId.get(project.teamId) : undefined;
        const { done, total } = project.progress;
        const facts = [
          project.status ? projectStatusLabels[project.status] : null,
          project.lead?.name ?? null,
          project.targetDate ? `Target ${formatDay(project.targetDate)}` : null,
        ].filter((fact) => fact !== null);
        return (
          <div role="listitem" key={project.id}>
            <ListRow
              picture={<ProjectIcon project={project} className="size-6" />}
              title={project.name}
              note={facts}
              tags={project.error ? <Tag tone="red">Needs fixing</Tag> : <ProjectBar done={done} total={total} />}
              place={showTeam && team ? { icon: <TeamFolderSquare team={team} size={14} />, name: team.name } : undefined}
              time={total > 0 ? `${done} of ${total} done` : "No tasks yet"}
              pointed={pointed?.key === project.id}
              onAsk={pointed && (() => pointed.ask(project))}
              render={<Link {...at.project(project)} />}
            />
          </div>
        );
      })}
    </div>
  );
}
