import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { PullList, PullListFilters } from "./types";

/*
 * The repo page's pull request list (G12, contracts/github.md, "The repo page"): one request a
 * page of 25, which also brings the Open and Closed counts and each quick view's. Who can't read
 * the repo folder gets `404`; GitHub off or out of reach, `503`, as the other reads.
 */

/** The list with no filters: what the repo page reads as it opens, for the tab's count. */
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

export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export function createPullListApi(request: Requester) {
  return {
    list: (mountId: string, filters: PullListFilters) =>
      request<PullList>("GET", `/v1/plugins/repos/${encodeURIComponent(mountId)}/pull-request-list${pullListSearch(filters)}`),
  };
}

export const pullListApi = createPullListApi((method, path, body) => api.request(method, path, body));

export const pullListKeys = {
  /** Under the repo's keys (features/github/api.ts), so what refreshes a repo refreshes its list. */
  all: (workspaceId: string, mountId: string) => ["workspaces", workspaceId, "repos", mountId, "pull-list"] as const,
  list: (workspaceId: string, mountId: string, filters: PullListFilters) => [...pullListKeys.all(workspaceId, mountId), pullListSearch(filters)] as const,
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
