import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Plugin, PluginGroup, PluginRuleSummary } from "@/features/plugins/types";

/*
 * A teamspace's plugins (contracts/plugins.md, "Teamspace plugins"): how the team uses each
 * provider, `shared` (a workspace account the team may use) or `each_person` (every member
 * connects their own), with the caller's own status, how many members connected, the rules and
 * who connected it. A server without the route yet (`404`) gets the same cards from the plugin
 * list: every workspace account with an entry for the team, as `shared`. Fields a server leaves
 * out read as absent, never as an error.
 */

export type TeamPluginMode = "shared" | "each_person";

export interface TeamPluginAccount {
  id: string;
  handle: string;
  status: string;
  /** The entry's folder, or null for the whole team folder. */
  folder: string | null;
  connectedBy: { userId: string; name: string } | null;
}

export interface TeamPlugin {
  provider: string;
  providerName: string;
  group: PluginGroup | null;
  mode: TeamPluginMode;
  available: boolean;
  /** `each_person` only: the caller's own account. */
  yourStatus: { status: "connected" | "needs_reconnect" | "not_connected"; accountId: string | null; handle: string | null } | null;
  connectedCount: number | null;
  memberCount: number | null;
  connectedMembers: Array<{ userId: string; name: string }>;
  rules: PluginRuleSummary | null;
  accounts: TeamPluginAccount[];
  connectedBy: { userId: string; name: string } | null;
}

export interface TeamPluginNudge {
  provider: string;
  providerName: string;
  teamId: string;
  teamName: string;
}

export interface TeamPlugins {
  teamId: string;
  memberCount: number | null;
  canManage: boolean;
  plugins: TeamPlugin[];
  nudges: TeamPluginNudge[];
  /** Read from the plugin list: the server has no teamspace plugins yet, so nothing can be changed here. */
  derived: boolean;
}

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const person = (value: unknown): { userId: string; name: string } | null => {
  const data = obj(value);
  const userId = str(data?.userId);
  return data && userId ? { userId, name: str(data.name) ?? "" } : null;
};

function parseRules(value: unknown): PluginRuleSummary | null {
  const data = obj(value);
  if (!data) return null;
  const rule = (each: unknown) => (each === "allowed" || each === "ask" || each === "off" ? each : null);
  const reads = rule(data.reads);
  if (!reads) return null;
  const changes = obj(data.changes);
  const changeRule = rule(changes?.rule);
  return {
    reads,
    changes: changes && changeRule ? { ability: str(changes.ability) ?? "", label: str(changes.label) ?? "changes", rule: changeRule } : null,
    readOnly: data.readOnly === true,
  };
}

export function parseTeamPlugin(value: unknown): TeamPlugin | null {
  const data = obj(value);
  const provider = str(data?.provider);
  if (!data || !provider) return null;
  const your = obj(data.yourStatus);
  const yourStatus = your && (your.status === "connected" || your.status === "needs_reconnect" || your.status === "not_connected") ? your.status : null;
  return {
    provider,
    providerName: str(data.providerName) ?? provider,
    group: (str(data.group) as PluginGroup | null) ?? null,
    mode: data.mode === "each_person" ? "each_person" : "shared",
    available: data.available !== false,
    yourStatus: yourStatus ? { status: yourStatus, accountId: str(your?.accountId), handle: str(your?.handle) } : null,
    connectedCount: num(data.connectedCount),
    memberCount: num(data.memberCount),
    connectedMembers: arr(data.connectedMembers).map(person).filter((each): each is { userId: string; name: string } => each !== null),
    rules: parseRules(data.rules),
    accounts: arr(data.accounts).flatMap((each) => {
      const account = obj(each);
      const id = str(account?.id);
      return account && id ? [{ id, handle: str(account.handle) ?? "", status: str(account.status) ?? "connected", folder: str(account.folder), connectedBy: person(account.connectedBy) }] : [];
    }),
    connectedBy: person(data.connectedBy),
  };
}

export function parseTeamPlugins(value: unknown, teamId: string): TeamPlugins {
  const data = obj(value) ?? {};
  return {
    teamId: str(data.teamId) ?? teamId,
    memberCount: num(data.memberCount),
    canManage: data.canManage === true,
    plugins: arr(data.plugins).map(parseTeamPlugin).filter((each): each is TeamPlugin => each !== null),
    nudges: arr(data.nudges).flatMap((each) => {
      const nudge = obj(each);
      const provider = str(nudge?.provider);
      return nudge && provider ? [{ provider, providerName: str(nudge.providerName) ?? provider, teamId: str(nudge.teamId) ?? teamId, teamName: str(nudge.teamName) ?? "" }] : [];
    }),
    derived: false,
  };
}

