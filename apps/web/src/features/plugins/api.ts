/**
 * Plugins through the product API (contracts/plugins.md): the grouped list, what can be connected,
 * app accounts (connect, rules, who can use them, actions, disconnect) and IMAP mailboxes. The
 * server's Otterflo Cloud link is `/v1/server/cloud` (contracts/cloud-services.md). Databases and GitHub keep their own modules (features/sources, features/github).
 */
import { infiniteQueryOptions, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { refreshRoleOnForbidden, saveAtOnce } from "@/features/settings/api";
import { withRules } from "./abilities";
import type {
  Account,
  AccountEdit,
  AccountPatch,
  ApiKeyInput,
  AppPage,
  AskedProvider,
  ConnectedRow,
  ConnectFlow,
  ConnectInput,
  DefaultName,
  ImapForm,
  MailCheckResult,
  MailLookup,
  OwnerChangePreview,
  OwnerChoice,
  Plugin,
  PluginAction,
  PluginActivity,
  PluginCatalog,
  PluginPolicy,
  PluginRequest,
  PolicyApp,
  PolicyMode,
  PolicyTools,
  TeamPlugin,
  TeamPluginMode,
  TeamPluginNudge,
  TeamPlugins,
} from "./types";

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const account = (accountId: string) => `/v1/plugins/accounts/${encodeURIComponent(accountId)}`;
const flow = (flowId: string) => `/v1/plugins/connect-flows/${encodeURIComponent(flowId)}`;

export function createPluginsApi(request: Requester) {
  return {
    /** Every plugin the caller can see, by group, then by name. */
    list: async (workspaceId: string) => (await request<{ plugins: Plugin[] }>("GET", `${ws(workspaceId)}/plugins`)).plugins,
    catalog: (workspaceId: string) => request<PluginCatalog>("GET", `${ws(workspaceId)}/plugins/catalog`),
    /** Starts a sign-in at the provider: the flow's `url` opens in a new tab. */
    connect: (workspaceId: string, input: ConnectInput) => request<ConnectFlow>("POST", `${ws(workspaceId)}/plugins/accounts/connect`, input),
    /** The name a new account starts with ("Sam's LinkedIn"), for the connect dialog's Name field. */
    defaultName: (workspaceId: string, provider: string, owner: OwnerChoice) =>
      request<DefaultName>("GET", `${ws(workspaceId)}/plugins/accounts/default-name?${new URLSearchParams({ provider, owner })}`),
    /** A pasted key, for a provider the catalog connects with `api_key`: 201 Account, or 400 with the connect service's reason. */
    apiKey: (workspaceId: string, input: ApiKeyInput) => request<Account>("POST", `${ws(workspaceId)}/plugins/accounts/key`, input),
    /** A mailbox's servers, by its address. */
    mailSettings: (workspaceId: string, email: string) => request<MailLookup>("GET", `${ws(workspaceId)}/plugins/accounts/imap/settings?email=${encodeURIComponent(email)}`),
    /** `dryRun` tests and keeps nothing (200 checks); without it, connects (201 Account). */
    imap: <T extends MailCheckResult | Account>(workspaceId: string, form: ImapForm) =>
      request<T>("POST", `${ws(workspaceId)}/plugins/accounts/imap`, form),
    flow: (flowId: string) => request<ConnectFlow>("GET", flow(flowId)),
    cancelFlow: (flowId: string) => request<void>("DELETE", flow(flowId)),
    account: (accountId: string) => request<Account>("GET", account(accountId)),
    update: (accountId: string, patch: AccountPatch) => request<Account>("PATCH", account(accountId), patch),
    ownerChange: (accountId: string, to: OwnerChoice, teamIds: readonly string[] = []) =>
      request<OwnerChangePreview>("GET", `${account(accountId)}/owner-change?${new URLSearchParams({ to, ...(teamIds.length ? { teams: teamIds.join(",") } : {}) })}`),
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
    /** Lately: each plugin's last 7 days and newest item, and a page of items; `plugin` for one plugin's page. */
    activity: (workspaceId: string, options: { plugin?: string; limit?: number; before?: string } = {}) => {
      const query = new URLSearchParams();
      if (options.plugin) query.set("plugin", options.plugin);
      if (options.limit) query.set("limit", String(options.limit));
      if (options.before) query.set("before", options.before);
      const text = query.toString();
      return request<PluginActivity>("GET", `${ws(workspaceId)}/plugins/activity${text ? `?${text}` : ""}`);
    },
    /** Agents asked for: providers runs needed that the person has no plugin of, best first. */
    asked: async (workspaceId: string) => (await request<{ asked: AskedProvider[] }>("GET", `${ws(workspaceId)}/plugins/asked`)).asked,
    /** Ask an admin: an Inbox item for the workspace's owners and admins, with the team folder it is for and why (Discover). */
    requestPlugin: (workspaceId: string, provider: string, options: { teamId?: string | null; reason?: string | null } = {}) =>
      request<PluginRequest>("POST", `${ws(workspaceId)}/plugins/requests`, {
        provider,
        ...(options.teamId ? { teamId: options.teamId } : {}),
        ...(options.reason?.trim() ? { reason: options.reason.trim() } : {}),
      }),
    /** Declines a request (owners and admins): no longer open for anyone. */
    declineRequest: (workspaceId: string, requestId: string) => request<PluginRequest>("POST", `${ws(workspaceId)}/plugins/requests/${encodeURIComponent(requestId)}/decline`),
    /** An app's page: `all` lists every API of each group. */
    appPage: (workspaceId: string, provider: string, all = false) =>
      request<AppPage>("GET", `${ws(workspaceId)}/plugins/catalog/${encodeURIComponent(provider)}${all ? "?apis=all" : ""}`),
    /** What the team has connected. */
    connected: async (workspaceId: string) => (await request<{ rows: ConnectedRow[] }>("GET", `${ws(workspaceId)}/plugins/connected`)).rows,
    /** Reminds each member whose own account of the provider needs signing in again (owners and admins; 429 within a day). */
    remind: (workspaceId: string, provider: string) => request<{ reminded: number }>("POST", `${ws(workspaceId)}/plugins/providers/${encodeURIComponent(provider)}/remind`),
    /** Request an app the catalog doesn't have: hosted feedback of the kind `app_request` (contracts/lookups.md, "Requests"). */
    requestApp: (workspaceId: string, input: { name: string; why: string; page: string | null }) =>
      request<{ id: string; createdAt: string }>("POST", "/v1/feedback", {
        kind: "app_request",
        message: input.why.trim() ? `${input.name.trim()}: ${input.why.trim()}` : input.name.trim(),
        workspaceId,
        page: input.page,
        appVersion: null,
        screenshot: null,
        consoleNote: null,
      }),
    /** The Inbox's `plugin_request` items, for owners and admins. */
    pluginRequests: (workspaceId: string, status: "open" | "handled" | "all", since?: string | null) => {
      const query = new URLSearchParams({ status });
      if (since) query.set("since", since);
      return request<PluginRequest[]>("GET", `${ws(workspaceId)}/inbox/plugin-requests?${query}`);
    },
    markRequestsDone: (workspaceId: string, requestIds: string[]) =>
      request<{ requestIds: string[] }>("POST", `${ws(workspaceId)}/inbox/plugin-requests/done`, { requestIds }),
    /** A team's plugins (contracts/plugins.md, "Teamspace plugins"): each provider's mode, your account, who connected, the nudges. */
    teamPlugins: (workspaceId: string, teamId: string) => request<TeamPlugins>("GET", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/plugins`),
    setTeamPlugin: (workspaceId: string, teamId: string, provider: string, mode: TeamPluginMode) =>
      request<TeamPlugin>("PUT", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/plugins/${encodeURIComponent(provider)}`, { mode }),
    removeTeamPlugin: (workspaceId: string, teamId: string, provider: string) =>
      request<{ removedEntries: number }>("DELETE", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/plugins/${encodeURIComponent(provider)}`),
    /** The workspace's plugin policy: members get the mode and `allowLocal` only. */
    policy: (workspaceId: string) => request<PluginPolicy>("GET", `${ws(workspaceId)}/plugin-policy`),
    /** Any plugin or only approved ones, and local MCP servers (owners and admins): the whole policy back. */
    setPolicyMode: (workspaceId: string, input: { mode?: PolicyMode; allowLocal?: boolean }) => request<PluginPolicy>("PUT", `${ws(workspaceId)}/plugin-policy/mode`, input),
    /** An app's policy: allowed, and tools' locks and floors (null: "Teams decide" again). */
    setPolicyApp: (workspaceId: string, key: string, input: { allowed?: boolean; tools?: Record<string, PolicyTools[string] | null> }) =>
      request<PolicyApp>("PUT", `${ws(workspaceId)}/plugin-policy/apps/${encodeURIComponent(key)}`, input),
    /** Approves a request to allow an app: it is allowed. */
    approveRequest: (workspaceId: string, requestId: string) => request<PolicyApp>("POST", `${ws(workspaceId)}/plugin-policy/requests/${encodeURIComponent(requestId)}/approve`),
    /** Every each-person provider of the caller's teams they haven't connected: the home's nudges. */
    nudges: async (workspaceId: string) => (await request<{ nudges: TeamPluginNudge[] }>("GET", `${ws(workspaceId)}/plugins/nudges`)).nudges,
  };
}

export const pluginsApi = createPluginsApi((method, path, body) => api.request(method, path, body));

export const pluginKeys = {
  list: (workspaceId: string) => ["workspaces", workspaceId, "plugins"] as const,
  catalog: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "catalog"] as const,
  activity: (workspaceId: string, plugin?: string) => ["workspaces", workspaceId, "plugins", "activity", plugin ?? "all"] as const,
  asked: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "asked"] as const,
  requests: (workspaceId: string) => ["workspaces", workspaceId, "inbox", "plugin-requests"] as const,
  team: (workspaceId: string, teamId: string) => ["workspaces", workspaceId, "plugins", "teams", teamId] as const,
  nudges: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "nudges"] as const,
  app: (workspaceId: string, provider: string, all = false) => ["workspaces", workspaceId, "plugins", "catalog", provider, all ? "all" : "some"] as const,
  connected: (workspaceId: string) => ["workspaces", workspaceId, "plugins", "connected"] as const,
  defaultName: (workspaceId: string, provider: string, owner: OwnerChoice) => ["workspaces", workspaceId, "plugins", "default-name", provider, owner] as const,
  policy: (workspaceId: string) => ["workspaces", workspaceId, "plugin-policy"] as const,
  account: (accountId: string) => ["plugin-accounts", accountId] as const,
  actions: (accountId: string) => ["plugin-accounts", accountId, "actions"] as const,
};

export const pluginsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.list(workspaceId), queryFn: () => pluginsApi.list(workspaceId) });

export const catalogQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.catalog(workspaceId), queryFn: () => pluginsApi.catalog(workspaceId), staleTime: 60_000 });

/** The connect dialog's starting name; refetched each time the dialog opens, so a name taken since shows. */
export const defaultNameQuery = (workspaceId: string, provider: string, owner: OwnerChoice) =>
  queryOptions({ queryKey: pluginKeys.defaultName(workspaceId, provider, owner), queryFn: () => pluginsApi.defaultName(workspaceId, provider, owner), staleTime: 0 });

export const accountQuery = (accountId: string) =>
  queryOptions({ queryKey: pluginKeys.account(accountId), queryFn: () => pluginsApi.account(accountId), retry: (count, error) => !isApiError(error, "not_found") && count < 2 });

/** Lately across the plugins the person sees, polled while the home is open. */
export const activityQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.activity(workspaceId), queryFn: () => pluginsApi.activity(workspaceId, { limit: 50 }), refetchInterval: 30_000 });

/** One plugin's Lately, 20 at a time. */
export const pluginActivityQuery = (workspaceId: string, pluginId: string) =>
  infiniteQueryOptions({
    queryKey: pluginKeys.activity(workspaceId, pluginId),
    queryFn: ({ pageParam }) => pluginsApi.activity(workspaceId, { plugin: pluginId, limit: 20, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    refetchInterval: 30_000,
  });

/** A team's plugins, for its teamspace page. */
export const teamPluginsQuery = (workspaceId: string, teamId: string) =>
  queryOptions({ queryKey: pluginKeys.team(workspaceId, teamId), queryFn: () => pluginsApi.teamPlugins(workspaceId, teamId) });

export const nudgesQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.nudges(workspaceId), queryFn: () => pluginsApi.nudges(workspaceId), staleTime: 60_000 });

/** Sets how a team uses a provider (owners and admins). */
export function useSetTeamPlugin(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, mode }: { provider: string; mode: TeamPluginMode }) => pluginsApi.setTeamPlugin(workspaceId, teamId, provider, mode),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "plugins"] }),
  });
}

/** Turns a provider off for a team (owners and admins). */
export function useRemoveTeamPlugin(workspaceId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => pluginsApi.removeTeamPlugin(workspaceId, teamId, provider),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "plugins"] }),
  });
}

export const askedQuery = (workspaceId: string) =>
  queryOptions({ queryKey: pluginKeys.asked(workspaceId), queryFn: () => pluginsApi.asked(workspaceId), staleTime: 60_000 });

export const pluginRequestsQuery = (workspaceId: string, status: "open" | "handled", since: string | null = null) =>
  queryOptions({ queryKey: [...pluginKeys.requests(workspaceId), status, since ?? ""] as const, queryFn: () => pluginsApi.pluginRequests(workspaceId, status, since) });

/** An app's page. */
export const appPageQuery = (workspaceId: string, provider: string, all = false) =>
  queryOptions({
    queryKey: pluginKeys.app(workspaceId, provider, all),
    queryFn: () => pluginsApi.appPage(workspaceId, provider, all),
    retry: (count, error) => !isApiError(error, "not_found") && count < 2,
  });

/** The Connected tab. */
export const connectedQuery = (workspaceId: string) => queryOptions({ queryKey: pluginKeys.connected(workspaceId), queryFn: () => pluginsApi.connected(workspaceId), staleTime: 30_000 });

/** Discover's request for an app of the catalog, with its team folder and why. */
export function useRequestApp(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, teamId, reason }: { provider: string; teamId?: string | null; reason?: string | null }) => pluginsApi.requestPlugin(workspaceId, provider, { teamId, reason }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: pluginKeys.catalog(workspaceId) }),
  });
}

/** Declines a request (owners and admins). */
export function useDeclineRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (requestId: string) => pluginsApi.declineRequest(workspaceId, requestId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: pluginKeys.catalog(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: pluginKeys.requests(workspaceId) });
    },
  });
}

/** Remind, on the Connected tab (owners and admins). */
export function useRemind(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (provider: string) => pluginsApi.remind(workspaceId, provider),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: pluginKeys.connected(workspaceId) }),
  });
}

/** Request an app the catalog doesn't have (hosted feedback). */
export function useRequestNewApp(workspaceId: string) {
  return useMutation({ mutationFn: (input: { name: string; why: string; page: string | null }) => pluginsApi.requestApp(workspaceId, input) });
}

/** An account's newest actions. */
export const actionsQuery = (accountId: string, limit = 5) =>
  queryOptions({ queryKey: [...pluginKeys.actions(accountId), limit] as const, queryFn: () => pluginsApi.actions(accountId, { limit }) });

/** After a change to an account: its page, the list, the catalog's counts and what agents asked for. */
function invalidateAccount(queryClient: ReturnType<typeof useQueryClient>, workspaceId: string, accountId?: string) {
  void queryClient.invalidateQueries({ queryKey: pluginKeys.list(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.catalog(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.asked(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.connected(workspaceId) });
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

/** What is changed in place on an account's page, its rules and who can use it: shown at once, and saved one after the other. */
export function useSaveAccount(workspaceId: string, accountId: string) {
  const queryClient = useQueryClient();
  return useMutation(
    saveAtOnce<Account, AccountEdit, Account>(queryClient, {
      queryKey: pluginKeys.account(accountId),
      change: (account, { usedBy, ...rules }) => ({ ...withRules(account, rules), ...(usedBy ? { usedBy } : {}) }),
      save: ({ usedBy, ...rules }) => pluginsApi.update(accountId, { ...rules, ...(usedBy ? { usedBy: usedBy.map(({ teamId, folder }) => ({ teamId, folder })) } : {}) }),
      onSaved: (saved) => {
        queryClient.setQueryData(pluginKeys.account(accountId), saved);
        invalidateAccount(queryClient, workspaceId);
      },
    }),
  );
}

/** "Shared with the team" ↔ "Only me": the account, the lists and the side panel read again. */
export function useChangeOwner(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ accountId, owner, usedBy }: { accountId: string; owner: OwnerChoice; usedBy?: AccountPatch["usedBy"] }) =>
      pluginsApi.update(accountId, { owner, ...(usedBy ? { usedBy } : {}) }),
    onSuccess: (saved) => {
      queryClient.setQueryData(pluginKeys.account(saved.id), saved);
      invalidateAccount(queryClient, workspaceId, saved.id);
      void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "plugins"] });
      void queryClient.invalidateQueries({ queryKey: ["plugin-accounts", saved.id, "owner-change"] });
      // Routines it paused, lookups it stopped answering.
      void queryClient.invalidateQueries({ queryKey: ["routines", workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "lookups"] });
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

// Workspace policy ----------------------------------------------------------------------

export const policyQuery = (workspaceId: string) => queryOptions({ queryKey: pluginKeys.policy(workspaceId), queryFn: () => pluginsApi.policy(workspaceId) });

/** After a policy change: the page, the app pages and catalog, the list (paused accounts) and every account's rules. */
function invalidatePolicy(queryClient: ReturnType<typeof useQueryClient>, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: pluginKeys.policy(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.list(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.catalog(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: pluginKeys.connected(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: ["plugin-accounts"] });
}

export function useSetPolicyMode(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: { mode?: PolicyMode; allowLocal?: boolean }) => pluginsApi.setPolicyMode(workspaceId, input),
    onSuccess: (saved) => queryClient.setQueryData(pluginKeys.policy(workspaceId), saved),
    onSettled: () => invalidatePolicy(queryClient, workspaceId),
  });
}

export function useSetPolicyApp(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ key, input }: { key: string; input: { allowed?: boolean; tools?: Record<string, PolicyTools[string] | null> } }) => pluginsApi.setPolicyApp(workspaceId, key, input),
    onSettled: () => invalidatePolicy(queryClient, workspaceId),
  });
}

/** Approve on "Asked for", or before connecting from a request in approved mode. */
export function useApproveRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (requestId: string) => pluginsApi.approveRequest(workspaceId, requestId),
    onSettled: () => {
      invalidatePolicy(queryClient, workspaceId);
      void queryClient.invalidateQueries({ queryKey: pluginKeys.requests(workspaceId) });
    },
  });
}
