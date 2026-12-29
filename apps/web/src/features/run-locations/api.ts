/**
 * Run locations through the product API (contracts/run-locations.md): the places for the picker,
 * the person's run order, the workspace's bounds (owners and admins change them), moving a run,
 * Keep waiting, the Inbox's `run_place` cards, a runner's sign-in code, and a team server's
 * "Members can send runs here". Signed in only: API keys get 403 on all of it.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { saveAtOnce } from "@/features/settings/api";
import { runnerKeys } from "@/features/runners/api";
import type { Runner } from "@/features/runners/types";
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
  const queryKey = runLocationKeys.order(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (order: RunOrder, { order: next, ...rest }: RunOrderInput) => {
        const known = [...order.order, ...(queryClient.getQueryData<Place[]>(runLocationKeys.places(workspaceId, null)) ?? [])];
        const places = next.flatMap(({ where }) => known.find((place) => place.where === where) ?? []);
        return { ...order, ...rest, order: places.length === next.length ? places : order.order };
      },
      save: (input) => api.request<RunOrder>("PUT", `${ws(workspaceId)}/run-order/mine`, input),
      onSaved: (order) => {
        queryClient.setQueryData(queryKey, order);
        void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
      },
    }),
  );
}

export function usePatchRunLocationSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = runLocationKeys.settings(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (settings: RunLocationSettings, patch: RunLocationSettingsPatch): RunLocationSettings => ({
        ...settings,
        ...patch,
        allow: { ...settings.allow, ...patch.allow },
        otterfloStarts: { ...settings.otterfloStarts, ...patch.otterfloStarts },
      }),
      save: (patch) => api.request<RunLocationSettings>("PATCH", `${ws(workspaceId)}/run-locations`, patch),
      onSaved: (settings) => {
        queryClient.setQueryData(queryKey, settings);
        void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
      },
    }),
  );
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
  const queryKey = runnerKeys.all(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (runners: Runner[], { runnerId, members }: { runnerId: string; members: boolean }) =>
        runners.map((runner) => (runner.id === runnerId ? { ...runner, members } : runner)),
      save: ({ runnerId, members }) => api.request<unknown>("PATCH", `/v1/runners/${encodeURIComponent(runnerId)}`, { members }),
      onSaved: () => {
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspaceId) });
      },
    }),
  );
}
