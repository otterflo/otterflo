import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { joinPages, type HistoryAnswer } from "@/features/changes/history-answer";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { HistoryFilter } from "./address";
import { meets, withNewest, withOlder } from "./known";

/*
 * History's answer (contracts/product-api.md, "History"): what changed in the folders a person can open,
 * page by page, the newest first. All pages that were read are one answer in the query cache, by filter.
 */

/** So many changes at a time. */
const PAGE = 60;
/** The most pages that are read again to find what was known. When so much happened, the list starts anew. */
const CATCH_UP = 5;

/** Everything History has read of a workspace: invalidate it when something was changed that no file and no run tells of. */
export const historyKey = (workspaceId: string) => ["workspaces", workspaceId, "history"] as const;
const answerKey = (workspaceId: string, { who, team }: HistoryFilter) => [...historyKey(workspaceId), who, team ?? "all"] as const;

function readPage(workspaceId: string, { who, team }: HistoryFilter, before?: string, limit = PAGE): Promise<HistoryAnswer> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (who !== "everyone") query.set("who", who);
  if (team) query.set("teamId", team);
  if (before) query.set("before", before);
  return api.request<HistoryAnswer>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/history?${query}`);
}

/** The newest changes, as many pages of them as it takes to come to those that are known. */
async function readNewest(known: () => HistoryAnswer | undefined, read: (before?: string) => Promise<HistoryAnswer>): Promise<HistoryAnswer> {
  let newest = await read();
  for (let pages = 1; pages < CATCH_UP && newest.nextCursor !== null; pages++) {
    const before = known();
    if (!before || before.changes.length + before.repoChanges.length + before.routineChanges.length === 0 || meets(newest, before)) break;
    const older = await read(newest.nextCursor);
    newest = joinPages([newest, older]);
  }
  return newest;
}

/** What is known of History. Reading it again reads only what is new, and keeps the pages from before. */
export function historyQuery(queryClient: QueryClient, workspaceId: string, filter: HistoryFilter) {
  const queryKey = answerKey(workspaceId, filter);
  // Asked for at the end too: an older page can have come while this was read.
  const known = () => queryClient.getQueryData<HistoryAnswer>(queryKey);
  return queryOptions({
    queryKey,
    queryFn: async (): Promise<HistoryAnswer> => {
      const newest = await readNewest(known, (before) => readPage(workspaceId, filter, before));
      const before = known();
      return before ? withNewest(before, newest) : newest;
    },
    staleTime: 10_000,
  });
}

/** What another filter has already read, to show until this one is there. */
export const knownOf = (queryClient: QueryClient, workspaceId: string, filter: HistoryFilter) => queryClient.getQueryData<HistoryAnswer>(answerKey(workspaceId, filter));

/** Reads the page before what is known. */
export async function readOlder(queryClient: QueryClient, workspaceId: string, filter: HistoryFilter): Promise<void> {
  const queryKey = answerKey(workspaceId, filter);
  const cursor = queryClient.getQueryData<HistoryAnswer>(queryKey)?.nextCursor;
  if (!cursor) return;
  let page: HistoryAnswer;
  try {
    page = await readPage(workspaceId, filter, cursor);
  } catch (error) {
    if (!isApiError(error, "invalid")) throw error;
    // The server doesn't know the place anymore, so the list starts anew.
    queryClient.setQueryData<HistoryAnswer>(queryKey, await readPage(workspaceId, filter));
    return;
  }
  queryClient.setQueryData<HistoryAnswer>(
    queryKey,
    // Not when the list started anew meanwhile: this page would leave a hole.
    (now) => (now?.nextCursor === cursor ? withOlder(now, page) : now),
    // It is no newer for having more at its end.
    { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
  );
}

/** Whether the person has changes in their own Private folder, for the side panel to offer it. */
export const hasPrivateQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: [...historyKey(workspaceId), "has-private"] as const,
    queryFn: async () => {
      const { changes, nextCursor } = await readPage(workspaceId, { who: "everyone", team: "private" }, undefined, 1);
      return changes.length > 0 || nextCursor !== null;
    },
    staleTime: 5 * 60_000,
  });
