/**
 * A person's own Macs through the product API (contracts/remote-runners.md, "A person's Mac"):
 * `GET /v1/workspaces/:id/runners/mine` lists the caller's Macs, for every member, and
 * `POST /v1/runs/:runId/finish-in-cloud` carries a run waiting for a Mac on in Otterflo cloud (W119).
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Run } from "@/features/chats/run-types";
import { runnerKeys } from "./api";
import type { Runner } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export const macKeys = {
  /** Under the runners' key, so what refreshes runners refreshes Macs too. */
  mine: (workspaceId: string) => [...runnerKeys.all(workspaceId), "mine"] as const,
};

/** The caller's own Macs in the workspace, by name. */
export const myMacsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: macKeys.mine(workspaceId),
    queryFn: () => api.request<Runner[]>("GET", `${ws(workspaceId)}/runners/mine`),
  });

/**
 * The person's Macs, for the "Runs on" pickers (W119). An API without them answers with an error,
 * and the person simply has none. Asked again every 30 seconds while shown: a Mac falls asleep.
 */
export function useMyMacs(workspaceId: string, options: { enabled?: boolean } = {}) {
  const query = useQuery({
    ...myMacsQuery(workspaceId),
    enabled: options.enabled !== false,
    staleTime: 15_000,
    retry: false,
    refetchInterval: 30_000,
  });
  const mine = query.data ?? [];
  // `runners/mine` lists the person's own servers beside their Macs (contracts/run-locations.md): Macs only here.
  return { macs: mine.filter((runner) => runner.kind !== "server"), servers: mine.filter((runner) => runner.kind === "server"), loaded: query.isSuccess || query.isError, query };
}

/**
 * "Finish in Otterflo cloud" (W119): stops the run waiting for the Mac and starts it again in the
 * cloud, on the workspace's keys. Answers with the new run.
 */
export function useFinishInCloud(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.request<Run>("POST", `/v1/runs/${encodeURIComponent(runId)}/finish-in-cloud`),
    onSuccess: () => {
      // The task's activity and the chat's runs show the new run.
      void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["chats"] });
    },
  });
}