/** The team's cards from the plugin list: each provider with workspace accounts that have an entry for the team, as `shared`. */
export function derivedTeamPlugins(plugins: readonly Plugin[], teamId: string): TeamPlugins {
  const byProvider = new Map<string, TeamPlugin>();
  for (const plugin of plugins) {
    if (plugin.kind !== "account" || plugin.owner.kind !== "workspace") continue;
    const entries = (plugin.usedBy ?? []).filter((entry) => entry.teamId === teamId);
    if (!entries.length) continue;
    const card =
      byProvider.get(plugin.provider) ??
      ({
        provider: plugin.provider,
        providerName: plugin.providerName,
        group: plugin.group,
        mode: "shared",
        available: true,
        yourStatus: null,
        connectedCount: null,
        memberCount: null,
        connectedMembers: [],
        rules: plugin.rules,
        accounts: [],
        connectedBy: plugin.createdBy,
      } satisfies TeamPlugin);
    for (const entry of entries) card.accounts.push({ id: plugin.id, handle: plugin.name, status: plugin.status, folder: entry.folder, connectedBy: plugin.createdBy });
    byProvider.set(plugin.provider, card);
  }
  const plugins_ = [...byProvider.values()].sort((a, b) => a.providerName.localeCompare(b.providerName));
  return { teamId, memberCount: null, canManage: false, plugins: plugins_, nudges: [], derived: true };
}

const teamPath = (workspaceId: string, teamId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/teams/${encodeURIComponent(teamId)}/plugins`;

export const teamPluginKeys = {
  team: (workspaceId: string, teamId: string) => ["workspaces", workspaceId, "teams", teamId, "plugins"] as const,
};

/** The team's plugins; `null` when the server has no such route yet (the page derives them then). */
export const teamPluginsQuery = (workspaceId: string, teamId: string) =>
  queryOptions({
    queryKey: teamPluginKeys.team(workspaceId, teamId),
    queryFn: async (): Promise<TeamPlugins | null> => {
      try {
        return parseTeamPlugins(await api.request<unknown>("GET", teamPath(workspaceId, teamId)), teamId);
      } catch (error) {
        if (isApiError(error, "not_found") || (error as { status?: number } | null)?.status === 404) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
  });

export const teamPluginsApi = {
  setMode: (workspaceId: string, teamId: string, provider: string, mode: TeamPluginMode) =>
    api.request<unknown>("PUT", `${teamPath(workspaceId, teamId)}/${encodeURIComponent(provider)}`, { mode }),
  remove: (workspaceId: string, teamId: string, provider: string) =>
    api.request<{ removedEntries: number }>("DELETE", `${teamPath(workspaceId, teamId)}/${encodeURIComponent(provider)}`),
};

// Words ---------------------------------------------------------------------------------------

/** The chip: "Shared" or "Each person". */
export const modeLabel = (mode: TeamPluginMode) => (mode === "each_person" ? "Each person" : "Shared");

/** "HubSpot, Gmail and Google Analytics": what a teamspace's agents can use, for the ask box. */
export function canUseLine(plugins: readonly TeamPlugin[]): string | null {
  const names = plugins.filter((plugin) => plugin.available).map((plugin) => plugin.providerName);
  if (!names.length) return null;
  const list = names.length === 1 ? names[0]! : names.length <= 3 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  return `Can use ${list}`;
}

/** "4 of 5 connected": an `each_person` card's count, when the server says. */
export function connectedLine(plugin: Pick<TeamPlugin, "connectedCount" | "memberCount">, teamMembers: number | null): string | null {
  const of = plugin.memberCount ?? teamMembers;
  if (plugin.connectedCount === null) return null;
  return of !== null ? `${plugin.connectedCount} of ${of} connected` : `${plugin.connectedCount} connected`;
}

/** "acme.example · every Sales folder", "acme.example · Sales › Leads": a shared account's line. */
export function sharedAccountLine(account: Pick<TeamPluginAccount, "handle" | "folder">, teamName: string): string {
  if (!account.folder) return `${account.handle} · every ${teamName} folder`;
  const segments = account.folder.split("/").filter(Boolean);
  return `${account.handle} · ${segments.join(" › ")}`;
}

/** The nudge's line: "Sales uses Gmail. Connect yours?" */
export function nudgeTitle(nudge: Pick<TeamPluginNudge, "providerName">, teamName: string): string {
  return `${teamName} uses ${nudge.providerName}. Connect yours?`;
}

/** How long Not now hides a nudge on this device. */
export const NUDGE_SNOOZE_MS = 7 * 24 * 60 * 60_000;

/** Whether a nudge snoozed at `snoozedAt` shows again. */
export function nudgeShows(snoozedAt: number | undefined, now: number): boolean {
  return snoozedAt === undefined || now - snoozedAt >= NUDGE_SNOOZE_MS;
}
