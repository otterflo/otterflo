import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { RunState } from "@/features/chats/run-state";
import type { RunsStore } from "@/features/chats/runs-store";
import { useActiveRuns, useRunsStore } from "@/features/chats/use-runs";
import { runKeys, runningQuery, type ActiveRunEntry } from "./api";
import { runningRows, type RunningRow } from "./running";

/*
 * The Running list, live: the API's list (read every 15 seconds, and again at once when a run
 * starts or ends in this tab), with each run's state from the runs store. The runs the person
 * started are followed live already (use-runs.ts); with `watch`, while the list is open, every
 * listed run's events are read too, so each row's step line moves as the run does.
 */

const NO_ENTRIES: readonly ActiveRunEntry[] = Object.freeze([]);

/** Several runs' states from the store, as one snapshot that changes only when one of them does. In flight reads it too. */
export function useRunStates(store: RunsStore, ids: readonly string[]): ReadonlyMap<string, RunState> {
  const key = ids.join(",");
  const cache = useRef<{ key: string; states: RunState[]; map: ReadonlyMap<string, RunState> } | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = key ? key.split(",").map((id) => store.subscribeRun(id, listener)) : [];
      return () => {
        for (const off of offs) off();
      };
    },
    [store, key],
  );
  const snapshot = () => {
    const runIds = key ? key.split(",") : [];
    const states = runIds.map((id) => store.getRun(id));
    const previous = cache.current;
    if (previous && previous.key === key && previous.states.every((state, index) => state === states[index])) return previous.map;
    const map = new Map(runIds.map((id, index) => [id, states[index]!]));
    cache.current = { key, states, map };
    return map;
  };
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useRunning(options: { watch?: boolean } = {}): { rows: RunningRow[]; entries: readonly ActiveRunEntry[]; loaded: boolean } {
  const { workspace, me } = useActiveWorkspace();
  const store = useRunsStore();
  const queryClient = useQueryClient();
  const query = useQuery(runningQuery(workspace.id));
  const entries = query.data ?? NO_ENTRIES;
  const ids = useMemo(() => entries.map((entry) => entry.id), [entries]);
  const states = useRunStates(store, ids);

  const refresh = useCallback(() => void queryClient.invalidateQueries({ queryKey: runKeys.running(workspace.id) }), [queryClient, workspace.id]);
  // A run that ended here leaves the list now; the list reads again to catch up.
  useEffect(() => store.subscribeChanges((change) => (change.type === "ended" ? refresh() : undefined)), [store, refresh]);
  // A run of the person's that started here, or that the status bar's list found, joins at once.
  const active = useActiveRuns();
  const listed = useRef(new Set<string>());
  listed.current = new Set(ids);
  useEffect(() => {
    if (active.some((run) => run.startedBy.userId === me.user.id && !listed.current.has(run.runId))) refresh();
  }, [active, me.user.id, refresh]);

  // While the list is open: every row's run, live.
  const watchKey = options.watch ? ids.join(",") : "";
  useEffect(() => {
    if (!watchKey) return;
    const releases = watchKey.split(",").map((id) => store.watch(id));
    return () => {
      for (const release of releases) release();
    };
  }, [store, watchKey]);

  const rows = useMemo(() => runningRows(entries, (id) => states.get(id), me.user.id), [entries, states, me.user.id]);
  return { rows, entries, loaded: query.isSuccess };
}
