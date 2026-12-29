import { useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTeamFilter, type TeamFilter } from "@/features/side-panel/team-filter";
import { at } from "@/lib/links";

/*
 * What History shows is in its address, so Back, a reload and a copied link work: `?who=people` or
 * `agents`, and `?team=`, a team's id or `private` for the person's own Private folder.
 */

export type HistoryWho = "everyone" | "people" | "agents";
export const PRIVATE = "private";
const WORDS = [PRIVATE] as const;

export interface HistoryFilter {
  who: HistoryWho;
  /** A team's id, or `PRIVATE`. Null: every folder. */
  team: string | null;
}

export const EVERYTHING: HistoryFilter = { who: "everyone", team: null };

export const whoOf = (value: unknown): HistoryWho => (value === "people" || value === "agents" ? value : "everyone");

/** A link to History that changes who is shown and keeps the rest of the address. */
export const whoLink = (who: HistoryWho) => ({
  ...at.history(),
  search: (previous: Record<string, unknown>) => ({ ...previous, who: who === "everyone" ? undefined : who }),
});

/** A link to all of History. The chat beside it stays. */
export const allLink = {
  ...at.history(),
  search: (previous: Record<string, unknown>) => ({ ...previous, who: undefined, team: undefined }),
};

/** What the address asks for. The side panel and the page both call it. */
export function useHistoryFilter(): { filter: HistoryFilter; teams: TeamFilter } {
  const { who: asked } = useSearch({ strict: false }) as { who?: unknown };
  const teams = useTeamFilter({ words: WORDS });
  const who = whoOf(asked);
  const team = teams.chosen;
  const filter = useMemo(() => ({ who, team }), [who, team]);
  return { filter, teams };
}
