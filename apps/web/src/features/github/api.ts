import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Run, StartRunInput } from "@/features/tasks/types";
import type {
  ChatBranch,
  GithubBranchUpdated,
  GithubRepository,
  GithubStatus,
  OpenedPullRequest,
  RepoBranch,
  RepoFile,
  RepoMount,
  RepoPull,
  RepoTree,
  TaskBranch,
  Watch,
} from "./types";

/*
 * GitHub's routes (contracts/github.md, "REST" and "Reads"), under `plugins` since 2026-11-28
 * (contracts/plugins.md, "Routes: old and new"). A server without GitHub, or a repo whose link is
 * gone, answers 503 `unavailable`; a ref or path that isn't there, or a server from before the
 * reads, answers 404. A task's Code card and a chat's branch strip say which (`githubLoadState`):
 * GitHub isn't set up on this server, or it couldn't be reached and Try again reads it again.
 */

export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const task = (taskId: string) => `/v1/tasks/${encodeURIComponent(taskId)}`;
const chat = (chatId: string) => `/v1/chats/${encodeURIComponent(chatId)}`;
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
    /** Its repos stay in Files, disconnected, unless they are taken out with it. */
    disconnect: (workspaceId: string, { takeOut = false }: { takeOut?: boolean } = {}) => request<void>("DELETE", `${ws(workspaceId)}/plugins/github${takeOut ? "?repos=remove" : ""}`),
    repositories: (workspaceId: string) => request<GithubRepository[]>("GET", `${ws(workspaceId)}/plugins/github/repositories`),
    mounts: (workspaceId: string) => request<RepoMount[]>("GET", `${ws(workspaceId)}/plugins/repos`),
    addToFiles: (workspaceId: string, input: { repo: string; path: string }) => request<RepoMount>("POST", `${ws(workspaceId)}/plugins/repos`, input),
    removeFromFiles: (mountId: string) => request<void>("DELETE", mount(mountId)),
    taskBranches: (workspaceId: string, taskId: string) =>
      request<TaskBranch[]>("GET", `${task(taskId)}/pull-requests?workspaceId=${encodeURIComponent(workspaceId)}`),
    /** Watching a task's pull request, on or off ("Watching a pull request"). */
    watchTaskBranch: (taskId: string, mountId: string, on: boolean) =>
      request<Watch>("PUT", `${task(taskId)}/branches/${encodeURIComponent(mountId)}/watch`, { on }),
    /** A chat's branches, one per repo it worked in, by path ("REST for repo work"). */
    chatBranches: (chatId: string) => request<ChatBranch[]>("GET", `${chat(chatId)}/branches`),
    /** Open pull request: titled and described by AI unless given, never with what the chat is called. */
    openChatPullRequest: (chatId: string, input: { mountId: string; title?: string; body?: string; draft?: boolean }) =>
      request<OpenedPullRequest>("POST", `${chat(chatId)}/pull-requests`, input),
    watchChatBranch: (chatId: string, mountId: string, on: boolean) =>
      request<Watch>("PUT", `${chat(chatId)}/branches/${encodeURIComponent(mountId)}/watch`, { on }),
    branches: (mountId: string) => request<RepoBranch[]>("GET", `${mount(mountId)}/branches`),
    pulls: (mountId: string) => request<RepoPull[]>("GET", `${mount(mountId)}/pull-requests`),
    tree: (mountId: string, ref: string | null, path: string) => request<RepoTree>("GET", `${mount(mountId)}/tree${at(ref, path)}`),
    file: (mountId: string, ref: string | null, path: string) => request<RepoFile>("GET", `${mount(mountId)}/file${at(ref, path)}`),
    /** "Fix the failing check": a new run on the task, marked as fixing that check (contracts/github.md, "Fixing a failed check"). */
    fixCheck: (workspaceId: string, taskId: string, input: StartRunInput & { fixesCheck: { pullRequest: number; check: string } }) =>
      request<Run>("POST", `${task(taskId)}/runs?workspaceId=${encodeURIComponent(workspaceId)}`, input),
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
  /** Under the chat's keys, so what refreshes a chat refreshes its branches. */
  chatBranches: (chatId: string) => ["chats", chatId, "branches"] as const,
};

