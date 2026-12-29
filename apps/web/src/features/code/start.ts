import { useEffect } from "react";
import type { Team } from "@/lib/api/types";
import { readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import type { RepoMount } from "@/features/github/types";
import type { RunningRow } from "@/features/runs/running";
import { panelRows, rowState, type CodeChange } from "./list";
import { isChange, type ChangeRef } from "./place";

/*
 * What Code opens with: the change somebody had open last on this device, while it is still open, else
 * the first one in the side panel.
 */

/** At most this many changes of a repository are in the side panel. "See all" leads to the rest. */
export const PANEL_ROWS = 5;

const keyOf = (workspaceId: string) => personKey(`otterflo.code.${workspaceId}.last`);

const isRef = (value: unknown): value is ChangeRef | null => value === null || (typeof value === "object" && "mountId" in value && "number" in value);

export const lastChange = (workspaceId: string): ChangeRef | null => readStored<ChangeRef | null>(keyOf(workspaceId), null, isRef);

/** Called by a change's page: it is the one Code opens with next time. */
export function useRememberChange(workspaceId: string, { mountId, number, chatId, taskId }: ChangeRef): void {
  useEffect(() => writeStored(keyOf(workspaceId), { mountId, number, chatId, taskId }), [workspaceId, mountId, number, chatId, taskId]);
}

/** The repositories in the order of the side panel: by team folder, and by name in each. */
export function inPanelOrder<Repo extends Pick<RepoMount, "teamId" | "name">>(repos: readonly Repo[], teams: Iterable<Pick<Team, "id">>): Repo[] {
  return [...teams].flatMap(({ id }) => reposOf(repos, id));
}

/** A team folder's repositories, by name. */
export const reposOf = <Repo extends Pick<RepoMount, "teamId" | "name">>(repos: readonly Repo[], teamId: string): Repo[] =>
  repos.filter((repo) => repo.teamId === teamId).sort((one, other) => one.name.localeCompare(other.name));

export function startWith({
  last,
  open,
  repos,
  runs,
}: {
  last: ChangeRef | null;
  /** What is open, as the list has it. */
  open: readonly CodeChange[];
  /** In the panel's order. */
  repos: ReadonlyArray<Pick<RepoMount, "id">>;
  runs: readonly RunningRow[];
}): CodeChange | null {
  const before = open.find((change) => isChange(change, last));
  if (before) return before;
  for (const repo of repos) {
    const [first] = panelRows(
      open.filter(({ mountId }) => mountId === repo.id),
      (change) => rowState(change, runs),
      PANEL_ROWS,
    );
    if (first) return first;
  }
  return null;
}
