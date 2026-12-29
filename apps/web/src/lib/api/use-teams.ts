import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { teamsQuery } from "./queries";
import type { Team } from "./types";
import { useActiveWorkspace } from "./use-workspace";

/** A team as the API sends it: its task key (MKT) and the name of its icon (`megaphone`). */
export type TaskTeam = Team & { key?: string; icon?: string };

/** The teams whose tasks the person can see: General and their teams; every team for owners and admins. */
export function useTaskTeams(): { teams: TaskTeam[]; byId: ReadonlyMap<string, TaskTeam>; loading: boolean } {
  const { workspace } = useActiveWorkspace();
  const { data, isPending } = useQuery(teamsQuery(workspace.id));
  return useMemo(() => {
    const all = (data ?? []) as TaskTeam[];
    const admin = workspace.role === "owner" || workspace.role === "admin";
    const teams = [...all]
      .filter((team) => team.isGeneral || team.isMember || admin)
      .sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
    return { teams, byId: new Map(all.map((team) => [team.id, team])), loading: isPending };
  }, [data, isPending, workspace.role]);
}
