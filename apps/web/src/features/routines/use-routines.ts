import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Run } from "@/features/tasks/types";
import { activeRunsQuery, routinesQuery, runQuery } from "./api";
import { isRunActive } from "./display";
import type { Routine } from "./types";

/*
 * What the Routines screens read: every routine the person can see (one request feeds the side
 * panel and every list), the runs going now by routine, and runs by id for their time and cost.
 */

export function useRoutines() {
  const { workspace } = useActiveWorkspace();
  return useQuery(routinesQuery(workspace.id));
}

/**
 * The runs going now, by the routine that started them. Owners and admins see the workspace's;
 * members see their own, which covers their routines (a routine's run acts for its owner).
 */
export function useActiveRoutineRuns(enabled = true): ReadonlyMap<string, Run> {
  const { workspace } = useActiveWorkspace();
  const mine = workspace.role === "member";
  const runs = useQuery({ ...activeRunsQuery(workspace.id, mine), enabled });
  return useMemo(() => {
    const byRoutine = new Map<string, Run>();
    for (const run of runs.data ?? []) if (run.routineId && isRunActive(run.status)) byRoutine.set(run.routineId, run);
    return byRoutine;
  }, [runs.data]);
}

/** Runs by id: each as the reader may see it, or missing when they can't. */
export function useRuns(runIds: readonly string[], activeIds: ReadonlySet<string> = new Set()): ReadonlyMap<string, Run> {
  const unique = useMemo(() => [...new Set(runIds)], [runIds.join(",")]);
  const results = useQueries({ queries: unique.map((id) => runQuery(id, activeIds.has(id))) });
  const key = results.map((result) => result.dataUpdatedAt).join(",");
  return useMemo(() => {
    const runs = new Map<string, Run>();
    results.forEach((result, index) => {
      if (result.data) runs.set(unique[index]!, result.data);
    });
    return runs;
  }, [key, unique]);
}

/** The last run of each routine in a list, for its Last run cell. */
export function useLastRuns(routines: readonly Routine[]): ReadonlyMap<string, Run> {
  const ids = routines.map((routine) => routine.lastFiring?.runId).filter((id): id is string => Boolean(id));
  return useRuns(ids);
}
