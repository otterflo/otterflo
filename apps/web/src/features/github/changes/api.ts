import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { FileViewed } from "@otterflo/diff";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Requester } from "../api";
import type { BranchCommits, ChangeSet, ChangesQuery, Conversation, GithubChangesUpdated, RunChanges, TurnInfo, TurnUndo } from "./types";

/*
 * The changes routes (contracts/git-changes.md, "REST"): a run's turns, a conversation's branch in
 * one repo by scope, the person's viewed and seen marks, and Undo this turn. G1's panel and card
 * and G2's Code tab read them; `github.changes.updated` on the person's event stream says when to
 * read again.
 */

const run = (runId: string) => `/v1/runs/${encodeURIComponent(runId)}`;
const mount = (mountId: string) => `/v1/plugins/repos/${encodeURIComponent(mountId)}`;

/** The conversation's route for one repo's changes. */
export function changesPath(conversation: Conversation, mountId: string, query: ChangesQuery): string {
  const params = new URLSearchParams();
  if (conversation.kind === "task") params.set("workspaceId", conversation.workspaceId);
  params.set("scope", query.scope);
  if (query.scope === "turn") {
    params.set("runId", query.runId);
    params.set("turn", String(query.turn));
  }
  if (query.scope === "commits" && query.sha) params.set("sha", query.sha);
  if ("path" in query && query.path) params.set("path", query.path);
  const base =
    conversation.kind === "chat"
      ? `/v1/chats/${encodeURIComponent(conversation.chatId)}/branches/${encodeURIComponent(mountId)}/changes`
      : `/v1/tasks/${encodeURIComponent(conversation.taskId)}/branches/${encodeURIComponent(mountId)}/changes`;
  return `${base}?${params.toString()}`;
}

export function createChangesApi(request: Requester) {
  return {
    runChanges: (runId: string) => request<RunChanges>("GET", `${run(runId)}/changes`),
    changeSet: (conversation: Conversation, mountId: string, query: Exclude<ChangesQuery, { scope: "turns" } | { scope: "commits"; sha?: undefined }>) =>
      request<ChangeSet>("GET", changesPath(conversation, mountId, query)),
    turns: (conversation: Conversation, mountId: string) => request<{ turns: TurnInfo[] }>("GET", changesPath(conversation, mountId, { scope: "turns" })),
    commits: (conversation: Conversation, mountId: string) => request<BranchCommits>("GET", changesPath(conversation, mountId, { scope: "commits" })),
    setViewed: (mountId: string, input: { branch: string; path: string; viewed: boolean; blobSha: string | null }) =>
      request<{ path: string; viewed: FileViewed }>("PUT", `${mount(mountId)}/views`, input),
    seen: (mountId: string, input: { branch: string; sha: string }) => request<void>("PUT", `${mount(mountId)}/seen`, input),
    undo: (runId: string, turn: number, mountId: string) => request<{ undo: TurnUndo }>("POST", `${run(runId)}/turns/${turn}/undo`, { mountId }),
    undoState: (runId: string, turn: number, mountId: string) =>
      request<{ undo: TurnUndo | null }>("GET", `${run(runId)}/turns/${turn}/undo?mountId=${encodeURIComponent(mountId)}`),
    fixUndo: (runId: string, turn: number, mountId: string) =>
      request<{ runId: string; delivered: "new_run" | "message" }>("POST", `${run(runId)}/turns/${turn}/undo/fix`, { mountId }),
  };
}

export const changesApi = createChangesApi((method, path, body) => api.request(method, path, body));

const conversationKey = (conversation: Conversation) => (conversation.kind === "chat" ? ["chat", conversation.chatId] : ["task", conversation.taskId]);

export const changesKeys = {
  all: ["git-changes"] as const,
  run: (runId: string) => ["git-changes", "run", runId] as const,
  /** Everything of one repo's branch in a conversation: every scope reads again together. */
  branch: (conversation: Conversation, mountId: string) => ["git-changes", ...conversationKey(conversation), mountId] as const,
  scope: (conversation: Conversation, mountId: string, query: ChangesQuery) =>
    [...changesKeys.branch(conversation, mountId), query.scope, "runId" in query ? query.runId : null, "turn" in query ? query.turn : null, "sha" in query ? (query.sha ?? null) : null, "path" in query ? (query.path ?? null) : null] as const,
};

/** Polled while nothing live says what changed: the stream is down, or the run still works. */
const POLL_MS = 15_000;

export const runChangesQuery = (runId: string, options: { poll?: boolean } = {}) =>
  queryOptions({
    queryKey: changesKeys.run(runId),
    queryFn: () => changesApi.runChanges(runId),
    retry: false,
    staleTime: 10_000,
    refetchInterval: (query) => {
      if (options.poll) return POLL_MS;
      // An undo on its way settles by itself: read it until it does.
      const turns = query.state.data?.turns ?? [];
      return turns.some((turn) => turn.repos.some((repo) => repo.undo?.state === "pending" && repo.undo.mode === "revert")) ? 3_000 : false;
    },
  });

