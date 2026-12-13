import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { errorMessage } from "./api";
import { formatDay } from "./format";
import { projectsQuery } from "./queries";
import { Breadcrumb, EmptyState, PageHeader, PersonMark, TaskTeamSquare, useTaskTeams, type TaskTeam } from "./task-bits";
import { tasksUi } from "./tasks-ui";
import { ProjectIcon, ProjectsIcon } from "./work-icons";
import type { Project, ProjectStatus } from "./types";

export const statusLabels: Record<ProjectStatus, string> = {
  backlog: "Backlog",
  planned: "Planned",
  in_progress: "In progress",
  paused: "Paused",
  completed: "Completed",
  canceled: "Canceled",
};

/** A team's projects: each is a folder in the team folder with its own tasks. */
export function TeamProjectsPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { team: string };
  const teamId = idFromSlug(params.team) ?? "";
  const { byId } = useTaskTeams();
  const team = byId.get(teamId);
  useCanonicalAddress(team ? at.teamProjects(team) : null, team ? params.team === namedParam(team) : true);
  const projects = useQuery(projectsQuery(workspace.id));
  const list = useMemo(
    () =>
      (projects.data ?? [])
        .filter((project) => project.teamId === teamId)
        .sort((a, b) => Number(a.status === "completed" || a.status === "canceled") - Number(b.status === "completed" || b.status === "canceled") || a.name.localeCompare(b.name)),
    [projects.data, teamId],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <Button onClick={() => tasksUi.openCreateProject({ teamId })}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
            New project
          </Button>
        }
      >
        <Breadcrumb team={team} crumbs={[{ label: team?.name ?? "Team", ...at.team(team ?? { id: teamId }) }, { label: "Projects" }]} />
      </PageHeader>
      {projects.isError ? (
        <EmptyState title="Can't show the projects" note={errorMessage(projects.error)} />
      ) : projects.isPending ? (
        <div className="flex flex-col gap-2 px-4 pt-3" aria-busy="true">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<ProjectsIcon className="size-[18px]" />}
          title="No projects yet"
          note={`A project is a folder in ${team?.name ?? "the team"}'s folder, with its tasks inside.`}
          action={
            <Button size="sm" variant="outline" onClick={() => tasksUi.openCreateProject({ teamId })}>
              New project
            </Button>
          }
        />
      ) : (
        <ProjectRows projects={list} />
      )}
    </div>
  );
}

/** Projects as rows: status, lead, target date and progress; with `showTeam`, each one's team too. */
export function ProjectRows({ projects, showTeam = false }: { projects: readonly Project[]; showTeam?: boolean }) {
  const { byId } = useTaskTeams();
  return (
    <div role="list" aria-label="Projects" className="@container/projects min-h-0 flex-1 overflow-y-auto p-4">
      {projects.map((project) => {
        const pct = project.progress.total ? Math.round((project.progress.done / project.progress.total) * 100) : 0;
        return (
          <Link
            key={project.id}
            role="listitem"
            {...at.project(project)}
            className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-border px-2 py-2.5 text-sm outline-none last:border-b-0 hover:bg-sidebar focus-visible:bg-accent motion-safe:transition-colors @4xl/projects:grid-cols-[minmax(0,1fr)_auto_128px]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ProjectIcon project={project} className="size-5" />
              <span className="truncate font-medium text-foreground" title={project.name}>{project.name}</span>
            </span>
            <span className="col-span-full row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 pl-[30px] text-xs text-muted-foreground @4xl/projects:col-auto @4xl/projects:row-auto @4xl/projects:flex-nowrap @4xl/projects:pl-0">
              {showTeam ? <TeamLane teamId={project.teamId} byId={byId} /> : null}
              <span className="empty:hidden @4xl/projects:empty:block @4xl/projects:w-24">{project.status ? statusLabels[project.status] : ""}</span>
              <span className="flex max-w-full items-center gap-1.5 empty:hidden @4xl/projects:w-32 @4xl/projects:empty:flex">
                {project.lead ? (
                  <>
                    <PersonMark name={project.lead.name} />
                    <span className="truncate" title={project.lead.name}>{project.lead.name}</span>
                  </>
                ) : null}
              </span>
              <span className="tabular-nums empty:hidden @4xl/projects:w-24 @4xl/projects:text-right @4xl/projects:empty:block">
                {formatDay(project.targetDate)}
              </span>
            </span>
            <span className="flex items-center justify-end gap-2 text-xs text-muted-foreground tabular-nums">
              <span className="sr-only">{project.progress.done} of {project.progress.total} tasks done</span>
              <span className="hidden h-1.5 w-16 overflow-hidden rounded-sm bg-border @sm/projects:block" aria-hidden>
                <span className="block h-full rounded-sm bg-primary" style={{ width: `${pct}%` }} />
              </span>
              <span aria-hidden className="min-w-9 text-right">{project.progress.done}/{project.progress.total}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** A project's team: its square and name. */
function TeamLane({ teamId, byId }: { teamId: string | null | undefined; byId: ReadonlyMap<string, TaskTeam> }) {
  const team = teamId ? byId.get(teamId) : undefined;
  return (
    <span className="flex max-w-full items-center gap-1.5 empty:hidden @4xl/projects:w-32 @4xl/projects:empty:flex">
      {team ? (
        <>
          <TaskTeamSquare team={team} size={14} />
          <span className="truncate">{team.name}</span>
        </>
      ) : null}
    </span>
  );
}
