/**
 * Custom plugins through the product API (governance contract, "3. Custom MCP servers, remote"):
 * check a server, add one, its page, sign in, refresh, review its tools, change and remove it.
 * The shapes are in ./types.ts.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import type { Rule } from "../types";
import type { Requester } from "../api";
import type { McpCheckInput, McpCheckResult, McpConnectAnswer, McpServer, McpServerInput, McpServerListItem, McpServerPage, McpServerPatch } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const server = (serverId: string) => `/v1/mcp-servers/${encodeURIComponent(serverId)}`;

/** The workspace's policy mode, as far as adding a server needs it: `approved` makes a member's Add a request. */
export type PolicyMode = "any" | "approved";

/** A list answer, bare or wrapped (`{ servers }`): both read the same. */
function servers(answer: McpServerListItem[] | { servers: McpServerListItem[] } | null | undefined): McpServerListItem[] {
  if (Array.isArray(answer)) return answer;
  return answer?.servers ?? [];
}

export function createMcpServersApi(request: Requester) {
  return {
    /** Every custom server the caller can see (the Plugins page, the side panel's count and strips). */
    list: async (workspaceId: string) => servers(await request<McpServerListItem[] | { servers: McpServerListItem[] }>("GET", `${ws(workspaceId)}/mcp-servers`)),
    /** Check server (P21): reachable, its name, how it signs in, and its tools when it lists them without a sign-in. */
    check: (workspaceId: string, input: McpCheckInput) =>
      request<McpCheckResult>("POST", `${ws(workspaceId)}/mcp-servers/check`, { url: input.url.trim(), ...(input.auth ? { auth: input.auth } : {}), ...(input.key ? { key: input.key } : {}) }),
    /** Adds it: active, or waiting for an owner or admin when the workspace allows only approved plugins. */
    add: (workspaceId: string, input: McpServerInput) => request<McpServer>("POST", `${ws(workspaceId)}/mcp-servers`, input),
    page: (serverId: string) => request<McpServerPage>("GET", server(serverId)),
    update: (serverId: string, patch: McpServerPatch) => request<McpServerPage | McpServer>("PATCH", server(serverId), patch),
    remove: (serverId: string) => request<void>("DELETE", server(serverId)),
    /** Sign in: the server's sign-in address (opens in the tab the click opened), or a key. */
    connect: (serverId: string, key?: string) => request<McpConnectAnswer>("POST", `${server(serverId)}/connect`, key ? { key } : {}),
    /** Lists its tools again now. */
    refresh: (serverId: string) => request<McpServerPage | void>("POST", `${server(serverId)}/refresh`),
    /** Review (owners and admins): the rules of the tools that waited; they go active. */
    review: (serverId: string, tools: Record<string, Rule>) => request<McpServerPage | void>("POST", `${server(serverId)}/tools/review`, { tools }),
    /** A member's server that waits for approval (owners and admins): approve or decline it. */
    decide: (serverId: string, decision: "approve" | "decline") => request<McpServerPage | void>("POST", `${server(serverId)}/approval`, { decision }),
    /** The policy's mode (`GET …/plugin-policy`); `any` when the server has no policy or won't say. */
    policyMode: async (workspaceId: string): Promise<PolicyMode> => {
      try {
        const answer = await request<{ mode?: string }>("GET", `${ws(workspaceId)}/plugin-policy`);
        return answer?.mode === "approved" ? "approved" : "any";
      } catch {
        return "any";
      }
    },
  };
}

export const mcpServersApi = createMcpServersApi((method, path, body) => api.request(method, path, body));

export const mcpKeys = {
  /** Under the workspace's plugins, so the side panel's Refresh reads it again too. */
  list: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "custom"] as const,
  policyMode: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "custom", "policy-mode"] as const,
  server: (serverId: string) => ["mcp-servers", serverId] as const,
};

export const mcpServersQuery = (workspaceId: string) =>
  queryOptions({ queryKey: mcpKeys.list(workspaceId), queryFn: () => mcpServersApi.list(workspaceId), staleTime: 30_000 });

export const mcpServerQuery = (serverId: string) =>
  queryOptions({
    queryKey: mcpKeys.server(serverId),
    queryFn: () => mcpServersApi.page(serverId),
    retry: (count, error) => !isApiError(error, "not_found") && !isApiError(error, "forbidden") && count < 2,
  });

export const policyModeQuery = (workspaceId: string) =>
  queryOptions({ queryKey: mcpKeys.policyMode(workspaceId), queryFn: () => mcpServersApi.policyMode(workspaceId), staleTime: 60_000 });

/** An answer that is a whole page (the API may answer a change with it): put it in place at once. */
function isPage(value: unknown): value is McpServerPage {
  return Boolean(value) && typeof value === "object" && "server" in (value as object) && Array.isArray((value as McpServerPage).tools);
}

function useAfterChange(workspaceId: string) {
  const queryClient = useQueryClient();
  return (serverId: string, answer?: unknown) => {
    if (isPage(answer)) queryClient.setQueryData(mcpKeys.server(serverId), answer);
    void queryClient.invalidateQueries({ queryKey: mcpKeys.server(serverId) });
    void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true });
  };
}

export function useCheckServer(workspaceId: string) {
  return useMutation({ mutationFn: (input: McpCheckInput) => mcpServersApi.check(workspaceId, input) });
}

export function useAddServer(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: McpServerInput) => mcpServersApi.add(workspaceId, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true }),
  });
}

export function useUpdateServer(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = useAfterChange(workspaceId);
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ serverId, patch }: { serverId: string; patch: McpServerPatch }) => mcpServersApi.update(serverId, patch),
    onSuccess: (answer, { serverId }) => after(serverId, answer),
  });
}

export function useRemoveServer(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (serverId: string) => mcpServersApi.remove(serverId),
    onSuccess: (_answer, serverId) => {
      queryClient.removeQueries({ queryKey: mcpKeys.server(serverId) });
      void queryClient.invalidateQueries({ queryKey: mcpKeys.list(workspaceId), exact: true });
    },
  });
}

export function useRefreshTools(workspaceId: string) {
  const after = useAfterChange(workspaceId);
  return useMutation({ mutationFn: (serverId: string) => mcpServersApi.refresh(serverId), onSuccess: (answer, serverId) => after(serverId, answer) });
}

export function useDecideServer(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = useAfterChange(workspaceId);
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ serverId, decision }: { serverId: string; decision: "approve" | "decline" }) => mcpServersApi.decide(serverId, decision),
    onSuccess: (answer, { serverId }) => {
      after(serverId, answer);
      void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "plugin-policy"] });
    },
  });
}

export function useReviewTools(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = useAfterChange(workspaceId);
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ serverId, tools }: { serverId: string; tools: Record<string, Rule> }) => mcpServersApi.review(serverId, tools),
    onSuccess: (answer, { serverId }) => after(serverId, answer),
  });
}
