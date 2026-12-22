import type { Plugin, TeamPluginMode, TeamPlugins } from "./types";

/*
 * Plugins' side panel (P16, 2026-12-19): + Add a custom plugin, Built-in Lookups, Plugins, Skills
 * and Runners with their counts, then one row per team folder (its plugins as a strip of icons)
 * and one for the workspace ("Shared with everyone"). Each team folder's plugins are what its page
 * lists (Shared: the workspace accounts it uses; Each person: everyone's own). Plain, for the tests.
 */

/** A plugin as a teamspace uses it. */
export interface TeamPluginRow {
  key: string;
  provider: string;
  providerName: string;
  group: Plugin["group"];
  mode: TeamPluginMode;
  /** The account a click opens: Shared, the workspace's (the first, when it uses several); Each person, the person's own. */
  accountId: string | null;
  /** The account's own name, for its tooltip. */
  name: string | null;
  handle: string | null;
  /** Every account the row stands for, by name with its handle ("Acme HubSpot · acme"), for the strip's tooltips. */
  accounts: string[];
  /** Each person: the person hasn't connected theirs (a click starts connecting it). */
  needsYours: boolean;
  /** Not on this server now: gray. */
  available: boolean;
}

/**
 * Whether the panel counts a plugin as connected: a disconnected account isn't (the Plugins list
 * still shows it, as Disconnected); one that needs reconnecting is, as the Connected tab says.
 */
export function isConnected(plugin: { status?: string | null }): boolean {
  return plugin.status !== "disconnected";
}

/**
 * A teamspace's plugins: what its page reads (`GET …/teams/:id/plugins`) when it answered; else
 * (an older server) the workspace accounts whose "Who can use it" names the team, as Shared.
 */
export function teamPluginRows(teamId: string, team: TeamPlugins | undefined, plugins: readonly Plugin[]): TeamPluginRow[] {
  const byName = (a: TeamPluginRow, b: TeamPluginRow) => a.providerName.localeCompare(b.providerName);
  if (team) {
    return team.plugins
      .flatMap((plugin): TeamPluginRow[] => {
        const shared = plugin.mode === "shared";
        // A disconnected account isn't connected: the strip leaves it out, and a plugin whose accounts are all disconnected.
        const accounts = plugin.accounts.filter(isConnected);
        if (shared && plugin.accounts.length > 0 && accounts.length === 0) return [];
        const account = shared ? accounts[0] : undefined;
        const row: TeamPluginRow = {
          key: `${teamId}:${plugin.provider}`,
          provider: plugin.provider,
          providerName: plugin.providerName,
          group: plugin.group,
          mode: plugin.mode,
          accountId: shared ? (account?.id ?? null) : (plugin.yourStatus?.accountId ?? null),
          name: shared ? (account?.name ?? null) : (plugin.yourStatus?.name ?? null),
          handle: shared ? (account?.handle ?? null) : (plugin.yourStatus?.handle ?? null),
          accounts: shared ? accounts.map((one) => accountLabel(one)) : plugin.yourStatus?.accountId ? [accountLabel(plugin.yourStatus)] : [],
          needsYours: !shared && plugin.yourStatus?.status !== "connected" && plugin.yourStatus?.status !== "needs_reconnect",
          available: plugin.available,
        };
        return [row];
      })
      .sort(byName);
  }
  return plugins
    .filter((plugin) => plugin.kind === "account" && plugin.owner.kind === "workspace" && isConnected(plugin) && plugin.usedBy?.some((entry) => entry.teamId === teamId))
    .map(
      (plugin): TeamPluginRow => ({
        key: `${teamId}:${plugin.id}`,
        provider: plugin.provider,
        providerName: plugin.providerName,
        group: plugin.group,
        mode: "shared",
        accountId: plugin.id,
        name: plugin.name,
        handle: plugin.handle ?? null,
        accounts: [accountLabel(plugin)],
        needsYours: false,
        available: true,
      }),
    )
    .sort(byName);
}

