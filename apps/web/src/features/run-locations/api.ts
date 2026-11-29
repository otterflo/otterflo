/**
 * Run locations through the product API (contracts/run-locations.md): the places for the picker,
 * the person's run order, the workspace's bounds (owners and admins change them), moving a run,
 * Keep waiting, the Inbox's `run_place` cards, a runner's sign-in code, and a team server's
 * "Members can send runs here". Signed in only: API keys get 403 on all of it.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import { runnerKeys } from "@/features/runners/api";
import type { DeviceCodeKind, DeviceCodeRequest, InboxRunPlace, Place, RunLocationSettings, RunLocationSettingsPatch, RunOrder, RunOrderInput } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const run = (runId: string) => `/v1/runs/${encodeURIComponent(runId)}`;
const code = (userCode: string) => `/v1/runner/device-codes/${encodeURIComponent(userCode)}`;

export const runLocationKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "run-locations"] as const,
  places: (workspaceId: string, agent: string | null) => ["workspaces", workspaceId, "run-locations", "places", agent ?? ""] as const,
  order: (workspaceId: string) => ["workspaces", workspaceId, "run-locations", "order"] as const,
  settings: (workspaceId: string) => ["workspaces", workspaceId, "run-locations", "settings"] as const,
  inbox: (workspaceId: string, status: "open" | "all") => ["workspaces", workspaceId, "run-locations", "inbox", status] as const,
  code: (userCode: string) => ["runner-device-codes", userCode] as const,
};

/** Every place the person could send that agent's run to, each with its state now. */
export const placesQuery = (workspaceId: string, agent: string | null) =>
  queryOptions({
    queryKey: runLocationKeys.places(workspaceId, agent),
    queryFn: () => api.request<Place[]>("GET", `${ws(workspaceId)}/places${agent ? `?agent=${encodeURIComponent(agent)}` : ""}`),
    staleTime: 10_000,
  });

export const runOrderQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: runLocationKeys.order(workspaceId),
    queryFn: () => api.request<RunOrder>("GET", `${ws(workspaceId)}/run-order/mine`),
  });

export const runLocationSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: runLocationKeys.settings(workspaceId),
    queryFn: () => api.request<RunLocationSettings>("GET", `${ws(workspaceId)}/run-locations`),
  });

export const runPlacesInboxQuery = (workspaceId: string, status: "open" | "all") =>
  queryOptions({
    queryKey: runLocationKeys.inbox(workspaceId, status),
    queryFn: () => api.request<InboxRunPlace[]>("GET", `${ws(workspaceId)}/inbox/run-places?status=${status}`),
  });

export const deviceCodeQuery = (userCode: string) =>
  queryOptions({
    queryKey: runLocationKeys.code(userCode),
    queryFn: () => api.request<DeviceCodeRequest>("GET", code(userCode)),
    retry: false,
    staleTime: Infinity,
  });

export function usePutRunOrder(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RunOrderInput) => api.request<RunOrder>("PUT", `${ws(workspaceId)}/run-order/mine`, input),
    onSuccess: (order) => {
      queryClient.setQueryData(runLocationKeys.order(workspaceId), order);
      void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
    },
  });
}

export function usePatchRunLocationSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (patch: RunLocationSettingsPatch) => api.request<RunLocationSettings>("PATCH", `${ws(workspaceId)}/run-locations`, patch),
    onSuccess: (settings) => {
      queryClient.setQueryData(runLocationKeys.settings(workspaceId), settings);
      void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
    },
  });
}

/** Run it there / Finish there: the run stops and a new one carries it on at `where`. */
export function useMoveRun(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, where }: { runId: string; where: string }) => api.request<{ id: string }>("POST", `${run(runId)}/move`, { where }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) }),
  });
}

/** Keep waiting: the card leaves Needs you, and the run waits for its place as before. */
export function useKeepWaiting(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.request<void>("POST", `${run(runId)}/keep-waiting`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) }),
  });
}

export const deviceCodeApi = {
  approve: (userCode: string, body: { workspaceId: string; kind: DeviceCodeKind; name: string }) => api.request<void>("POST", `${code(userCode)}/approve`, body),
  deny: (userCode: string) => api.request<void>("POST", `${code(userCode)}/deny`),
};

/** A team server's "Members can send runs here": owners and admins. */
export function useRunnerMembers(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ runnerId, members }: { runnerId: string; members: boolean }) =>
      api.request<unknown>("PATCH", `/v1/runners/${encodeURIComponent(runnerId)}`, { members }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runnerKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
    },
  });
}
