import { useQuery } from "@tanstack/react-query";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { projectsQuery } from "@/features/tasks/queries";
import type { Project } from "@/features/tasks/types";
import type { NewRoutineSearch } from "./paths";
import { useRoutines } from "./use-routines";

export interface StartFolder {
  /** Everything it depends on is read. */
  isReady: boolean;
  /** A folder was asked for, or a routine whose folder it is. Otherwise it is only where a routine goes at first. */
  isAsked: boolean;
  teamId: string | null;
  project: Project | undefined;
}

/** Where a new routine goes: the folder that was asked for, else that of the routine it was asked from, else General. */
export function useStartFolder(search: Pick<NewRoutineSearch, "team" | "project" | "from">): StartFolder {
  const { workspace } = useActiveWorkspace();
  const { teams, byId, loading } = useTaskTeams();
  const projects = useQuery(projectsQuery(workspace.id));
  const routines = useRoutines();
  const folder = search.team && byId.has(search.team) ? { teamId: search.team, projectId: null } : routines.data?.find(({ id }) => id === search.from)?.folder;
  const asked = folder && byId.has(folder.teamId) ? folder : undefined;
  const projectId = search.project ?? asked?.projectId;
  const project = projectId ? projects.data?.find(({ id }) => id === projectId) : undefined;
  return {
    isReady: !loading && !projects.isPending && !(search.from && routines.isPending),
    isAsked: Boolean(asked ?? project),
    teamId: project?.teamId ?? asked?.teamId ?? teams.find((team) => team.isGeneral)?.id ?? teams[0]?.id ?? null,
    project,
  };
}
