import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { errorMessage } from "./api";
import { formatDay } from "./format";
import { projectsQuery } from "./queries";
import { Breadcrumb, EmptyState, PageHeader, PersonMark, TaskTeamSquare, useTaskTeams, type TaskTeam } from "./task-bits";
import { tasksUi } from "./tasks-ui";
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
          icon={<HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} className="size-[18px]" />}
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
    <div role="list" className="min-h-0 flex-1 overflow-y-auto">
      {projects.map((project) => {
        const pct = project.progress.total ? Math.round((project.progress.done / project.progress.total) * 100) : 0;
        return (
          <Link
            key={project.id}
            role="listitem"
            {...at.project(project)}
            className="flex h-[38px] items-center gap-3 border-b border-border px-4 text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
          >
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">{project.name}</span>
            {showTeam ? <TeamLane teamId={project.teamId} byId={byId} /> : null}
            <span className="w-24 shrink-0 text-xs text-muted-foreground">{project.status ? statusLabels[project.status] : ""}</span>
            <span className="flex w-36 shrink-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
              {project.lead ? (
                <>
                  <PersonMark name={project.lead.name} />
                  <span className="truncate">{project.lead.name}</span>
                </>
              ) : null}
            </span>
            <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{formatDay(project.targetDate) ?? ""}</span>
            <span className="flex w-28 shrink-0 items-center gap-2">
              <span className="h-1.5 w-16 overflow-hidden rounded-[3px] bg-border" aria-hidden>
                <span className="block h-full rounded-[3px] bg-success" style={{ width: `${pct}%` }} />
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {project.progress.done}/{project.progress.total}
              </span>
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
    <span className="flex w-36 shrink-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
      {team ? (
        <>
          <TaskTeamSquare team={team} size={14} />
          <span className="truncate">{team.name}</span>
        </>
      ) : null}
    </span>
  );
}
