import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { WorkspaceSummary } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";

/*
 * Workspace addresses and asking to join (contracts/product-api.md, "Workspace addresses" and
 * "Asking to join").
 */

export type JoinRequestStatus = "pending" | "approved" | "denied" | "expired";

/** A request to join, as the person asking sees it. */
export interface JoinRequest {
  id: string;
  status: JoinRequestStatus;
  createdAt: string;
  expiresAt: string;
  answeredAt: string | null;
}

/** `GET /v1/workspace-addresses/:slug`. A non-member gets no `workspace`: only the address. */
export interface WorkspaceAddress {
  slug: string;
  currentSlug: string;
  member: boolean;
  workspace: WorkspaceSummary | null;
  joinRequest: JoinRequest | null;
}

export type SlugProblem = "invalid" | "reserved" | "taken";

/** `GET /v1/workspace-addresses/check`. */
export interface SlugCheck {
  slug: string;
  available: boolean;
  reason: SlugProblem | null;
}

/** A request in an owner's or admin's Inbox. */
export interface InboxJoinRequest {
  kind: "join_request";
  request: {
    id: string;
    status: JoinRequestStatus;
    person: { userId: string; name: string; email: string; image: string | null; emailVerified: boolean };
    createdAt: string;
    expiresAt: string;
    answeredAt: string | null;
    answeredBy: { userId: string; name: string } | null;
  };
  handledAt: string | null;
}

const addresses = "/v1/workspace-addresses";
const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export const workspacesApi = {
  /** The address, or null when no workspace has or had it (W89c b). */
  resolve: async (slug: string): Promise<WorkspaceAddress | null> => {
    try {
      return await api.request<WorkspaceAddress>("GET", `${addresses}/${encodeURIComponent(slug)}`);
    } catch (error) {
      if (isApiError(error, "not_found")) return null;
      throw error;
    }
  },
  check: (slug: string, workspaceId?: string) =>
    api.request<SlugCheck>(
      "GET",
      `${addresses}/check?${new URLSearchParams({ slug, ...(workspaceId ? { workspaceId } : {}) })}`,
    ),
  askToJoin: (slug: string) => api.request<JoinRequest>("POST", `${addresses}/${encodeURIComponent(slug)}/join-requests`),
  listJoinRequests: (workspaceId: string, query: { status?: "open" | "handled" | "all"; since?: string } = {}) =>
    api.request<InboxJoinRequest[]>(
      "GET",
      `${ws(workspaceId)}/inbox/join-requests?${new URLSearchParams({
        status: query.status ?? "all",
        ...(query.since ? { since: query.since } : {}),
      })}`,
    ),
  answerJoinRequest: (workspaceId: string, requestId: string, answer: "approve" | "deny") =>
    api.request<InboxJoinRequest>("POST", `${ws(workspaceId)}/join-requests/${encodeURIComponent(requestId)}/${answer}`),
};

export const workspaceKeys = {
  address: (slug: string) => ["workspace-addresses", slug] as const,
  joinRequests: (workspaceId: string) => ["workspaces", workspaceId, "inbox", "join-requests"] as const,
};

/** An address, kept for a short while so moving between pages doesn't ask again. */
export const addressQuery = (slug: string) =>
  queryOptions({ queryKey: workspaceKeys.address(slug), queryFn: () => workspacesApi.resolve(slug), staleTime: 30_000, retry: false });
