import type { Team } from "@/lib/api/types";
import { childrenOf, type TreeState } from "@/lib/tree/tree-state";
import { isMyFilesRoot, isPrivateRootId } from "../my-files";
import type { ChangedRow } from "./changed";

/*
 * The folder a row of Home is in, for the right of the row: a team's, the person's own Private, or
 * something of someone else's that they shared with the person. Null when there is no one folder, or
 * the app doesn't know it: then the row shows none.
 */

export type Place = { kind: "team"; team: Team } | { kind: "private" } | { kind: "shared" };

export interface Places {
  ofRoot: (rootId: string | null | undefined) => Place | null;
  ofTeam: (teamId: string | null | undefined) => Place | null;
}

export function placesOf(state: TreeState, teamsByRoot: ReadonlyMap<string, Team>): Places {
  const own = childrenOf(state, null).find(isMyFilesRoot)?.id;
  const byId = new Map([...teamsByRoot.values()].map((team) => [team.id, team]));
  const ofTeam = (team: Team | undefined): Place | null => (team ? { kind: "team", team } : null);
  return {
    ofTeam: (teamId) => ofTeam(byId.get(teamId ?? "")),
    ofRoot: (rootId) => {
      if (!rootId) return null;
      return ofTeam(teamsByRoot.get(rootId)) ?? (rootId === own ? { kind: "private" } : isPrivateRootId(rootId) ? { kind: "shared" } : null);
    },
  };
}

/** Where a row's change was; null when its files are in more than one team's folder. */
export function placeOfRow(row: ChangedRow, places: Places): Place | null {
  if (row.kind === "repo") return places.ofTeam(row.teamId);
  return places.ofRoot(row.kind === "comment" ? row.file.rootId : row.rootId);
}
