import { queryOptions, type UseQueryResult } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import { isApiError } from "@/lib/http/errors";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { parseApprovals, type ApprovalStatus } from "@/features/chats/run-types";
import { taskKeys } from "@/features/tasks/queries";
import { accessInboxApi } from "./access";
import { inboxApi, type ReviewStatus } from "./api";
import type { InboxRows, InboxRowsOptions } from "./rows";

/*
 * What the Inbox's own kinds ask the server for: the person's cards, the results they were named to
 * check, and who asks to join their chats. Each list is the server's for this person as it is. The
 * rows made from them are in ./approval-rows.ts, ./result-rows.ts and ./access-rows.ts.
 */

/** The answered cards the Inbox lists. One that was canceled was never answered. */
const HANDLED_APPROVALS: readonly ApprovalStatus[] = ["allowed", "denied", "expired"];

/** Enough for the side panel's few done rows, whatever kind they turn out to be. */
const LATEST = 8;

/** How many handled ones to ask for. Undefined: as many as the server gives. */
export const handledLimit = (handled: InboxRowsOptions["handled"]): number | undefined => (handled === "latest" ? LATEST : undefined);

/** How often a list is asked for again, open page or not. */
export const refreshEvery = (options: Pick<InboxRowsOptions, "live">, live: number, quiet: number | false): number | false => (options.live ? live : quiet);

/**
 * The queries about results sit under the tasks' own key (`taskKeys.all`), so whatever refreshes
 * tasks (a move out of review, a new title) refreshes them too.
 */
export function inboxKeys(workspaceId: string) {
  const reviews = [...taskKeys.all(workspaceId), "inbox", "reviews"] as const;
  const access = ["workspaces", workspaceId, "inbox", "access-requests"] as const;
  return {
    reviews,
    reviewList: (status: ReviewStatus, limit?: number) => [...reviews, status, limit ?? "all"] as const,
    /** Requests for access to chats (./access.ts). */
    access,
    accessList: (status: "open" | "handled", limit?: number) => [...access, status, limit ?? "all"] as const,
  };
}

/**
 * The person's cards: the ones that wait, or the ones that were answered or ran out, newest first. The
 * pending list shares its cache with the count other screens read (`pendingApprovalsQuery`), which
 * keeps the API's rows as they are, so the Inbox reads every row through `parseApprovals`
 * (`select`): a cut input is marked and a hidden card kept, whoever loaded it.
 */
export function inboxApprovalsQuery(workspaceId: string, status: "pending" | "handled", limit?: number) {
  return queryOptions({
    queryKey: status === "pending" ? queryKeys.pendingApprovals(workspaceId) : [...chatKeys.approvals(workspaceId, status), limit ?? "all"],
    queryFn: (): Promise<unknown> => chatsApi.listApprovals(workspaceId, status === "handled" ? HANDLED_APPROVALS : status, limit ? { limit } : {}),
    select: parseApprovals,
  });
}

/** The routine results the person was named to check: still open, or checked. */
export function inboxResultsQuery(workspaceId: string, status: "open" | "handled", limit?: number) {
  return queryOptions({
    queryKey: inboxKeys(workspaceId).reviewList(status, limit),
    queryFn: async () => {
      const query = { status, ...(limit ? { limit } : {}) };
      try {
        return await inboxApi.listReviews(workspaceId, { ...query, only: "routines" });
      } catch (error) {
        // A server from before it could tell them apart refuses the word: this picks them out.
        if (!isApiError(error) || error.status !== 400) throw error;
        return (await inboxApi.listReviews(workspaceId, query)).filter((review) => review.routine);
      }
    },
    retry: false,
  });
}

/** The person's requests for access to chats: open, or handled. */
export function inboxAccessQuery(workspaceId: string, status: "open" | "handled", limit?: number) {
  return queryOptions({
    queryKey: inboxKeys(workspaceId).accessList(status, limit),
    queryFn: () => accessInboxApi.list(workspaceId, { status, ...(limit ? { limit } : {}) }),
    retry: false,
  });
}

type Loading = Pick<UseQueryResult, "data" | "isPending" | "isEnabled" | "isError" | "error" | "refetch">;

/** Nothing more is on its way: every list came, or won't. */
export const areLoaded = (...lists: readonly Loading[]): boolean => lists.every((list) => !list.isEnabled || !list.isPending);

/** The list isn't this person's to read (any more), or an older server doesn't have it: there is nothing to say about it. */
const isNotTheirs = (error: unknown): boolean => isApiError(error) && (error.status === 403 || error.status === 404);

/** What a kind says when one of its lists didn't come. One that came before still stands, and is asked for again by itself. */
export function failedToLoad(what: string, ...lists: readonly Loading[]): InboxRows<never>["failed"] {
  const failed = lists.filter((list) => list.isError && list.data === undefined && !isNotTheirs(list.error));
  return failed.length ? { what, retry: () => failed.forEach((list) => void list.refetch()) } : null;
}
