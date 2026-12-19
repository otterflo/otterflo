import type { Plugin, TeamPluginMode, TeamPlugins } from "./types";

/*
 * Plugins' side panel (2026-12-08): each teamspace's plugins, as its page lists them (Shared: the
 * workspace accounts it uses; Each person: everyone's own), then the workspace's own accounts, then
 * the person's own ("Yours"). Plain, for the tests.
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
  /** Each person: the person hasn't connected theirs (a click starts connecting it). */
  needsYours: boolean;
  /** Not on this server now: gray. */
  available: boolean;
}

/**
 * A teamspace's plugins: what its page reads (`GET …/teams/:id/plugins`) when it answered; else
 * (an older server) the workspace accounts whose "Who can use it" names the team, as Shared.
 */
export function teamPluginRows(teamId: string, team: TeamPlugins | undefined, plugins: readonly Plugin[]): TeamPluginRow[] {
  const byName = (a: TeamPluginRow, b: TeamPluginRow) => a.providerName.localeCompare(b.providerName);
  if (team) {
    return team.plugins
      .map((plugin): TeamPluginRow => {
        const shared = plugin.mode === "shared";
        const account = shared ? plugin.accounts[0] : undefined;
        return {
          key: `${teamId}:${plugin.provider}`,
          provider: plugin.provider,
          providerName: plugin.providerName,
          group: plugin.group,
          mode: plugin.mode,
          accountId: shared ? (account?.id ?? null) : (plugin.yourStatus?.accountId ?? null),
          name: shared ? (account?.name ?? null) : (plugin.yourStatus?.name ?? null),
          handle: shared ? (account?.handle ?? null) : (plugin.yourStatus?.handle ?? null),
          needsYours: !shared && plugin.yourStatus?.status !== "connected" && plugin.yourStatus?.status !== "needs_reconnect",
          available: plugin.available,
        };
      })
      .sort(byName);
  }
  return plugins
    .filter((plugin) => plugin.kind === "account" && plugin.owner.kind === "workspace" && plugin.usedBy?.some((entry) => entry.teamId === teamId))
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
