import { createContext, useContext } from "react";
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { githubKeys, type Requester } from "../api";
import type {
  DiffAnchor,
  FileViewed,
  MergeBox,
  MergeMethod,
  PullCheckLog,
  PullChecks,
  PullComment,
  PullCommitChanges,
  PullCommits,
  PullFiles,
  PullFixAnswer,
  PullPage,
  PullPerson,
  PullRewrite,
  PullThreads,
  PullTimeline,
  PullUpdatedEvent,
  Reviewer,
  ReviewDraft,
  ReviewThread,
} from "./types";

/*
 * A pull request's routes (contracts/pull-request-review.md, "REST"), all under
 * `/v1/plugins/repos/:mountId/pull-requests/:number`. Writes a person makes may go through
 * Otterflo's app when GitHub allows it: `prefer: "app"` asks for that, after an answer whose
 * `details.appAllowed` said it could.
 */

/** Writes that may go through Otterflo's app take this. */
export type Prefer = { prefer?: "app" };

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

const base = (mountId: string, number: number) => `/v1/plugins/repos/${encodeURIComponent(mountId)}/pull-requests/${number}`;

export function createPullApi(request: Requester) {
  return {
    page: (mountId: string, number: number) => request<PullPage>("GET", base(mountId, number)),
    files: (mountId: string, number: number, path?: string) =>
      request<PullFiles>("GET", `${base(mountId, number)}/files${path ? `?path=${encodeURIComponent(path)}` : ""}`),
    threads: (mountId: string, number: number) => request<PullThreads>("GET", `${base(mountId, number)}/threads`),
    timeline: (mountId: string, number: number, cursor?: string | null) =>
      request<PullTimeline>("GET", `${base(mountId, number)}/timeline${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    checks: (mountId: string, number: number) => request<PullChecks>("GET", `${base(mountId, number)}/checks`),
    checkLog: (mountId: string, number: number, checkId: string) => request<PullCheckLog>("GET", `${base(mountId, number)}/checks/${encodeURIComponent(checkId)}/log`),
    commits: (mountId: string, number: number) => request<PullCommits>("GET", `${base(mountId, number)}/commits`),
    commit: (mountId: string, number: number, sha: string) => request<PullCommitChanges>("GET", `${base(mountId, number)}/commits/${encodeURIComponent(sha)}`),
    candidates: (mountId: string, number: number, q: string) =>
      request<{ people: PullPerson[] }>("GET", `${base(mountId, number)}/reviewers/candidates${q ? `?q=${encodeURIComponent(q)}` : ""}`),

    /** A comment in the conversation, or with `anchor` and `commitId` a new thread on a line. */
    comment: (mountId: string, number: number, input: { body: string; anchor?: DiffAnchor; commitId?: string } & Prefer) =>
      request<{ comment: PullComment; thread: ReviewThread | null }>("POST", `${base(mountId, number)}/comments`, input),
    reply: (mountId: string, number: number, threadId: string, input: { body: string } & Prefer) =>
      request<{ comment: PullComment }>("POST", `${base(mountId, number)}/threads/${encodeURIComponent(threadId)}/replies`, input),
    resolve: (mountId: string, number: number, threadId: string, input: { resolved: boolean } & Prefer) =>
      request<{ thread: ReviewThread }>("PUT", `${base(mountId, number)}/threads/${encodeURIComponent(threadId)}/resolved`, input),
    saveDraft: (mountId: string, number: number, draftId: string, input: { anchor: DiffAnchor; commitId: string; body: string }) =>
      request<ReviewDraft>("PUT", `${base(mountId, number)}/drafts/${encodeURIComponent(draftId)}`, input),
    deleteDraft: (mountId: string, number: number, draftId: string) => request<void>("DELETE", `${base(mountId, number)}/drafts/${encodeURIComponent(draftId)}`),
    review: (mountId: string, number: number, input: { event: ReviewEvent; body: string; commitId: string } & Prefer) =>
      request<{ review: { id: string; state: string; url: string | null } }>("POST", `${base(mountId, number)}/reviews`, input),
    viewed: (mountId: string, number: number, input: { path: string; viewed: boolean; blobSha: string | null }) =>
      request<{ path: string; viewed: FileViewed }>("PUT", `${base(mountId, number)}/viewed`, input),
    requestReviewers: (mountId: string, number: number, input: { logins: string[] } & Prefer) =>
      request<{ reviewers: Reviewer[] }>("POST", `${base(mountId, number)}/reviewers`, input),
    removeReviewer: (mountId: string, number: number, login: string) =>
      request<{ reviewers: Reviewer[] }>("DELETE", `${base(mountId, number)}/reviewers/${encodeURIComponent(login)}`),
    /** The title, the description, or closing and reopening. */
    update: (mountId: string, number: number, input: { title?: string; body?: string; state?: "open" | "closed" } & Prefer) =>
      request<PullPage>("PATCH", base(mountId, number), input),
    rewrite: (mountId: string, number: number, input: { instruction?: string }) => request<PullRewrite>("POST", `${base(mountId, number)}/rewrite`, input),
    merge: (mountId: string, number: number, input: { method: MergeMethod; sha: string; commitTitle?: string; commitMessage?: string } & Prefer) =>
      request<{ merged: true; sha: string }>("POST", `${base(mountId, number)}/merge`, input),
    autoMergeOn: (mountId: string, number: number, input: { method: MergeMethod; sha: string } & Prefer) =>
      request<{ autoMerge: MergeBox["autoMerge"] }>("PUT", `${base(mountId, number)}/auto-merge`, input),
    autoMergeOff: (mountId: string, number: number, input: Prefer = {}) =>
      request<{ autoMerge: MergeBox["autoMerge"] }>("DELETE", `${base(mountId, number)}/auto-merge`, input),
    updateBranch: (mountId: string, number: number, input: { sha: string; method?: "merge" | "rebase" } & Prefer) =>
      request<void>("POST", `${base(mountId, number)}/update-branch`, input),
    fix: (mountId: string, number: number, input: { kind: "conflicts" | "check"; check?: string }) => request<PullFixAnswer>("POST", `${base(mountId, number)}/fix`, input),
  };
}

export type PullApi = ReturnType<typeof createPullApi>;

export const pullApi = createPullApi((method, path, body) => api.request(method, path, body));

/** The routes the page calls: the API's, or a gallery's fixtures (./dev-gallery.tsx). */
export const PullApiContext = createContext<PullApi>(pullApi);

export function usePullApi(): PullApi {
  return useContext(PullApiContext);
}

// Keys ----------------------------------------------------------------------------------------------

/** Under the repo's pull requests, so what refreshes the repo's list refreshes its pages. */
export const pullKeys = {
  all: (workspaceId: string, mountId: string, number: number) => [...githubKeys.pulls(workspaceId, mountId), number] as const,
  page: (workspaceId: string, mountId: string, number: number) => [...pullKeys.all(workspaceId, mountId, number), "page"] as const,
  /** By the head the page shows, so a new push reads the files again. */
  files: (workspaceId: string, mountId: string, number: number, headSha?: string | null) =>
    headSha === undefined ? ([...pullKeys.all(workspaceId, mountId, number), "files"] as const) : ([...pullKeys.all(workspaceId, mountId, number), "files", headSha ?? ""] as const),
  threads: (workspaceId: string, mountId: string, number: number) => [...pullKeys.all(workspaceId, mountId, number), "threads"] as const,
  timeline: (workspaceId: string, mountId: string, number: number) => [...pullKeys.all(workspaceId, mountId, number), "timeline"] as const,
  checks: (workspaceId: string, mountId: string, number: number) => [...pullKeys.all(workspaceId, mountId, number), "checks"] as const,
  checkLog: (workspaceId: string, mountId: string, number: number, checkId: string) => [...pullKeys.all(workspaceId, mountId, number), "checks", "log", checkId] as const,
  commits: (workspaceId: string, mountId: string, number: number) => [...pullKeys.all(workspaceId, mountId, number), "commits"] as const,
  commit: (workspaceId: string, mountId: string, number: number, sha: string) => [...pullKeys.all(workspaceId, mountId, number), "commits", sha] as const,
  candidates: (workspaceId: string, mountId: string, number: number, q: string) => [...pullKeys.all(workspaceId, mountId, number), "candidates", q] as const,
};

/** While the event stream is down, the page reads again every 30 seconds while it is visible ("Events and caching"). */
export const PULL_POLL_MS = 30_000;

/** A pull request whose merge state GitHub hasn't worked out yet (`unknown`): read again after 3, 6 and 12 seconds. */
export const UNKNOWN_RETRIES_MS = [3_000, 6_000, 12_000] as const;

type Where = { workspaceId: string; mountId: string; number: number };

const noRetryOn4xx = (failureCount: number, error: unknown) => !(isApiError(error) && error.status >= 400 && error.status < 500) && failureCount < 2;

export const pullPageQuery = (pull: PullApi, { workspaceId, mountId, number }: Where) =>
  queryOptions({
    queryKey: pullKeys.page(workspaceId, mountId, number),
    queryFn: () => pull.page(mountId, number),
    retry: noRetryOn4xx,
    staleTime: 10_000,
    refetchInterval: PULL_POLL_MS,
  });

export const pullFilesQuery = (pull: PullApi, { workspaceId, mountId, number }: Where, headSha: string | null) =>
  queryOptions({
    queryKey: pullKeys.files(workspaceId, mountId, number, headSha),
    queryFn: () => pull.files(mountId, number),
    retry: noRetryOn4xx,
    staleTime: 30_000,
  });

export const pullThreadsQuery = (pull: PullApi, { workspaceId, mountId, number }: Where) =>
  queryOptions({
    queryKey: pullKeys.threads(workspaceId, mountId, number),
    queryFn: () => pull.threads(mountId, number),
    retry: noRetryOn4xx,
    staleTime: 10_000,
    refetchInterval: PULL_POLL_MS,
  });

export const pullTimelineQuery = (pull: PullApi, { workspaceId, mountId, number }: Where) =>
  infiniteQueryOptions({
    queryKey: pullKeys.timeline(workspaceId, mountId, number),
    queryFn: ({ pageParam }) => pull.timeline(mountId, number, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    retry: noRetryOn4xx,
    staleTime: 10_000,
    refetchInterval: PULL_POLL_MS,
  });

export const pullChecksQuery = (pull: PullApi, { workspaceId, mountId, number }: Where) =>
  queryOptions({
    queryKey: pullKeys.checks(workspaceId, mountId, number),
    queryFn: () => pull.checks(mountId, number),
    retry: noRetryOn4xx,
    staleTime: 10_000,
    refetchInterval: PULL_POLL_MS,
  });

export const pullCheckLogQuery = (pull: PullApi, { workspaceId, mountId, number }: Where, checkId: string) =>
  queryOptions({
    queryKey: pullKeys.checkLog(workspaceId, mountId, number, checkId),
    queryFn: () => pull.checkLog(mountId, number, checkId),
    retry: false,
    staleTime: 60_000,
  });

export const pullCommitsQuery = (pull: PullApi, { workspaceId, mountId, number }: Where) =>
  queryOptions({
    queryKey: pullKeys.commits(workspaceId, mountId, number),
    queryFn: () => pull.commits(mountId, number),
    retry: noRetryOn4xx,
    staleTime: 30_000,
  });

export const pullCommitQuery = (pull: PullApi, { workspaceId, mountId, number }: Where, sha: string) =>
  queryOptions({
    queryKey: pullKeys.commit(workspaceId, mountId, number, sha),
    queryFn: () => pull.commit(mountId, number, sha),
    retry: noRetryOn4xx,
    // A commit never changes.
    staleTime: Infinity,
  });

export const pullCandidatesQuery = (pull: PullApi, { workspaceId, mountId, number }: Where, q: string) =>
  queryOptions({
    queryKey: pullKeys.candidates(workspaceId, mountId, number, q),
    queryFn: () => pull.candidates(mountId, number, q),
    retry: false,
    staleTime: 30_000,
  });

// Live updates --------------------------------------------------------------------------------------

type Part = PullUpdatedEvent["parts"][number];

/** The queries each part of `github.pull.updated` names. The page holds the header, reviewers, the merge box and the counts. */
export function keysForParts(where: Where, parts: readonly Part[]): ReadonlyArray<readonly unknown[]> {
  const { workspaceId, mountId, number } = where;
  const keys = new Map<string, readonly unknown[]>();
  const add = (key: readonly unknown[]) => keys.set(JSON.stringify(key), key);
  for (const part of parts) {
    switch (part) {
      case "header":
      case "reviews":
      case "merge":
        add(pullKeys.page(workspaceId, mountId, number));
        break;
      case "files":
        add(pullKeys.files(workspaceId, mountId, number));
        add(pullKeys.commits(workspaceId, mountId, number));
        add(pullKeys.page(workspaceId, mountId, number));
        break;
      case "threads":
        add(pullKeys.threads(workspaceId, mountId, number));
        add(pullKeys.page(workspaceId, mountId, number));
        break;
      case "checks":
        add(pullKeys.checks(workspaceId, mountId, number));
        add(pullKeys.page(workspaceId, mountId, number));
        break;
      case "timeline":
        add(pullKeys.timeline(workspaceId, mountId, number));
        break;
    }
  }
  return [...keys.values()];
}

/**
 * `github.pull.updated` for the page's own pull request: the parts it names are read again, and
 * while the page is hidden only marked stale, so they read again when it shows (React Query reads
 * stale queries again when the window gets focus back). Another pull request's event is ignored.
 */
export function applyPullUpdated(queryClient: QueryClient, where: Where, event: PullUpdatedEvent, hidden: boolean): boolean {
  if (event.mountId !== where.mountId || event.number !== where.number) return false;
  if (event.workspaceId && event.workspaceId !== where.workspaceId) return false;
  for (const queryKey of keysForParts(where, event.parts ?? [])) {
    void queryClient.invalidateQueries({ queryKey, refetchType: hidden ? "none" : "active" });
  }
  return true;
}

// Errors --------------------------------------------------------------------------------------------

/** An answer's `error.details`, when it has some. */
export function errorDetails(error: unknown): Record<string, unknown> | null {
  if (!isApiError(error)) return null;
  const body = error.body as { error?: { details?: unknown } } | undefined;
  const details = body?.error?.details;
  return details && typeof details === "object" ? (details as Record<string, unknown>) : null;
}

/** A refusal that Otterflo's app could do instead (`details.appAllowed`): the page offers it. */
export function appAllowed(error: unknown): boolean {
  return errorDetails(error)?.appAllowed === true;
}

/** The words a failed write shows: the API's own message, or a plain fallback. */
export function errorText(error: unknown, fallback = "That didn't work. Try again."): string {
  if (isApiError(error) && error.message) return error.message;
  return fallback;
}
