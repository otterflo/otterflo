import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { CHECKS_LABEL, LOGIN, SORT_LABEL, STATE_LABEL, VIEW_LABEL } from "./format";
import type { PullList, PullListFilters, PullViewCounts } from "./types";

/*
 * A repository's pull request list (contracts/github.md, "The repo page"): one request a
 * page of 25, which also brings the Open and Closed counts, and the quick views' counts in a
 * request of their own (they search, which GitHub limits most), kept a minute. Who can't read the
 * repo folder gets `404`; GitHub off or out of reach, `503`, as the other reads. When GitHub refuses
 * the list, it comes back as the open pull requests with `fallback` saying why.
 */

/** The list with no filters: what a repository's page reads as it opens, for its count. */
export const DEFAULT_PULL_FILTERS: PullListFilters = { state: "open", view: "all", author: null, checks: null, q: "", sort: "updated", cursor: null };

/** The query string for `filters`: only what differs from the defaults. */
export function pullListSearch(filters: PullListFilters): string {
  const query = new URLSearchParams();
  if (filters.state !== "open") query.set("state", filters.state);
  if (filters.view !== "all") query.set("view", filters.view);
  if (filters.author) query.set("author", filters.author);
  if (filters.checks) query.set("checks", filters.checks);
  const words = filters.q.trim();
  if (words) query.set("q", words.slice(0, 256));
  if (filters.sort !== "updated") query.set("sort", filters.sort);
  if (filters.cursor) query.set("cursor", filters.cursor);
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** The filters an address names. A word that isn't one of the list's own is left out. */
export function readPullFilters(search: Partial<Record<keyof PullListFilters, unknown>>): PullListFilters {
  const oneOf = <Word extends string>(labels: Record<Word, string>, value: unknown): Word | null => (Object.keys(labels) as Word[]).find((word) => word === value) ?? null;
  const { author, q, cursor } = search;
  return {
    state: oneOf(STATE_LABEL, search.state) ?? "open",
    view: oneOf(VIEW_LABEL, search.view) ?? "all",
    author: typeof author === "string" && LOGIN.test(author) ? author : null,
    checks: oneOf(CHECKS_LABEL, search.checks),
    q: typeof q === "string" ? q.slice(0, 256) : "",
    sort: oneOf(SORT_LABEL, search.sort) ?? "updated",
    cursor: typeof cursor === "string" && cursor ? cursor : null,
  };
}

/** The query string for the quick views' counts: the state and the filters, never the view, sort or page. */
export function pullViewsSearch(filters: PullListFilters): string {
  return pullListSearch({ ...filters, view: "all", sort: "updated", cursor: null });
}

export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export function createPullListApi(request: Requester) {
  return {
    list: (mountId: string, filters: PullListFilters) =>
      request<PullList>("GET", `/v1/plugins/repos/${encodeURIComponent(mountId)}/pull-request-list${pullListSearch(filters)}`),
    views: (mountId: string, filters: PullListFilters) =>
      request<PullViewCounts>("GET", `/v1/plugins/repos/${encodeURIComponent(mountId)}/pull-request-list/views${pullViewsSearch(filters)}`),
  };
}

export const pullListApi = createPullListApi((method, path, body) => api.request(method, path, body));

export const pullListKeys = {
  /** Under the repo's keys (features/github/api.ts), so what refreshes a repo refreshes its list. */
  all: (workspaceId: string, mountId: string) => ["workspaces", workspaceId, "repos", mountId, "pull-list"] as const,
  list: (workspaceId: string, mountId: string, filters: PullListFilters) => [...pullListKeys.all(workspaceId, mountId), pullListSearch(filters)] as const,
  views: (workspaceId: string, mountId: string, filters: PullListFilters) => [...pullListKeys.all(workspaceId, mountId), "views", pullViewsSearch(filters)] as const,
};

/** One page of the list; the page before stays in view while the next one comes. */
export const pullListQuery = (workspaceId: string, mountId: string, filters: PullListFilters) =>
  queryOptions({
    queryKey: pullListKeys.list(workspaceId, mountId, filters),
    queryFn: () => pullListApi.list(mountId, filters),
    retry: false,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });

/** The quick views' counts for the state and filters: kept a minute, as the server keeps them; a refusal leaves the views without counts. */
export const pullViewsQuery = (workspaceId: string, mountId: string, filters: PullListFilters) =>
  queryOptions({
    queryKey: pullListKeys.views(workspaceId, mountId, filters),
    queryFn: () => pullListApi.views(mountId, filters),
    retry: false,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
