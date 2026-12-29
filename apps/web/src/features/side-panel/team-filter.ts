import { useQuery } from "@tanstack/react-query";
import { useMatchRoute, useNavigate, useSearch, type LinkProps } from "@tanstack/react-router";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Target } from "@/lib/links";

/*
 * A section's team folders as a filter. The address says which one is on (`?team=`, the team's id), so
 * Back, a reload and a copied link work, and the side panel and the page beside it always agree. The
 * boxes are in ./team-folders.tsx.
 */

export interface TeamFilter {
  /** What is on: a team's id, one of the page's own words, or null for everything. */
  chosen: string | null;
  /** The team that is on, for the page to say so: "Agents in Marketing". */
  team: Team | null;
  /** For a `<Link>`: turns this one on, or everything when it is on already. Null is everything. */
  link: (value: string | null) => TeamFilterLink;
  /** The same for a button or a row that is no link: `choose(null)` shows everything again. */
  choose: (value: string | null) => void;
}

export type TeamFilterLink = Pick<LinkProps, "to" | "params" | "search" | "activeOptions">;

const HERE: Target = { to: "." };
const NO_WORDS: readonly string[] = [];

const generalFirst = (teams: readonly Team[]) => [...teams].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
const memberTeams = (teams: readonly Team[]) => generalFirst(teams.filter((team) => team.isGeneral || team.isMember));

/**
 * The team folders this person can open, General first: a member's own, and every one for owners and
 * admins. The API lists them all, by name, for everybody.
 */
export function useOwnTeams() {
  const { workspace } = useActiveWorkspace();
  return useQuery({ ...teamsQuery(workspace.id), select: workspace.role === "member" ? memberTeams : generalFirst });
}

/**
 * What `?team=` says, or null for everything. A folder that is gone, or that this person can't open,
 * hides nothing. Until the folders are known it counts, so a page doesn't show everything for a moment.
 */
export function chosenTeam(value: unknown, teams: readonly Pick<Team, "id">[] | undefined, words: readonly string[] = NO_WORDS): string | null {
  if (typeof value !== "string" || !value) return null;
  return words.includes(value) || !teams || teams.some((team) => team.id === value) ? value : null;
}

/**
 * Reads and sets `?team=`. A page and its side panel both call it.
 *
 * `page` is where the folders lead when they filter a page of their own, such as the wall of designs from
 * an open design. Without it they filter whatever is open, and the page stays. The rest of the address
 * stays too, while you are on that page. `words` are other things `?team=` can say there: the Inbox's
 * `none`, for what belongs to no team.
 */
export function useTeamFilter({ page, words }: { page?: Target; words?: readonly string[] } = {}): TeamFilter {
  const teams = useOwnTeams().data;
  const search = useSearch({ strict: false }) as { team?: unknown };
  const matchRoute = useMatchRoute();
  const navigate = useNavigate();

  const chosen = chosenTeam(search.team, teams, words);
  const here = !page || Boolean(matchRoute({ ...page }));
  const link = (value: string | null): TeamFilterLink => ({
    ...(page ?? HERE),
    search: (previous: Record<string, unknown>) => ({ ...(here ? previous : {}), team: here && value === chosen ? undefined : (value ?? undefined) }),
    // One that is on has everything in its address, and must not count as the place you are at.
    activeOptions: { exact: true },
  });
  return { chosen, team: teams?.find((team) => team.id === chosen) ?? null, link, choose: (value) => void navigate(link(value)) };
}
