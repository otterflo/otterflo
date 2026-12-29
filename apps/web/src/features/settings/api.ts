/**
 * What the settings screens read and change through the product API (contracts/product-api.md),
 * beyond lib/api. Fields the API is still adding are optional here: a screen leaves out the
 * column they feed until the API sends them, so nothing on screen is made up.
 */
import {
  hashKey,
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
} from "@tanstack/react-query";
import type { AgentEntry } from "@/lib/agents";
import type { Effort } from "@/lib/effort";
import { api } from "@/lib/api";
import { membersQuery, queryKeys, teamsQuery } from "@/lib/api/queries";
import { isApiError } from "@/lib/http/errors";
import { dictationQuery } from "@/features/chats/dictation/api";
import { rulesAfter } from "./agent-rules";
import { readDictationEngines, type DictationEngines, type SpeechProviderKind } from "./dictation-engines";
import type {
  CreateInvitationInput,
  Invitation,
  Member,
  Team,
  TeamColor,
  Workspace,
  WorkspaceRole,
} from "@/lib/api/types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

// Types -----------------------------------------------------------------------------------

export interface PersonRef {
  userId: string;
  name: string;
}

export interface SettingsMember extends Member {
  /** The teams besides General they belong to, among those the caller can see. */
  teamIds?: string[];
  /** When they last used Otterflo. */
  lastActiveAt?: string | null;
}

export type SettingsTeam = Team;

export interface SettingsInvitation extends Invitation {
  createdAt?: string;
}

export interface TeamInput {
  name?: string;
  color?: TeamColor;
  /** Left out on create, the API makes one from the name. */
  key?: string;
}

export interface SettingsApiKey {
  id: string;
  name: string;
  /** The key's first characters, such as `ofk_3f9a1b`. */
  start: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** The agent that last used it, from its MCP client. */
  lastUsedBy?: { id: string; name: string } | null;
  createdBy?: PersonRef;
}

/** A key just made. `key` is shown once. */
export interface CreatedApiKey {
  id: string;
  name: string;
  key: string;
  createdAt: string;
}

/** Owners and admins see everyone's keys; members see their own. */
export type ApiKeyScope = "mine" | "all";

export type ModelProviderKind = "anthropic" | "openai" | "google" | "mistral" | "openai-compatible";

/** A model provider (contracts/agent-runs.md). Its key is never sent back; `hasKey` says one is saved. */
export interface ModelProvider {
  id: string;
  provider: ModelProviderKind;
  label: string;
  baseUrl: string | null;
  models: string[];
  /** It serves the workspace's default model. */
  isDefault: boolean;
  hasKey: boolean;
  /** Null for the included and Otterflo Cloud rows. */
  createdAt: string | null;
  addedBy?: PersonRef | null;
  /** The deployment's included models, or Otterflo Cloud's (contracts/agent-runs.md): one read-only row, never removed. */
  included?: boolean;
  /** Only on the Otterflo Cloud row (id `cloud`, W133): its models with their providers, and the plan's allowance. */
  cloud?: CloudModels;
}

/** One of Otterflo Cloud's models (contracts/cloud-services.md, "Models"). */
export interface CloudModel {
  id: string;
  provider: "anthropic" | "openai";
  name: string;
  /** The provider's small, quick model. */
  fast: boolean;
  default: boolean;
}

/** The Otterflo Cloud row's `cloud` (W133). */
export interface CloudModels {
  models: CloudModel[];
  fastModel: string | null;
  /** `plan_limit`: this month's allowance is used up; `unavailable`: the cloud's models can't be reached. */
  state: "ok" | "plan_limit" | "unavailable";
  /** This month's use of the plan's allowance (micro-dollars at the cloud's rates); null when it can't be read, `limit` null with no limit. */
  allowance: { used: number; limit: number | null } | null;
}

