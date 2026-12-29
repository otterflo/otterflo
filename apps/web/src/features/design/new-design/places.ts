import { useMemo } from "react";
import { MY_FILES, isMyFilesRoot } from "@/features/files/my-files";
import { useCanWrite } from "@/features/files/use-teams";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, pathOf, type TreeState } from "@/lib/tree/tree-state";
import { useWritableTeams } from "../designs/to-team";
import { folderTrail } from "./request";

/* Where a new design can go: Private, the team folders the person can add to, and the folder it was asked for in. */

export interface NewDesignPlace {
  /** The folder's node id. */
  id: string;
  name: string;
  /** `folder` is one further down, or one of those that aren't offered by themselves. */
  kind: "folder" | "private" | "team";
  team?: Team;
}

/** What the window offers. The folder it was opened for comes first when it isn't one of the others: a design for a project starts in its folder. */
export function placesForNew(state: TreeState, openedFor: string, teams: readonly Team[]): NewDesignPlace[] {
  const own = childrenOf(state, null).find(isMyFilesRoot);
  const places: NewDesignPlace[] = [
    ...(own ? [{ id: own.id, name: MY_FILES, kind: "private" as const }] : []),
    ...teams.map((team) => ({ id: team.rootId, name: team.name, kind: "team" as const, team })),
  ];
  if (places.some(({ id }) => id === openedFor)) return places;
  const folder = getNode(state, openedFor);
  return folder ? [{ id: folder.id, name: folderTrail(pathOf(state, folder.id) ?? folder.path), kind: "folder" }, ...places] : places;
}

/**
 * Where a new design starts on Designs' own pages: in the team folder the wall shows, else in the person's
 * Private, where a first try is nobody else's business. Null when they can add one nowhere.
 */
export function useNewDesignStart(): string | null {
  const state = useTreeState();
  const canWrite = useCanWrite();
  const { team } = useTeamFilter({ page: at.designs() });
  const teams = useWritableTeams();
  const own = useMemo(() => childrenOf(state, null).find(isMyFilesRoot)?.id, [state]);
  return (team && canWrite(team.rootId) ? team.rootId : undefined) ?? own ?? teams[0]?.rootId ?? null;
}
