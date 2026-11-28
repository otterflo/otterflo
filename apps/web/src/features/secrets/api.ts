/**
 * Secrets through the product API (contracts/secrets.md, "Endpoints"): the list (members too),
 * adding one, replacing its value, changing where it works and which runs use it, and deleting
 * it. Values only ever go up; nothing here reads one back.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import type { CreateSecretInput, RepoMount, Secret, UpdateSecretInput } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const one = (workspaceId: string, secretId: string) => `${ws(workspaceId)}/secrets/${encodeURIComponent(secretId)}`;

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export function createSecretsApi(request: Requester) {
  return {
    list: (workspaceId: string) => request<Secret[]>("GET", `${ws(workspaceId)}/secrets`),
    create: (workspaceId: string, input: CreateSecretInput) => request<Secret>("POST", `${ws(workspaceId)}/secrets`, input),
    update: (workspaceId: string, secretId: string, input: UpdateSecretInput) => request<Secret>("PATCH", one(workspaceId, secretId), input),
    remove: (workspaceId: string, secretId: string) => request<void>("DELETE", one(workspaceId, secretId)),
    /** The repos mounted in Files, for "A repo" (contracts/github.md, "REST"; under `plugins` since 2026-11-28). */
    repos: (workspaceId: string) => request<RepoMount[]>("GET", `${ws(workspaceId)}/plugins/repos`),
  };
}

export const secretsApi = createSecretsApi((method, path, body) => api.request(method, path, body));

export const secretKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "secrets"] as const,
  repos: (workspaceId: string) => ["workspaces", workspaceId, "repos"] as const,
};

/** The workspace's secrets, by name: names and where they work, never values. */
export const secretsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: secretKeys.all(workspaceId), queryFn: () => secretsApi.list(workspaceId) });

/** Repos mounted in Files. A server without GitHub answers 503: the picker then says there are none. */
export const reposQuery = (workspaceId: string) =>
  queryOptions({ queryKey: secretKeys.repos(workspaceId), queryFn: () => secretsApi.repos(workspaceId), retry: false, staleTime: 30_000 });

export function useCreateSecret(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: CreateSecretInput) => secretsApi.create(workspaceId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all(workspaceId) }),
  });
}

export function useUpdateSecret(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ secretId, input }: { secretId: string; input: UpdateSecretInput }) => secretsApi.update(workspaceId, secretId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all(workspaceId) }),
  });
}

export function useDeleteSecret(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (secretId: string) => secretsApi.remove(workspaceId, secretId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all(workspaceId) }),
  });
}