/** GitHub off on this server (503), or a read the API doesn't have yet (404 on a proposed route). */
export function isUnavailable(error: unknown): boolean {
  return isApiError(error, "unavailable") || (isApiError(error) && error.status === 503);
}

export function isNotBuilt(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.status === 405 || error.status === 501);
}

/**
 * What a GitHub read that failed shows: `not_set_up` on a server without the route (404, 405, 501)
 * or whose GitHub status says it isn't set up (`configured: false`, given when known), `unreachable`
 * for any other 503 (GitHub or the link couldn't be reached), `failed` for anything else.
 */
export function githubLoadState(error: unknown, configured: boolean | null | undefined): "not_set_up" | "unreachable" | "failed" {
  if (isNotBuilt(error)) return "not_set_up";
  if (isUnavailable(error)) return configured === false ? "not_set_up" : "unreachable";
  return "failed";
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

/** A chat's branches; refetched while a pull request's checks are still running. */
export const chatBranchesQuery = (chatId: string) =>
  queryOptions({
    queryKey: githubKeys.chatBranches(chatId),
    queryFn: () => githubApi.chatBranches(chatId),
    retry: false,
    staleTime: 10_000,
    refetchInterval: (query) => (query.state.data?.some((branch) => branch.pullRequest?.checks === "pending") ? 15_000 : false),
  });

/**
 * `github.branch.updated` (contracts/github.md, "REST for repo work"): a branch's push, pull request
 * or watch changed, so the chat's strip or the task's Code card reads it again. A chat run's end
 * means the same for its chat: the end-of-run push may have moved the branch.
 */
export function applyBranchUpdated(queryClient: QueryClient, event: Pick<GithubBranchUpdated, "workspaceId" | "taskId" | "chatId">): void {
  if (event.chatId) void queryClient.invalidateQueries({ queryKey: githubKeys.chatBranches(event.chatId) });
  if (event.taskId) void queryClient.invalidateQueries({ queryKey: githubKeys.taskBranches(event.workspaceId, event.taskId) });
}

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
    mutationFn: (options: { takeOut: boolean }) => githubApi.disconnect(workspaceId, options),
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

/** Open pull request on a chat's branch; the strip reads its branches again either way. */
export function useOpenChatPullRequest(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mountId: string) => githubApi.openChatPullRequest(chatId, { mountId }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: githubKeys.chatBranches(chatId) }),
  });
}

type WatchedRow = { mountId: string; watch?: Watch | null };

/** The rows with one branch's watch replaced. */
export function withWatch<T extends WatchedRow>(rows: readonly T[] | undefined, mountId: string, watch: Watch | null | undefined): T[] | undefined {
  return rows?.map((row) => (row.mountId === mountId ? { ...row, watch } : row));
}

/** The toggle flips at once; a refusal puts the old watch back. */
function useWatchToggle<T extends WatchedRow>(queryKey: readonly unknown[], put: (mountId: string, on: boolean) => Promise<Watch>) {
  const queryClient = useQueryClient();
  const set = (mountId: string, watch: Watch | null | undefined) => queryClient.setQueryData<T[]>(queryKey, (rows) => withWatch(rows, mountId, watch));
  return useMutation({
    mutationFn: ({ mountId, on }: { mountId: string; on: boolean }) => put(mountId, on),
    onMutate: async ({ mountId, on }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<T[]>(queryKey)?.find((row) => row.mountId === mountId)?.watch;
      set(mountId, { wakes: before?.wakes ?? 0, on, stoppedReason: on ? null : "turned_off" });
      return { before };
    },
    onSuccess: (watch, { mountId }) => set(mountId, watch),
    onError: (_error, { mountId }, context) => set(mountId, context?.before),
    onSettled: () => void queryClient.invalidateQueries({ queryKey }),
  });
}

export function useWatchChatBranch(chatId: string) {
  return useWatchToggle<ChatBranch>(githubKeys.chatBranches(chatId), (mountId, on) => githubApi.watchChatBranch(chatId, mountId, on));
}

export function useWatchTaskBranch(workspaceId: string, taskId: string) {
  return useWatchToggle<TaskBranch>(githubKeys.taskBranches(workspaceId, taskId), (mountId, on) => githubApi.watchTaskBranch(taskId, mountId, on));
}
