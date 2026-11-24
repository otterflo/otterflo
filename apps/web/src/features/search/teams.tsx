import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { teamGradient } from "@otterflo/ui/lib/team-colors";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";

/**
 * The teams whose folders the person can search: every team for owners and admins, General and
 * their own teams for members (contracts/search.md, "Who sees what"). General first.
 */
export function useSearchTeams(): { teams: Team[]; byId: ReadonlyMap<string, Team> } {
  const { workspace } = useActiveWorkspace();
  const { data } = useQuery(teamsQuery(workspace.id));
  return useMemo(() => {
    const all = data ?? [];
    const teams = all
      .filter((team) => workspace.role !== "member" || team.isGeneral || team.isMember)
      .sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
    return { teams, byId: new Map(all.map((team) => [team.id, team])) };
  }, [data, workspace.role]);
}

/** "All your teams": up to four of their squares, overlapping a little (W45's filter pill). */
export function TeamStack({ teams, className }: { teams: readonly Team[]; className?: string }) {
  const shown = teams.slice(0, 4);
  if (shown.length === 0) return null;
  return (
    <span aria-hidden className={cn("flex shrink-0", className)}>
      {shown.map((team, index) => (
        <TeamSquare key={team.id} color={team.color} size={12} className={cn("border border-muted bg-origin-border", index > 0 && "-ml-0.5")} />
      ))}
    </span>
  );
}

/** "All your teams" in the side panel: a 16px square of up to four of their colours. */
export function TeamGrid({ teams }: { teams: readonly Team[] }) {
  const cells = Array.from({ length: 4 }, (_, index) => teams[index] ?? null);
  return (
    <span aria-hidden className="grid size-4 shrink-0 grid-cols-2 gap-0.5">
      {cells.map((team, index) => (
        <span
          key={team?.id ?? index}
          className={cn("rounded-[2px]", !team && "bg-border")}
          style={team ? { backgroundImage: teamGradient(team.color).gradient } : undefined}
        />
      ))}
    </span>
  );
}
