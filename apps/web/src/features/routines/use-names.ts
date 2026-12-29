import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { membersQuery } from "@/lib/api/queries";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { placeName } from "@/features/run-locations/choices";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { projectsQuery } from "@/features/tasks/queries";
import { accountsOf, type Names } from "./change-words";
import type { Routine } from "./types";

/** What the ids in a routine's settings are called. Nothing is read for it before it is `needed`. */
export function useNames(routine: Pick<Routine, "agent" | "triggers">, needed: boolean): Names {
  const { me, workspace } = useActiveWorkspace();
  const { byId: teams } = useTaskTeams();
  const members = useQuery({ ...membersQuery(workspace.id), enabled: needed }).data;
  const projects = useQuery({ ...projectsQuery(workspace.id), enabled: needed }).data;
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), enabled: needed, staleTime: 60_000, retry: false }).data;
  const { choices } = usePlaceChoices(workspace.id, routine.agent.id, { enabled: needed, routine: true });
  const { agent, triggers } = routine;
  return useMemo(
    () => ({
      folder: ({ teamId, projectId }) => {
        const team = teams.get(teamId)?.name ?? "A folder";
        const project = projectId ? projects?.find(({ id }) => id === projectId)?.name : null;
        return project ? `${team} › ${project}` : team;
      },
      person: (userId) => (userId === me.user.id ? "You" : (members?.find((member) => member.userId === userId)?.name ?? "Somebody")),
      agent: (id) => agents?.find((entry) => entry.id === id)?.name ?? (id === agent.id ? agent.name : id),
      place: (where) => placeName(choices, where ?? "cloud"),
      account: accountsOf({ triggers }),
    }),
    [teams, projects, members, agents, choices, agent.id, agent.name, triggers, me.user.id],
  );
}