export interface AddProviderInput {
  /** A model provider, or a speech provider (dictation only: a key, an optional base URL, no models). */
  provider: ModelProviderKind | SpeechProviderKind;
  apiKey?: string;
  baseUrl?: string;
  label?: string;
  models?: string[];
}

export interface ModelRef {
  provider: string;
  id: string;
}

export interface RunBudget {
  maxCostCents: number;
  maxMinutes: number;
}

export type RunMode = "ask_before_changes" | "accept_edits" | "auto" | "full_access";

export interface AgentSettings {
  defaultAgent: string | null;
  /** May be Auto, `{ provider: "auto", id: "auto" }` (contracts/model-routing.md). */
  defaultModel: ModelRef;
  /** The workspace's default effort for the built-in agent's runs; null or left out: Medium. */
  defaultEffort?: Effort | null;
  /** The model for quick, small steps. */
  fastModel?: ModelRef | null;
  defaultBudget: RunBudget;
  maxRunMode: RunMode;
  /** Agents talk in posts, for runs started while it is on (contracts/agent-runs.md, "Posts and the session"). */
  agentPosts?: boolean;
  /** The largest `maxCostCents` a run may start with, by role, in cents (contracts/spend.md). */
  runBudgetCaps?: Record<"member" | "admin" | "owner", number>;
  /** The permission modes a message may name besides Auto (contracts/agent-runs.md, "Permission mode"); older servers leave it out. */
  permissionModes?: string[];
  /** The fields of a message the server knows besides the first ones: `about`, `answer`. Older servers leave it out, and refuse those fields. */
  messageFields?: string[];
}

export type AgentSettingsInput = Partial<{
  defaultAgent: string | null;
  defaultModel: ModelRef | null;
  defaultEffort: Effort | null;
  fastModel: ModelRef | null;
  defaultBudget: RunBudget | null;
  maxRunMode: RunMode | null;
  agentPosts: boolean | null;
  /** Owners only. `null` for a role (or for all) goes back to its default. */
  runBudgetCaps: Partial<Record<"member" | "admin" | "owner", number | null>> | null;
}>;

export type ToolRuleValue = "allowed" | "ask" | "off";

export interface ToolRule {
  tool: string;
  rule: ToolRuleValue;
  personal: boolean;
  updatedAt: string;
}

/** A tool the rules cover, as the settings page lists them. */
export interface ToolInfo {
  tool: string;
  title: string;
  source: "otterflo" | "sandbox";
  readOnly: boolean;
  /** With no rule of its own, it follows this tool's rule. */
  follows?: string;
  /** The section of Agent rules it belongs in; `tools` comes by group, in the page's order. */
  group?: { id: string; title: string };
  /** What it is about, within a group of many: "Search & SEO" for a built-in lookup. */
  category?: string;
  /** Its rule when nothing is set: no rule of its own, none it follows, no `*`. */
  default?: ToolRuleValue;
  /** The rules it can be set to (`webfetch`: Allowed or Off). */
  takes?: ToolRuleValue[];
}

/** Someone's own rule for a tool (owners and admins see everyone's). */
export interface ToolRuleOverride {
  tool: string;
  rule: ToolRuleValue;
  user: { userId: string; name: string; image: string | null };
}

export interface ToolRules {
  workspace: ToolRule[];
  personal: ToolRule[];
  defaults: string;
  tools: ToolInfo[];
  overrides?: ToolRuleOverride[];
}


// Queries ---------------------------------------------------------------------------------

export const settingsKeys = {
  invitations: (workspaceId: string) => ["workspaces", workspaceId, "invitations"] as const,
  apiKeys: (workspaceId: string, scope: ApiKeyScope) => [...queryKeys.apiKeys(workspaceId), scope] as const,
  modelProviders: (workspaceId: string) => ["workspaces", workspaceId, "model-providers"] as const,
  agentSettings: (workspaceId: string) => ["workspaces", workspaceId, "agent-settings"] as const,
  toolRules: (workspaceId: string) => ["workspaces", workspaceId, "tool-rules"] as const,
  agents: (workspaceId: string) => ["workspaces", workspaceId, "agents"] as const,
  dictationEngines: (workspaceId: string) => ["workspaces", workspaceId, "dictation", "engines"] as const,
};

