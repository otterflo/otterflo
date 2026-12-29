import type { Plugin } from "../types";

/**
 * The accounts of an app that have a page for this person, connected or signed out: the workspace's first,
 * then their own, by name. Somebody else's own has none: its rules are theirs alone to see.
 */
export function rulesAccounts(plugins: readonly Plugin[], provider: string, viewerId: string): Plugin[] {
  const rank = (plugin: Plugin) => (plugin.owner.kind === "workspace" ? 0 : plugin.owner.userId === viewerId ? 1 : 2);
  return plugins
    .filter((plugin) => plugin.kind === "account" && plugin.provider === provider && plugin.status !== "disconnected" && plugin.rules !== null)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
