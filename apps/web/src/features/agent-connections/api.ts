/*
 * Connected agents and the consent page through the product API and Better Auth's OAuth routes
 * (contracts/agents-anywhere.md, "Connected agents", "Authorizing").
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import { oauthNext } from "./consent-link";
import type { AgentConnection, ConnectionMode, ConsentInfo } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export type ConnectionScope = "mine" | "all";

export const agentConnectionKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "agent-connections"] as const,
  list: (workspaceId: string, scope: ConnectionScope) => [...agentConnectionKeys.all(workspaceId), scope] as const,
  consent: (oauthQuery: string) => ["agent-connections", "consent", oauthQuery] as const,
};

/** The workspace's connected agents: the caller's, or everyone's for owners and admins. */
export const agentConnectionsQuery = (workspaceId: string, scope: ConnectionScope) =>
  queryOptions({
    queryKey: agentConnectionKeys.list(workspaceId, scope),
    queryFn: () =>
      api.request<AgentConnection[]>("GET", `${ws(workspaceId)}/agent-connections${scope === "all" ? "?scope=all" : ""}`),
  });

/** What the consent page shows for its signed query. Nothing is written. */
export const consentInfoQuery = (oauthQuery: string) =>
  queryOptions({
    queryKey: agentConnectionKeys.consent(oauthQuery),
    queryFn: () => api.request<ConsentInfo>("GET", `/v1/agent-connections/consent?oauthQuery=${encodeURIComponent(oauthQuery)}`),
    retry: false,
    staleTime: Infinity,
  });

/**
 * Allow: the connection first, then Better Auth's continue and, when it asks for it, its consent.
 * Answers Better Auth's last reply, which names where the browser goes next.
 */
export async function allowConsent(input: { oauthQuery: string; workspaceId?: string; device?: string }, webOrigin: string): Promise<unknown> {
  await api.request<{ connectionId: string }>("POST", "/v1/agent-connections/consent", input);
  const continued = await api.request<unknown>("POST", "/api/auth/oauth2/continue", { postLogin: true, oauth_query: input.oauthQuery });
  if (oauthNext(continued, webOrigin)?.kind !== "consent") return continued;
  return api.request<unknown>("POST", "/api/auth/oauth2/consent", { accept: true, oauth_query: input.oauthQuery });
}

/** Cancel: Better Auth sends the agent back with `error=access_denied`. */
export const denyConsent = (oauthQuery: string) =>
  api.request<unknown>("POST", "/api/auth/oauth2/consent", { accept: false, oauth_query: oauthQuery });

/** Renames a connection's device or changes its mode (its person only). */
export function useUpdateAgentConnection(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; device?: string; mode?: ConnectionMode }) =>
      api.request<AgentConnection>("PATCH", `${ws(workspaceId)}/agent-connections/${encodeURIComponent(id)}`, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: agentConnectionKeys.all(workspaceId) }),
  });
}

/** Revokes a connection: the agent stops working in the workspace until it signs in again. */
export function useRevokeAgentConnection(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (id: string) => api.request<void>("DELETE", `${ws(workspaceId)}/agent-connections/${encodeURIComponent(id)}`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: agentConnectionKeys.all(workspaceId) }),
  });
}