const asSettingsMembers = (members: Member[]) => members as SettingsMember[];
const asSettingsTeams = (teams: Team[]) => teams as SettingsTeam[];

/** The members, with the fields the settings screens read. Shares lib/api's cache. */
export const settingsMembersQuery = (workspaceId: string) => ({
  ...membersQuery(workspaceId),
  select: asSettingsMembers,
});

/** The teams, General first, with their keys. Shares lib/api's cache. */
export const settingsTeamsQuery = (workspaceId: string) => ({
  ...teamsQuery(workspaceId),
  select: asSettingsTeams,
});

/** Pending invitations, newest first. Owners and admins only. */
export const invitationsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.invitations(workspaceId),
    queryFn: () => api.request<SettingsInvitation[]>("GET", `${ws(workspaceId)}/invitations`),
  });

export const apiKeysQuery = (workspaceId: string, scope: ApiKeyScope) =>
  queryOptions({
    queryKey: settingsKeys.apiKeys(workspaceId, scope),
    queryFn: () =>
      api.request<SettingsApiKey[]>("GET", `${ws(workspaceId)}/api-keys${scope === "all" ? "?scope=all" : ""}`),
  });

export const modelProvidersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.modelProviders(workspaceId),
    queryFn: () => api.request<ModelProvider[]>("GET", `${ws(workspaceId)}/model-providers`),
  });

export const agentSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.agentSettings(workspaceId),
    queryFn: () => api.request<AgentSettings>("GET", `${ws(workspaceId)}/agent-settings`),
  });

export const toolRulesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.toolRules(workspaceId),
    queryFn: () => api.request<ToolRules>("GET", `${ws(workspaceId)}/tool-rules`),
  });

/** The engines that transcribe dictation here, the pick and what transcribes now (contracts/product-api.md, "Dictation"). */
export const dictationEnginesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.dictationEngines(workspaceId),
    queryFn: async () => readDictationEngines(await api.request<unknown>("GET", `${ws(workspaceId)}/dictation/engines`)),
  });

/** Every agent Otterflo knows, and whether this workspace runs it (contracts/agent-runs.md, "Agents list"). */
export const workspaceAgentsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: settingsKeys.agents(workspaceId),
    queryFn: () => api.request<AgentEntry[]>("GET", `${ws(workspaceId)}/agents`),
  });

// Mutations -------------------------------------------------------------------------------

/**
 * A 403 means the caller's role changed since the page loaded (an owner demoted them). Reload
 * `me`, so the app frame and the page redraw for the role they have now.
 */
export function refreshRoleOnForbidden(queryClient: QueryClient, error: unknown) {
  if (isApiError(error, "forbidden")) void queryClient.invalidateQueries({ queryKey: queryKeys.me });
}

/**
 * A setting without a Save button: the page shows the change at once (`change` says how the data looks
 * then), changes are sent one after the other, and a refusal puts back what was there. `onSaved` hears
 * the answer of the newest change only, so an earlier answer never undoes a later pick.
 */
export function saveAtOnce<Data, Input, Answer>(
  queryClient: QueryClient,
  {
    queryKey,
    change,
    save,
    onSaved,
  }: {
    queryKey: QueryKey;
    change: (data: Data, input: Input) => Data;
    save: (input: Input) => Promise<Answer>;
    onSaved: (answer: Answer) => void;
  },
): UseMutationOptions<Answer, Error, Input, { before: Data | undefined }> {
  const isNewest = () => queryClient.isMutating({ mutationKey: queryKey, exact: true }) === 1;
  return {
    mutationKey: queryKey,
    scope: { id: hashKey(queryKey) },
    mutationFn: save,
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      const before = queryClient.getQueryData<Data>(queryKey);
      if (before !== undefined) queryClient.setQueryData<Data>(queryKey, change(before, input));
      return { before };
    },
    onSuccess: (answer) => {
      if (isNewest()) onSaved(answer);
    },
    onError: (error, _input, kept) => {
      if (isNewest() && kept?.before !== undefined) queryClient.setQueryData(queryKey, kept.before);
      void queryClient.invalidateQueries({ queryKey });
      refreshRoleOnForbidden(queryClient, error);
    },
  };
}

