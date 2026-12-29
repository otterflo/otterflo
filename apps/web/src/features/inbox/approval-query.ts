import { queryOptions } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { parseApproval, type Approval } from "@/features/chats/run-types";

/*
 * One card by its id, for every page that shows one. What a card asks never changes under its id, so
 * what is on the page is what an answer goes to. How it stands is asked for again while it waits, and
 * after a yes for as long as what it sends is on its way.
 */

export const approvalKey = (id: string) => ["approvals", id] as const;

export const readApproval = async (id: string): Promise<Approval | null> => parseApproval(await api.request<unknown>("GET", `/v1/approvals/${encodeURIComponent(id)}`));

/** Somebody said yes, and what it sends isn't out yet. */
export const isOnItsWay = (approval: Pick<Approval, "status" | "outcome">): boolean => approval.status === "allowed" && approval.outcome?.state === "sending";

/** Its answer is a step away right after a yes, and a while after that nobody waits for it on this page. */
function nextRead(approval: Approval | null | undefined): number | false {
  if (!approval) return false;
  if (approval.status === "pending") return 5_000;
  if (!isOnItsWay(approval)) return false;
  return Date.now() - Date.parse(approval.decidedAt ?? approval.createdAt) < 60_000 ? 1_000 : 15_000;
}

/** Null: it asks someone else, or there is no such card (the two read alike). */
export const approvalQuery = (id: string) =>
  queryOptions({
    queryKey: approvalKey(id),
    queryFn: async () => {
      try {
        return await readApproval(id);
      } catch (error) {
        if (isApiError(error, "not_found")) return null;
        throw error;
      }
    },
    refetchInterval: (query) => nextRead(query.state.data),
  });

/** Its time ran out, also before the server says so. */
export function useRanOut(approval: Pick<Approval, "status" | "expiresAt"> | null | undefined): boolean {
  const ends = approval?.status === "pending" && approval.expiresAt ? Date.parse(approval.expiresAt) : Number.NaN;
  const [, look] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    const left = ends - Date.now();
    // Longer than a timer can hold is longer than a page stays open.
    if (!(left > 0) || left > 2 ** 31 - 1) return;
    const timer = window.setTimeout(look, left + 1);
    return () => window.clearTimeout(timer);
  }, [ends]);
  return ends <= Date.now();
}
