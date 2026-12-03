import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { errorMessage } from "./api";
import { projectsQuery } from "./queries";
import { Breadcrumb, EmptyState, PageHeader } from "./task-bits";
import { tasksUi } from "./tasks-ui";
import { ProjectRows } from "./team-projects-page";

const finished = (status: string | null | undefined) => status === "completed" || status === "canceled";

/** Every project across the workspace, open ones first, each with its team. */
export function AllProjectsPage() {
  const { workspace } = useActiveWorkspace();
  const projects = useQuery(projectsQuery(workspace.id));
  const list = useMemo(
    () => (projects.data ?? []).filter((project) => !project.error).sort((a, b) => Number(finished(a.status)) - Number(finished(b.status)) || a.name.localeCompare(b.name)),
    [projects.data],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <Button onClick={() => tasksUi.openCreateProject()}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
            New project
          </Button>
        }
      >
        <Breadcrumb team={null} crumbs={[{ label: "All projects" }]} />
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
          note="A project is a folder in a team's folder, with its tasks inside."
          action={
            <Button size="sm" variant="outline" onClick={() => tasksUi.openCreateProject()}>
              New project
            </Button>
          }
        />
      ) : (
        <ProjectRows projects={list} showTeam />
      )}
    </div>
  );
}
