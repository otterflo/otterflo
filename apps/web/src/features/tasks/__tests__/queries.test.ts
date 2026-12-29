import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { settingsKeys } from "@/features/settings/api";
import { pickerQueries, subscribeTaskFiles, taskKeys } from "../queries";

const WORKSPACE = "ws_1";

describe("the agent picker's caches", () => {
  it("are the settings screens' own, so their changes refresh the picker", async () => {
    const queryClient = new QueryClient();
    const queries = Object.values(pickerQueries(WORKSPACE));
    // Any data will do: the test watches whether each cache is marked stale.
    for (const query of queries) queryClient.setQueryData(query.queryKey as readonly unknown[], []);

    // What the settings mutations invalidate: agents turned on or off, providers, defaults.
    await queryClient.invalidateQueries({ queryKey: settingsKeys.agents(WORKSPACE) }, { cancelRefetch: false });
    await queryClient.invalidateQueries({ queryKey: settingsKeys.agentSettings(WORKSPACE) }, { cancelRefetch: false });
    await queryClient.invalidateQueries({ queryKey: settingsKeys.modelProviders(WORKSPACE) }, { cancelRefetch: false });

    for (const query of queries) expect(queryClient.getQueryState(query.queryKey)?.isInvalidated).toBe(true);
  });

  it("read the agents list, not the agent settings' old agents", () => {
    const { agents, settings, providers } = pickerQueries(WORKSPACE);
    expect(agents.queryKey).toEqual(settingsKeys.agents(WORKSPACE));
    expect(settings.queryKey).toEqual(settingsKeys.agentSettings(WORKSPACE));
    expect(providers.queryKey).toEqual(settingsKeys.modelProviders(WORKSPACE));
  });

  it("keep the task keys to tasks and projects", () => {
    expect(Object.keys(taskKeys).sort()).toEqual(["activity", "all", "detail", "list", "lists", "projects"]);
  });
});

describe("task file updates", () => {
  type Listener = (event: { path: string; nodeKind: string; kind: string }) => void;
  function fakeSession() {
    const listeners = new Set<Listener>();
    const subscribeEvents = vi.fn((listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
    return { session: { sync: { subscribeEvents } } as never, listeners, subscribeEvents };
  }

  it("share one feed subscription, and the last screen to leave ends it", () => {
    const { session, listeners, subscribeEvents } = fakeSession();
    const queryClient = new QueryClient();
    const stopTree = subscribeTaskFiles(session, queryClient, WORKSPACE);
    const stopBoard = subscribeTaskFiles(session, queryClient, WORKSPACE);
    expect(subscribeEvents).toHaveBeenCalledTimes(1);
    stopTree();
    expect(listeners.size).toBe(1);
    stopBoard();
    expect(listeners.size).toBe(0);
    subscribeTaskFiles(session, queryClient, WORKSPACE)();
    expect(subscribeEvents).toHaveBeenCalledTimes(2);
  });

  it("refresh the task lists a beat after a task file changes", async () => {
    vi.useFakeTimers();
    try {
      const { session, listeners } = fakeSession();
      const queryClient = new QueryClient();
      queryClient.setQueryData(taskKeys.list(WORKSPACE, {}), []);
      const stop = subscribeTaskFiles(session, queryClient, WORKSPACE);
      for (const listener of listeners) listener({ path: "/Marketing/notes.md", nodeKind: "file", kind: "update" });
      await vi.advanceTimersByTimeAsync(400);
      expect(queryClient.getQueryState(taskKeys.list(WORKSPACE, {}))?.isInvalidated).toBe(false);
      for (const listener of listeners) listener({ path: "/Marketing/tasks/MKT-1 Plan.md", nodeKind: "file", kind: "update" });
      await vi.advanceTimersByTimeAsync(400);
      expect(queryClient.getQueryState(taskKeys.list(WORKSPACE, {}))?.isInvalidated).toBe(true);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refresh them after a folder change that takes tasks along, a folder that is brought back too", async () => {
    vi.useFakeTimers();
    try {
      const { session, listeners } = fakeSession();
      const queryClient = new QueryClient();
      const list = taskKeys.list(WORKSPACE, {});
      const stop = subscribeTaskFiles(session, queryClient, WORKSPACE);
      const refreshes = async (kind: string) => {
        queryClient.setQueryData(list, []);
        for (const listener of listeners) listener({ path: "/Marketing/Launch", nodeKind: "folder", kind });
        await vi.advanceTimersByTimeAsync(400);
        return queryClient.getQueryState(list)?.isInvalidated;
      };
      for (const kind of ["rename", "move", "delete", "restore"]) expect(await refreshes(kind), kind).toBe(true);
      // A new folder is empty.
      expect(await refreshes("create")).toBe(false);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