/**
 * A model provider or the agent defaults changed. `GET /agents` builds each agent's models from
 * the providers and the default model, so the agents list is stale too, with the providers and
 * (unless the caller just wrote them) the defaults.
 */
export function invalidateAgentModels(queryClient: QueryClient, workspaceId: string, { settings = true } = {}) {
  void queryClient.invalidateQueries({ queryKey: settingsKeys.modelProviders(workspaceId) });
  if (settings) void queryClient.invalidateQueries({ queryKey: settingsKeys.agentSettings(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: settingsKeys.agents(workspaceId) });
}

/** Renames the workspace or changes its slug (owners and admins). The switcher reads `me`. */
export function useUpdateWorkspace(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: { name?: string; slug?: string }) => api.request<Workspace>("PATCH", ws(workspaceId), input),
    onSuccess: (workspace) => {
      queryClient.setQueryData(queryKeys.workspace(workspaceId), workspace);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useChangeRole(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ userId, role }: { userId: string; role: WorkspaceRole }) =>
      api.request<SettingsMember>("PATCH", `${ws(workspaceId)}/members/${encodeURIComponent(userId)}`, { role }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.members(workspaceId) }),
  });
}

/** Removes someone from the workspace. Their teams, keys and runs go with them (the API's job). */
export function useRemoveMember(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (userId: string) =>
      api.request<void>("DELETE", `${ws(workspaceId)}/members/${encodeURIComponent(userId)}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) });
    },
  });
}

/** Invites people by email. Settles every address, so one bad address doesn't stop the rest. */
export function useInvitePeople(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (invitations: CreateInvitationInput[]) =>
      Promise.allSettled(invitations.map((input) => api.createInvitation(workspaceId, input))),
    onSuccess: (results) => {
      for (const result of results) if (result.status === "rejected") refreshRoleOnForbidden(queryClient, result.reason);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: settingsKeys.invitations(workspaceId) }),
  });
}

export function useCancelInvitation(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (invitationId: string) =>
      api.request<void>("DELETE", `${ws(workspaceId)}/invitations/${encodeURIComponent(invitationId)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: settingsKeys.invitations(workspaceId) }),
  });
}

export function useCreateTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: TeamInput & { name: string; color: TeamColor }) =>
      api.request<SettingsTeam>("POST", `${ws(workspaceId)}/teams`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) });
      // The creator joins the team they made.
      void queryClient.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
    },
  });
}

/** Renames (its folder too), recolors or re-keys a team. A key another team uses answers 409. */
export function useUpdateTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: ({ teamId, ...input }: TeamInput & { teamId: string }) =>
      api.request<SettingsTeam>("PATCH", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}`, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) }),
  });
}

/** Adds people to a team, or takes one out. */
export function useTeamMembers(workspaceId: string) {
  const queryClient = useQueryClient();
  const path = (teamId: string) => `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/members`;
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: async ({ teamId, add = [], remove = [] }: { teamId: string; add?: string[]; remove?: string[] }) => {
      for (const userId of add) await api.request<void>("POST", path(teamId), { userId });
      for (const userId of remove) await api.request<void>("DELETE", `${path(teamId)}/${encodeURIComponent(userId)}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.members(workspaceId) });
    },
  });
}

export function useCreateApiKey(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (name: string) => api.request<CreatedApiKey>("POST", `${ws(workspaceId)}/api-keys`, { name }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys(workspaceId) }),
  });
}

