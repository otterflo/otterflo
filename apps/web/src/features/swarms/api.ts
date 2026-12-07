import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { settingsKeys } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { mergeHelperRows, type SwarmLive } from "./events";
import { parseInFlightRaw, parseLeadHelpers, type InFlightRaw } from "./parse";
import { type HelperRow, type HelpersSettings, type LeadHelpers } from "./types";
import { isGoing } from "./words";

/*
 * The API's routes for leads and the agents they start (contracts/agent-swarms.md, "REST"; In
 * flight). Until a route is there, "not found" reads as a lead with no agents (or nothing in
 * flight), so the screens stay as they were on a server without them.
 */

const enc = encodeURIComponent;
const ws = (workspaceId: string) => `/v1/workspaces/${enc(workspaceId)}`;

const NO_AGENTS: LeadHelpers = { swarm: null, helpers: [] };

/**
 * Not there yet (404, or 503 `unavailable` while the API's supervisor isn't built), or not for this
 * reader (403): no agents to show.
 */
const missing = (error: unknown) => isApiError(error) && (error.status === 404 || error.status === 403 || (error.status === 503 && error.code === "unavailable"));

export interface ReviewAllResult {
  files: Array<{ path: string; nodeId: string | null; runId: string | null; decision: string; result: "kept" | "rewound" | "conflict" | "not_found" }>;
  tasks: Array<{ id: string; status: string }>;
}

const RESULTS = ["kept", "rewound", "conflict", "not_found"] as const;

function parseReviewAll(value: unknown): ReviewAllResult {
  const data = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const files = Array.isArray(data.files)
    ? data.files.flatMap((item): ReviewAllResult["files"] => {
        const file = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        const path = typeof file?.path === "string" ? file.path : null;
        const result = RESULTS.find((each) => each === file?.result);
        if (!file || !path || !result) return [];
        return [{ path, nodeId: typeof file.nodeId === "string" ? file.nodeId : null, runId: typeof file.runId === "string" ? file.runId : null, decision: String(file.decision ?? ""), result }];
      })
    : [];
  const tasks = Array.isArray(data.tasks)
    ? data.tasks.flatMap((item) => {
        const task = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        return task && typeof task.id === "string" ? [{ id: task.id, status: typeof task.status === "string" ? task.status : "" }] : [];
      })
    : [];
  return { files, tasks };
}

export const swarmsApi = {
  /** `GET /v1/runs/:runId/helpers`: the agents a run started, in start order. */
  runHelpers: async (runId: string): Promise<LeadHelpers> => {
    try {
      return parseLeadHelpers(await api.request<unknown>("GET", `/v1/runs/${enc(runId)}/helpers`));
    } catch (error) {
      if (missing(error)) return NO_AGENTS;
      throw error;
    }
  },
  /** `POST /v1/runs/:runId/stop`: a lead's stop stops the agents it started too. */
  stopRun: async (runId: string): Promise<{ helpersStopping: number }> => {
    const answer = await api.request<{ helpersStopping?: unknown } | undefined>("POST", `/v1/runs/${enc(runId)}/stop`);
    return { helpersStopping: typeof answer?.helpersStopping === "number" ? answer.helpersStopping : 0 };
  },
  /** `POST /v1/swarms/:swarmId/stop`: every agent of a local agent's swarm (or a lead's, the lead going on). */
  stopSwarm: async (swarmId: string): Promise<{ helpersStopping: number }> => {
    const answer = await api.request<{ helpersStopping?: unknown } | undefined>("POST", `/v1/swarms/${enc(swarmId)}/stop`);
    return { helpersStopping: typeof answer?.helpersStopping === "number" ? answer.helpersStopping : 0 };
  },
  /** Keep all or Rewind all: every file a lead and its agents changed. `409` while any of them is going. */
  reviewAll: async (target: { runId: string } | { swarmId: string }, decision: "keep" | "rewind"): Promise<ReviewAllResult> => {
    const path = "runId" in target ? `/v1/runs/${enc(target.runId)}/review-all` : `/v1/swarms/${enc(target.swarmId)}/review-all`;
    return parseReviewAll(await api.request<unknown>("POST", path, { decision }));
  },
  /** `GET /v1/workspaces/:id/in-flight`, or null on a server without it. */
  inFlight: async (workspaceId: string): Promise<InFlightRaw | null> => {
    try {
      return parseInFlightRaw(await api.request<unknown>("GET", `${ws(workspaceId)}/in-flight`));
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  },
  /** The tasks a task lead's agents work on (`?parent=DEV-12`). A server without the filter answers none. */
  tasksOf: async (workspaceId: string, parentTaskId: string): Promise<TaskSummary[]> => {
    try {
      const tasks = await api.request<unknown>("GET", `${ws(workspaceId)}/tasks?parent=${enc(parentTaskId)}`);
      // A server that ignores the filter answers every task: keep only those it started.
      return Array.isArray(tasks) ? (tasks as Array<TaskSummary & { parent?: { id?: string } | null }>).filter((task) => task?.parent?.id === parentTaskId) : [];
    } catch (error) {
      if (missing(error) || (isApiError(error) && error.status === 400)) return [];
      throw error;
    }
  },
  /** The agent settings' `helpers` (owners and admins). */
  setHelpersSettings: (workspaceId: string, helpers: Partial<Omit<HelpersSettings, "routines">> & { routines?: Partial<HelpersSettings["routines"]> }) =>
    api.request<unknown>("PATCH", `${ws(workspaceId)}/agent-settings`, { helpers }),
  /** A run, for a helper task's "Started from" line: its lead's status. */
  getRun: (runId: string) => api.request<{ id: string; status: string; agent?: { id: string; name: string }; startedBy?: { userId: string; name: string } }>("GET", `/v1/runs/${enc(runId)}`),
};

export const swarmKeys = {
  helpers: (runId: string) => ["swarms", "run", runId, "helpers"] as const,
  run: (runId: string) => ["swarms", "run", runId] as const,
  inFlight: (workspaceId: string) => ["workspaces", workspaceId, "in-flight"] as const,
  /** Under the tasks' own key, so whatever refreshes tasks refreshes these too. */
  tasksOf: (workspaceId: string, taskId: string) => [...taskKeys.all(workspaceId), "parent", taskId] as const,
};

/** A lead's agents: read every 5 seconds while any is going, otherwise when asked. */
export const leadHelpersQuery = (runId: string) =>
  queryOptions({
    queryKey: swarmKeys.helpers(runId),
    queryFn: () => swarmsApi.runHelpers(runId),
    retry: false,
    staleTime: 2_000,
    refetchInterval: (query) => (query.state.data?.helpers.some((row) => isGoing(row.state)) ? 5_000 : false),
  });

export const inFlightQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: swarmKeys.inFlight(workspaceId),
    queryFn: () => swarmsApi.inFlight(workspaceId),
    retry: false,
    refetchInterval: 15_000,
  });

