import { keepPreviousData, useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { isSearchable, searchApi, searchKeys, type SearchKind, type SearchPage } from "./api";
import { buildGroups, groupKinds, mergePages, PER_GROUP, type ResultGroup } from "./search-state";

/** One kind on its own: every page loaded so far, as one group. */
function listGroup(kind: SearchKind, pages: readonly SearchPage[]): ResultGroup[] {
  const results = mergePages(pages);
  return results.length ? [{ kind, results, more: false }] : [];
}

/** Results a kind shows on its own, per page ("Load more" asks for the next). */
const PAGE = 20;

export interface SearchView {
  /** The query can't be searched: empty, or without a letter or digit. */
  idle: boolean;
  loading: boolean;
  error: unknown;
  /** Everything: a group per kind. One kind: a single group with every page loaded. */
  groups: ResultGroup[];
  /** One kind: there are more pages. */
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
}

/**
 * The results for the page's address. Everything asks each kind for one more than its group
 * shows, at once, so each group holds that kind's best matches; one kind pages through them.
 */
export function useSearchResults(workspaceId: string, q: string, kind: SearchKind | null, team: string | null): SearchView {
  const query = q.trim();
  const enabled = isSearchable(query);
  const kinds = groupKinds(team);

  const grouped = useQueries({
    queries: kinds.map((each) => ({
      queryKey: searchKeys.group(workspaceId, query, each, team),
      queryFn: () => searchApi.search(workspaceId, { q: query, kind: each, team: team ?? undefined, limit: PER_GROUP + 1 }),
      enabled: enabled && kind === null,
      placeholderData: keepPreviousData,
      staleTime: 15_000,
      retry: false,
    })),
  });

  const single = useInfiniteQuery({
    queryKey: searchKeys.list(workspaceId, query, kind ?? "file", team),
    queryFn: ({ pageParam }) =>
      searchApi.search(workspaceId, { q: query, kind: kind ?? "file", team: team ?? undefined, limit: PAGE, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && kind !== null,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });

  // Cheap enough to work out on each render: a few dozen results at most.
  const groups: ResultGroup[] = !enabled
    ? []
    : kind !== null
      ? listGroup(kind, single.data?.pages ?? [])
      : buildGroups(kinds.map((each, index) => {
          const page = grouped[index]?.data;
          return page ? { kind: each, ...page } : null;
        }));

  if (kind !== null) {
    return {
      idle: !enabled,
      loading: enabled && single.isPending,
      error: single.error,
      groups,
      hasMore: enabled && single.hasNextPage,
      loadingMore: single.isFetchingNextPage,
      loadMore: () => void single.fetchNextPage(),
    };
  }
  return {
    idle: !enabled,
    loading: enabled && grouped.some((result) => result.isPending),
    error: grouped.find((result) => result.error)?.error ?? null,
    groups,
    hasMore: false,
    loadingMore: false,
    loadMore: () => undefined,
  };
}
