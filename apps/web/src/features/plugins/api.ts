/**
 * Plugins through the product API (contracts/plugins.md): the grouped list, what can be connected,
 * app accounts (connect, rules, who can use them, actions, disconnect) and IMAP mailboxes. The
 * server's Otterflo Cloud link is `/v1/server/cloud` (contracts/cloud-services.md). Databases and GitHub keep their own modules (features/sources, features/github).
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import type {
  Account,
  AccountPatch,
  ApiKeyInput,
  ClientCredentialsInput,
  ConnectFlow,
  ConnectInput,
  ImapForm,
  MailCheckResult,
  MailLookup,
  Plugin,
  PluginAction,
  PluginCatalog,
} from "./types";

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const account = (accountId: string) => `/v1/plugins/accounts/${encodeURIComponent(accountId)}`;
const flow = (flowId: string) => `/v1/plugins/connect-flows/${encodeURIComponent(flowId)}`;

export function createPluginsApi(request: Requester) {
  return {
    /** Every plugin the caller can see, by group, then by name (W120). */
    list: async (workspaceId: string) => (await request<{ plugins: Plugin[] }>("GET", `${ws(workspaceId)}/plugins`)).plugins,
    catalog: (workspaceId: string) => request<PluginCatalog>("GET", `${ws(workspaceId)}/plugins/catalog`),
    /** Starts a sign-in at the provider (W121a): the flow's `url` opens in a new tab. */
    connect: (workspaceId: string, input: ConnectInput) => request<ConnectFlow>("POST", `${ws(workspaceId)}/plugins/accounts/connect`, input),
    /** A pasted key (Stripe's restricted keys): 201 Account, or 400 with the connect service's reason. */
    apiKey: (workspaceId: string, input: ApiKeyInput) => request<Account>("POST", `${ws(workspaceId)}/plugins/accounts/key`, input),
    /** A merchant's own app (Shopify), by its client credentials: 201 Account, or 400 with the field to fix. */
    clientCredentials: (workspaceId: string, input: ClientCredentialsInput) => request<Account>("POST", `${ws(workspaceId)}/plugins/accounts/client-credentials`, input),
    /** W123's lookup: a mailbox's servers, by its address. */
    mailSettings: (workspaceId: string, email: string) => request<MailLookup>("GET", `${ws(workspaceId)}/plugins/accounts/imap/settings?email=${encodeURIComponent(email)}`),
    /** W123: `dryRun` tests and keeps nothing (200 checks); without it, connects (201 Account). */
    imap: <T extends MailCheckResult | Account>(workspaceId: string, form: ImapForm) =>
      request<T>("POST", `${ws(workspaceId)}/plugins/accounts/imap`, form),
    flow: (flowId: string) => request<ConnectFlow>("GET", flow(flowId)),
    cancelFlow: (flowId: string) => request<void>("DELETE", flow(flowId)),
    account: (accountId: string) => request<Account>("GET", account(accountId)),
    update: (accountId: string, patch: AccountPatch) => request<Account>("PATCH", account(accountId), patch),
    reconnect: (accountId: string) => request<ConnectFlow>("POST", `${account(accountId)}/reconnect`),
    test: (accountId: string) => request<MailCheckResult>("POST", `${account(accountId)}/test`),
    actions: (accountId: string, options: { limit?: number; before?: string } = {}) => {
      const query = new URLSearchParams();
      if (options.limit) query.set("limit", String(options.limit));
      if (options.before) query.set("before", options.before);
      const text = query.toString();
      return request<PluginAction[]>("GET", `${account(accountId)}/actions${text ? `?${text}` : ""}`);
    },
    disconnect: (accountId: string) => request<{ pausedRoutines: Array<{ id: string; name: string }> }>("DELETE", account(accountId)),
  };
}

export const pluginsApi = createPluginsApi((method, path, body) => api.request(method, path, body));

export const pluginKeys = {
  list: (workspaceId: string) => ["workspaces", workspaceId, "plugins"] as const,
  catalog: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "catalog"] as const,
  account: (accountId: string) => ["plugin-accounts", accountId] as const,
  actions: (accountId: string) => ["plugin-accounts", accountId, "actions"] as const,
};

export const pluginsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.list(workspaceId), queryFn: () => pluginsApi.list(workspaceId) });

export const catalogQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.catalog(workspaceId), queryFn: () => pluginsApi.catalog(workspaceId), staleTime: 60_000 });

export const accountQuery = (accountId: string) =>
  queryOptions({ queryKey: pluginKeys.account(accountId), queryFn: () => pluginsApi.account(accountId), retry: (count, error) => !isApiError(error, "not_found") && count < 2 });

/** W122's Recent agent actions: the newest few. */
export const actionsQuery = (accountId: string, limit = 5) =>
  queryOptions({ queryKey: [...pluginKeys.actions(accountId), limit] as const, queryFn: () => pluginsApi.actions(accountId, { limit }) });

/** After a change to an account: its page, the list and the catalog's counts. */
function invalidateAccount(queryClient: ReturnType<typeof useQueryClient>, workspaceId: string, accountId?: string) {
  void queryClient.invalidateQueries({ queryKey: pluginKeys.list(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.catalog(workspaceId) });
  if (accountId) void queryClient.invalidateQueries({ queryKey: pluginKeys.account(accountId) });
}

export function useUpdateAccount(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ accountId, patch }: { accountId: string; patch: AccountPatch }) => pluginsApi.update(accountId, patch),
    onSuccess: (saved) => {
      queryClient.setQueryData(pluginKeys.account(saved.id), saved);
      invalidateAccount(queryClient, workspaceId, saved.id);
    },
  });
}

export function useDisconnectAccount(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (accountId: string) => pluginsApi.disconnect(accountId),
    onSuccess: (_answer, accountId) => {
      queryClient.removeQueries({ queryKey: pluginKeys.account(accountId) });
      invalidateAccount(queryClient, workspaceId);
    },
  });
}

/** Re-reads what a new or refreshed account changes: the list, the catalog, that account. */
export function useRefreshAfterConnect(workspaceId: string) {
  const queryClient = useQueryClient();
  return (accountId?: string) => invalidateAccount(queryClient, workspaceId, accountId);
}