export const tasksOfQuery = (workspaceId: string, taskId: string) =>
  queryOptions({
    queryKey: swarmKeys.tasksOf(workspaceId, taskId),
    queryFn: () => swarmsApi.tasksOf(workspaceId, taskId),
    retry: false,
    staleTime: 15_000,
  });

export const leadRunQuery = (runId: string) =>
  queryOptions({
    queryKey: swarmKeys.run(runId),
    queryFn: async () => {
      try {
        return await swarmsApi.getRun(runId);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 15_000,
  });

/** The newest event each lead's list was read again for: several screens show one lead, one read is enough. */
const readFor = new Map<string, number>();

export interface LeadAgents {
  /** Its agents in start order: the list, with what events said since. */
  rows: HelperRow[];
  swarm: LeadHelpers["swarm"];
  /** The list has answered (or there is nothing to read). */
  loaded: boolean;
}

/**
 * The agents a run started. `enabled`: the run is known to lead (its `swarm`, or events about
 * its agents); nothing is read for other runs. `live`: what its own events said, in a chat.
 */
export function useLeadAgents(runId: string | null | undefined, options: { enabled: boolean; live?: SwarmLive | null }): LeadAgents {
  const queryClient = useQueryClient();
  const id = runId ?? "";
  const listed = useQuery({ ...leadHelpersQuery(id), enabled: options.enabled && Boolean(id) });
  const liveSeq = options.live?.lastSeq ?? 0;
  // An event about its agents: read the list again, which brings what events don't (rows hidden
  // from this reader, steps so far); until it answers, the event's own row shows.
  useEffect(() => {
    if (!id || !options.enabled || liveSeq === 0 || (readFor.get(id) ?? 0) >= liveSeq) return;
    readFor.set(id, liveSeq);
    void queryClient.invalidateQueries({ queryKey: swarmKeys.helpers(id) });
  }, [queryClient, id, options.enabled, liveSeq]);
  const rows = useMemo(
    () => mergeHelperRows(listed.data?.helpers ?? [], listed.dataUpdatedAt, options.live),
    [listed.data, listed.dataUpdatedAt, options.live],
  );
  return { rows, swarm: listed.data?.swarm ?? null, loaded: !options.enabled || listed.isFetched };
}

/** Keep all or Rewind all, then everything that shows files, reviews and tasks reads again. */
export function useReviewAll(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ target, decision }: { target: { runId: string } | { swarmId: string }; decision: "keep" | "rewind" }) => swarmsApi.reviewAll(target, decision),
    onSettled: (_answer, _error, { target }) => {
      if ("runId" in target) void queryClient.invalidateQueries({ queryKey: swarmKeys.helpers(target.runId) });
      void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: swarmKeys.inFlight(workspaceId) });
    },
  });
}

/** Stops a lead with the agents it started, or a swarm's agents alone. */
export function useStopAgents(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (target: { runId: string } | { swarmId: string }) => ("runId" in target ? swarmsApi.stopRun(target.runId) : swarmsApi.stopSwarm(target.swarmId)),
    onSettled: (_answer, _error, target) => {
      if ("runId" in target) void queryClient.invalidateQueries({ queryKey: swarmKeys.helpers(target.runId) });
      void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: swarmKeys.inFlight(workspaceId) });
    },
  });
}

/** Changes the workspace's limits on agents that start agents (owners and admins). */
export function useSetHelpersSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (helpers: Parameters<typeof swarmsApi.setHelpersSettings>[1]) => swarmsApi.setHelpersSettings(workspaceId, helpers),
    onSuccess: (settings) => {
      if (settings && typeof settings === "object") queryClient.setQueryData(settingsKeys.agentSettings(workspaceId), settings as never);
      else void queryClient.invalidateQueries({ queryKey: settingsKeys.agentSettings(workspaceId) });
    },
  });
}