export function useRevokeApiKey(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (keyId: string) =>
      api.request<void>("DELETE", `${ws(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys(workspaceId) }),
  });
}

/**
 * A provider was added or removed: dictation's engines may have changed too (an OpenAI key, a
 * speech provider), and with them whether the composer's microphone transcribes on the server.
 */
export function invalidateDictation(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: settingsKeys.dictationEngines(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: dictationQuery(workspaceId).queryKey });
}

export function useAddProvider(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: AddProviderInput) =>
      api.request<ModelProvider>("POST", `${ws(workspaceId)}/model-providers`, input),
    onSuccess: () => {
      invalidateAgentModels(queryClient, workspaceId);
      invalidateDictation(queryClient, workspaceId);
    },
  });
}

export function useRemoveProvider(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (providerId: string) =>
      api.request<void>("DELETE", `${ws(workspaceId)}/model-providers/${encodeURIComponent(providerId)}`),
    onSuccess: () => {
      invalidateAgentModels(queryClient, workspaceId);
      invalidateDictation(queryClient, workspaceId);
    },
  });
}

/** Picks the engine that transcribes first, or none (`null`) for the first in order. Owners and admins. */
export function useSetDictationEngine(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = settingsKeys.dictationEngines(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      // Which one is in use then is the server's to say.
      change: (engines: DictationEngines, pick: string | null) => ({ ...engines, pick }),
      save: async (engine) => readDictationEngines(await api.request<unknown>("PUT", `${ws(workspaceId)}/dictation/engine`, { engine })),
      onSaved: (engines) => {
        queryClient.setQueryData(queryKey, engines);
        invalidateDictation(queryClient, workspaceId);
      },
    }),
  );
}

/** Changes the agent defaults (owners and admins). `null` puts a field back to the built-in default. */
export function useUpdateAgentSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = settingsKeys.agentSettings(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (settings: AgentSettings, input: AgentSettingsInput) => ({ ...settings, ...input }) as AgentSettings,
      save: (input) => api.request<AgentSettings>("PATCH", `${ws(workspaceId)}/agent-settings`, input),
      onSaved: (settings) => {
        queryClient.setQueryData(queryKey, settings);
        // Which provider serves the default model may have changed, and each agent's models with it.
        invalidateAgentModels(queryClient, workspaceId, { settings: false });
      },
    }),
  );
}

/**
 * Sets workspace rules for tools, or takes them away (`rule: null`), back to the default: one
 * request a tool, as a group's rule sets each of its tools.
 */
export function useSetToolRules(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = settingsKeys.toolRules(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (rules: ToolRules, changes: readonly { tool: string; rule: ToolRuleValue | null }[]) => ({
        ...rules,
        workspace: rulesAfter(rules.workspace, changes),
      }),
      save: (changes) =>
        Promise.all(
          changes.map(({ tool, rule }) =>
            rule === null
              ? api.request<void>("DELETE", `${ws(workspaceId)}/tool-rules/${encodeURIComponent(tool)}`)
              : api.request<ToolRule>("PUT", `${ws(workspaceId)}/tool-rules`, { tool, rule }),
          ),
        ),
      onSaved: () => void queryClient.invalidateQueries({ queryKey }),
    }),
  );
}

/** Turns a task agent on or off for the workspace (owners and admins). */
export function useSetAgentEnabled(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = settingsKeys.agents(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (agents: AgentEntry[], { agentId, enabled }: { agentId: string; enabled: boolean }) =>
        agents.map((agent) => (agent.id === agentId ? { ...agent, enabled } : agent)),
      save: ({ agentId, enabled }) =>
        api.request<AgentEntry>("PATCH", `${ws(workspaceId)}/agents/${encodeURIComponent(agentId)}`, { enabled }),
      onSaved: () => {
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: settingsKeys.agentSettings(workspaceId) });
      },
    }),
  );
}