export const changeSetQuery = (
  conversation: Conversation,
  mountId: string,
  query: Exclude<ChangesQuery, { scope: "turns" } | { scope: "commits"; sha?: undefined }>,
  options: { poll?: boolean } = {},
) =>
  queryOptions({
    queryKey: changesKeys.scope(conversation, mountId, query),
    queryFn: () => changesApi.changeSet(conversation, mountId, query),
    retry: false,
    staleTime: 10_000,
    refetchInterval: (state) => {
      if (state.state.data?.turn?.undo?.state === "pending" && state.state.data.turn.undo.mode === "revert") return 3_000;
      return options.poll ? POLL_MS : false;
    },
  });

export const turnsQuery = (conversation: Conversation, mountId: string, options: { poll?: boolean } = {}) =>
  queryOptions({
    queryKey: changesKeys.scope(conversation, mountId, { scope: "turns" }),
    queryFn: () => changesApi.turns(conversation, mountId),
    retry: false,
    staleTime: 10_000,
    refetchInterval: options.poll ? POLL_MS : false,
  });

export const commitsQuery = (conversation: Conversation, mountId: string, options: { poll?: boolean } = {}) =>
  queryOptions({
    queryKey: changesKeys.scope(conversation, mountId, { scope: "commits" }),
    queryFn: () => changesApi.commits(conversation, mountId),
    retry: false,
    staleTime: 10_000,
    refetchInterval: options.poll ? POLL_MS : false,
  });

/** `github.changes.updated`: the run's turns and the conversation's branch in that repo read again. */
export function applyChangesUpdated(queryClient: QueryClient, event: GithubChangesUpdated): void {
  if (event.runId) void queryClient.invalidateQueries({ queryKey: changesKeys.run(event.runId) });
  if (event.chatId) void queryClient.invalidateQueries({ queryKey: changesKeys.branch({ kind: "chat", chatId: event.chatId }, event.mountId) });
  if (event.taskId) void queryClient.invalidateQueries({ queryKey: changesKeys.branch({ kind: "task", taskId: event.taskId, workspaceId: event.workspaceId }, event.mountId) });
  // A push or an undo moves the branch strip's and the Code card's rows too.
  if (event.what !== "turn" && event.chatId) void queryClient.invalidateQueries({ queryKey: ["chats", event.chatId, "branches"] });
  if (event.what !== "turn" && event.taskId) void queryClient.invalidateQueries({ queryKey: ["workspaces", event.workspaceId, "tasks", "branches", event.taskId] });
}

/** Undo this turn in one repo: every reader of the run and the branch reads again either way. */
export function useUndoTurn(runId: string, turn: number, mountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => changesApi.undo(runId, turn, mountId),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: changesKeys.all }),
  });
}

/** "Ask Otterflo to fix" an undo in conflict. */
export function useFixUndo(runId: string, turn: number, mountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => changesApi.fixUndo(runId, turn, mountId),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: changesKeys.all }),
  });
}

/** Viewed on one file: the mark flips at once, and a refusal puts it back. */
export function useSetViewed(conversation: Conversation, mountId: string) {
  const queryClient = useQueryClient();
  const key = changesKeys.branch(conversation, mountId);
  const mark = (path: string, viewed: FileViewed | undefined) =>
    queryClient.setQueriesData<ChangeSet>({ queryKey: key }, (set) => {
      if (!set || !("viewer" in set) || !set.viewer) return set;
      const next = { ...set.viewer.viewed };
      if (viewed) next[path] = viewed;
      else delete next[path];
      return { ...set, viewer: { ...set.viewer, viewed: next } };
    });
  return useMutation({
    mutationFn: (input: { branch: string; path: string; viewed: boolean; blobSha: string | null }) => changesApi.setViewed(mountId, input),
    onMutate: ({ path, viewed }) => {
      mark(path, { viewed, stale: false });
    },
    onSuccess: (answer) => mark(answer.path, answer.viewed),
    onError: (_error, { path, viewed }) => mark(path, { viewed: !viewed, stale: false }),
  });
}

/** Why the API refused an undo, in words, from its error code. */
export function undoRefusal(error: unknown): string {
  if (isApiError(error, "run_active")) return "Wait for the run to finish, or stop it, then undo.";
  if (isApiError(error, "already_undone")) return "This turn was undone already.";
  if (isApiError(error, "nothing_to_undo")) return "This turn changed nothing to undo.";
  if (isApiError(error, "undo_unavailable")) {
    const details = (error.body as { error?: { details?: { reason?: string } } } | undefined)?.error?.details;
    if (details?.reason === "no_runner") return "Otterflo couldn't undo this now. Try again in a minute.";
    if (details?.reason === "not_kept") return "These changes weren't kept whole, so they can't be undone here. Ask the agent to undo them.";
  }
  if (isApiError(error, "forbidden")) return "Only the run's person can undo their run's changes.";
  return error instanceof Error ? error.message : "Couldn't undo this turn.";
}