/** The workspace's own plugins (accounts, GitHub, databases) and the person's own accounts. */
export function pluginOwners(plugins: readonly Plugin[], userId: string): { workspace: Plugin[]; yours: Plugin[] } {
  return {
    workspace: plugins.filter((plugin) => plugin.owner.kind === "workspace"),
    yours: plugins.filter((plugin) => plugin.owner.kind === "person" && plugin.owner.userId === userId),
  };
}

/** A plugin as the panel's strips draw it: its icon, by provider, and its accounts for the icon's tooltip. */
export interface StripPlugin {
  provider: string;
  providerName: string;
  group: Plugin["group"];
  /** Each person: everyone connects their own (the tooltip says so). */
  mode?: TeamPluginMode;
  /** Its accounts by name, the handle second ("Acme HubSpot · acme"). */
  accounts?: string[];
}

/**
 * "Acme HubSpot · acme": an account by its own name, its handle at the provider second. One name
 * alone when there is no handle or the two are the same (a database, an older server's account).
 */
export function accountLabel(account: { name?: string | null; handle?: string | null }): string {
  const name = account.name?.trim() || account.handle || "";
  const handle = account.handle?.trim();
  return handle && handle.toLowerCase() !== name.toLowerCase() ? `${name} · ${handle}` : name;
}

/** A strip icon's tooltip: "HubSpot: Acme HubSpot · acme, Acme leads · leads"; Each person says so, with the viewer's own. */
export function stripTitle(plugin: StripPlugin): string {
  const accounts = plugin.accounts?.filter(Boolean) ?? [];
  if (plugin.mode === "each_person") return [`${plugin.providerName}: each person's own`, accounts.length ? `yours is ${accounts.join(", ")}` : null].filter(Boolean).join("; ");
  return accounts.length ? `${plugin.providerName}: ${accounts.join(", ")}` : plugin.providerName;
}

/** A group row's tooltip: what the row is, then one line per plugin with its accounts by name. */
export function groupTitle(head: string, plugins: readonly StripPlugin[]): string {
  return [head, ...distinctPlugins(plugins).map(stripTitle)].join("\n");
}

/** How many icons a strip shows before "+N" (P16). */
export const STRIP_MAX = 6;

/** One plugin per provider, in the order given (a workspace with two HubSpot accounts shows HubSpot once, with both accounts). */
export function distinctPlugins(items: readonly StripPlugin[]): StripPlugin[] {
  const byProvider = new Map<string, StripPlugin>();
  for (const item of items) {
    const seen = byProvider.get(item.provider);
    if (!seen) byProvider.set(item.provider, item);
    else if (item.accounts?.length) byProvider.set(item.provider, { ...seen, accounts: [...(seen.accounts ?? []), ...item.accounts.filter((one) => !seen.accounts?.includes(one))] });
  }
  return [...byProvider.values()];
}

/** A row's strip: at most six icons, then "+N" for the rest. */
export function iconStrip(items: readonly StripPlugin[], max = STRIP_MAX): { shown: StripPlugin[]; more: number } {
  const plugins = distinctPlugins(items);
  return { shown: plugins.slice(0, max), more: Math.max(0, plugins.length - max) };
}

/** "Shared with everyone": the plugins connected for the whole workspace (its accounts, GitHub, databases), by provider name, with their accounts' names. */
export function sharedWithEveryone(plugins: readonly Plugin[]): StripPlugin[] {
  return distinctPlugins(
    plugins
      .filter((plugin) => plugin.owner.kind === "workspace" && isConnected(plugin))
      .map((plugin) => ({ provider: plugin.provider, providerName: plugin.providerName, group: plugin.group, accounts: [accountLabel(plugin)] }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName)),
  );
}

/** The team folders in the panel's order: General first, then by name. */
export function folderOrder<T extends { name: string; isGeneral?: boolean }>(teams: readonly T[]): T[] {
  return [...teams].sort((a, b) => Number(!!b.isGeneral) - Number(!!a.isGeneral) || a.name.localeCompare(b.name));
}

/** "7 / 2,575": a part of a whole, as the panel's counts say it; null until both are known. */
export function fraction(part: number | null | undefined, whole: number | null | undefined): string | null {
  if (part === null || part === undefined || whole === null || whole === undefined) return null;
  return `${part.toLocaleString("en-US")} / ${whole.toLocaleString("en-US")}`;
}
