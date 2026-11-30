import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Run, StartRunInput } from "@/features/tasks/types";
import type { GithubRepository, GithubStatus, RepoBranch, RepoFile, RepoMount, RepoPull, RepoTree, TaskBranch } from "./types";

/*
 * GitHub's routes (contracts/github.md, "REST" and "Reads"), under `plugins` since 2026-11-28
 * (contracts/plugins.md, "Routes: old and new"). A server without GitHub, or a repo
 * whose link is gone, answers 503 `unavailable`; a ref or path that isn't there, or a server from
 * before the reads, answers 404: the screens leave that part out instead of showing an error.
 */

export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const mount = (mountId: string) => `/v1/plugins/repos/${encodeURIComponent(mountId)}`;
const at = (ref: string | null | undefined, path: string) => {
  const query = new URLSearchParams();
  if (ref) query.set("ref", ref);
  if (path) query.set("path", path);
  const text = query.toString();
  return text ? `?${text}` : "";
};

export function createGithubApi(request: Requester) {
  return {
    status: (workspaceId: string) => request<GithubStatus>("GET", `${ws(workspaceId)}/plugins/github`),
    installLink: (workspaceId: string) => request<{ url: string }>("POST", `${ws(workspaceId)}/plugins/github/install`),
    disconnect: (workspaceId: string) => request<void>("DELETE", `${ws(workspaceId)}/plugins/github`),
    repositories: (workspaceId: string) => request<GithubRepository[]>("GET", `${ws(workspaceId)}/plugins/github/repositories`),
    mounts: (workspaceId: string) => request<RepoMount[]>("GET", `${ws(workspaceId)}/plugins/repos`),
    addToFiles: (workspaceId: string, input: { repo: string; path: string }) => request<RepoMount>("POST", `${ws(workspaceId)}/plugins/repos`, input),
    removeFromFiles: (mountId: string) => request<void>("DELETE", mount(mountId)),
    taskBranches: (workspaceId: string, taskId: string) =>
      request<TaskBranch[]>("GET", `/v1/tasks/${encodeURIComponent(taskId)}/pull-requests?workspaceId=${encodeURIComponent(workspaceId)}`),
    branches: (mountId: string) => request<RepoBranch[]>("GET", `${mount(mountId)}/branches`),
    pulls: (mountId: string) => request<RepoPull[]>("GET", `${mount(mountId)}/pull-requests`),
    tree: (mountId: string, ref: string | null, path: string) => request<RepoTree>("GET", `${mount(mountId)}/tree${at(ref, path)}`),
    file: (mountId: string, ref: string | null, path: string) => request<RepoFile>("GET", `${mount(mountId)}/file${at(ref, path)}`),
    /** "Fix the failing check": a new run on the task, marked as fixing that check (contracts/github.md, "Fixing a failed check"). */
    fixCheck: (workspaceId: string, taskId: string, input: StartRunInput & { fixesCheck: { pullRequest: number; check: string } }) =>
      request<Run>("POST", `/v1/tasks/${encodeURIComponent(taskId)}/runs?workspaceId=${encodeURIComponent(workspaceId)}`, input),
  };
}

export const githubApi = createGithubApi((method, path, body) => api.request(method, path, body));

export const githubKeys = {
  status: (workspaceId: string) => ["workspaces", workspaceId, "github"] as const,
  repositories: (workspaceId: string) => ["workspaces", workspaceId, "github", "repositories"] as const,
  /** Shared with features/secrets' repo picker: the same route, the same rows. */
  mounts: (workspaceId: string) => ["workspaces", workspaceId, "repos"] as const,
  branches: (workspaceId: string, mountId: string) => ["workspaces", workspaceId, "repos", mountId, "branches"] as const,
  pulls: (workspaceId: string, mountId: string) => ["workspaces", workspaceId, "repos", mountId, "pulls"] as const,
  tree: (workspaceId: string, mountId: string, ref: string | null, path: string) =>
    ["workspaces", workspaceId, "repos", mountId, "tree", ref ?? "", path] as const,
  file: (workspaceId: string, mountId: string, ref: string | null, path: string) =>
    ["workspaces", workspaceId, "repos", mountId, "file", ref ?? "", path] as const,
  /** Under the task's keys, so what refreshes a task refreshes its branches. */
  taskBranches: (workspaceId: string, taskId: string) => ["workspaces", workspaceId, "tasks", "branches", taskId] as const,
};

