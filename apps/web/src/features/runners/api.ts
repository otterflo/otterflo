/**
 * Remote runners through the product API (contracts/remote-runners.md): the list, adding one (its
 * token comes back once), renaming and removing. Owners and admins only: members get `403`, and
 * the app never asks for them (`useRunners`).
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { WorkspaceRole } from "@/lib/api/types";
import { canManageWorkspace } from "@/features/settings/permissions";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import { sourceKeys } from "@/features/sources/api";
import type { Run } from "@/features/chats/run-types";
import type { CreatedRunner, Runner } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const one = (runnerId: string) => `/v1/runners/${encodeURIComponent(runnerId)}`;

export const runnerKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "runners"] as const,
  runs: (workspaceId: string) => ["workspaces", workspaceId, "runners", "runs"] as const,
};

/** The workspace's runners, by name. Revoked runners are left out. */
export const runnersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: runnerKeys.all(workspaceId),
    queryFn: () => api.request<Runner[]>("GET", `${ws(workspaceId)}/runners`),
  });

/**
 * The workspace's newest runs (owners and admins see everyone's), for a runner's page to pick its
 * own from: the API lists runs by workspace, and each says where it went (`sandbox.runnerId`).
 */
export const workspaceRunsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: runnerKeys.runs(workspaceId),
    queryFn: () => api.request<Run[]>("GET", `${ws(workspaceId)}/runs?limit=200`),
  });

/**
 * The runners the person may send runs to: every runner for owners and admins, none for members,
 * who don't see runners (the founder's call on W102). Members never ask, so they never get a 403.
 * `poll` asks again every few seconds, for pages that show a runner coming online.
 */
export function useRunners(workspaceId: string, role: WorkspaceRole, options: { poll?: number | false; enabled?: boolean } = {}) {
  const allowed = canManageWorkspace(role);
  const query = useQuery({
    ...runnersQuery(workspaceId),
    enabled: allowed && options.enabled !== false,
    staleTime: 15_000,
    retry: false,
    refetchInterval: options.poll ?? false,
  });
  return {
    /** Empty for members, and until the list loads. */
    runners: allowed ? (query.data ?? []) : [],
    /** Members have nothing to load. */
    loaded: !allowed || query.isSuccess || query.isError,
    allowed,
    query,
  };
}

export function useCreateRunner(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (name: string) => api.request<CreatedRunner>("POST", `${ws(workspaceId)}/runners`, { name }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: runnerKeys.all(workspaceId) }),
  });
}

export function useRenameRunner(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ runnerId, name }: { runnerId: string; name: string }) => api.request<Runner>("PATCH", one(runnerId), { name }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: runnerKeys.all(workspaceId) }),
  });
}

/** Revokes a runner: its token stops at once, its runs end, its sources wait for another runner. */
export function useRemoveRunner(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (runnerId: string) => api.request<void>("DELETE", one(runnerId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runnerKeys.all(workspaceId) });
      // Its sources are unreachable now, and its runs ended.
      void queryClient.invalidateQueries({ queryKey: sourceKeys.all(workspaceId) });
    },
  });
}