/** GitHub off on this server (503), or a read the API doesn't have yet (404 on a proposed route). */
export function isUnavailable(error: unknown): boolean {
  return isApiError(error, "unavailable") || (isApiError(error) && error.status === 503);
}

export function isNotBuilt(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.status === 405 || error.status === 501);
}

export const githubStatusQuery = (workspaceId: string) =>
  queryOptions({ queryKey: githubKeys.status(workspaceId), queryFn: () => githubApi.status(workspaceId), retry: false, staleTime: 30_000 });

export const repositoriesQuery = (workspaceId: string) =>
  queryOptions({ queryKey: githubKeys.repositories(workspaceId), queryFn: () => githubApi.repositories(workspaceId), retry: false, staleTime: 30_000 });

export const mountsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: githubKeys.mounts(workspaceId), queryFn: () => githubApi.mounts(workspaceId), retry: false, staleTime: 30_000 });

export const branchesQuery = (workspaceId: string, mountId: string) =>
  queryOptions({ queryKey: githubKeys.branches(workspaceId, mountId), queryFn: () => githubApi.branches(mountId), retry: false, staleTime: 15_000 });

export const pullsQuery = (workspaceId: string, mountId: string) =>
  queryOptions({ queryKey: githubKeys.pulls(workspaceId, mountId), queryFn: () => githubApi.pulls(mountId), retry: false, staleTime: 15_000 });

export const treeQuery = (workspaceId: string, mountId: string, ref: string | null, path: string) =>
  queryOptions({ queryKey: githubKeys.tree(workspaceId, mountId, ref, path), queryFn: () => githubApi.tree(mountId, ref, path), retry: false, staleTime: 30_000 });

export const fileQuery = (workspaceId: string, mountId: string, ref: string | null, path: string) =>
  queryOptions({ queryKey: githubKeys.file(workspaceId, mountId, ref, path), queryFn: () => githubApi.file(mountId, ref, path), retry: false, staleTime: 30_000 });

/** A task's branches; refetched while a pull request's checks are still running. */
export const taskBranchesQuery = (workspaceId: string, taskId: string) =>
  queryOptions({
    queryKey: githubKeys.taskBranches(workspaceId, taskId),
    queryFn: () => githubApi.taskBranches(workspaceId, taskId),
    retry: false,
    staleTime: 10_000,
    refetchInterval: (query) =>
      query.state.data?.some((branch) => branch.checks?.some((check) => check.status !== "completed")) ? 15_000 : false,
  });

/** The repos in Files, or none on a server without GitHub. */
export function useMounts(workspaceId: string) {
  return useQuery(mountsQuery(workspaceId));
}

export function useAddToFiles(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { repo: string; path: string }) => githubApi.addToFiles(workspaceId, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: githubKeys.mounts(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: githubKeys.repositories(workspaceId) });
    },
  });
}

export function useRemoveFromFiles(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mountId: string) => githubApi.removeFromFiles(mountId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: githubKeys.mounts(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: githubKeys.repositories(workspaceId) });
    },
  });
}

export function useInstallGithub(workspaceId: string) {
  return useMutation({
    mutationFn: () => githubApi.installLink(workspaceId),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}

export function useDisconnectGithub(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => githubApi.disconnect(workspaceId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: githubKeys.status(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: githubKeys.mounts(workspaceId) });
    },
  });
}

export function useFixCheck(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: StartRunInput & { fixesCheck: { pullRequest: number; check: string } }) => githubApi.fixCheck(workspaceId, taskId, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "tasks"] }),
  });
}
