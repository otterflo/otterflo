import type { Plugin, TeamPluginMode } from "./types";

/*
 * Plugins as logos in one line, one for each app, with the accounts behind each: the team folders' boxes
 * in the side panel. Plain, for the tests.
 */

/**
 * Whether a plugin counts as connected: a disconnected account doesn't. One that has to sign in again does,
 * and says so.
 */
export function isConnected(plugin: { status?: string | null }): boolean {
  return plugin.status !== "disconnected";
}

/** A plugin as a line of logos draws it: its logo, by provider, and the accounts behind it. */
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

/** What a logo stands for: "HubSpot: Acme HubSpot · acme, Acme leads · leads"; Each person says so, with the viewer's own. */
export function stripTitle(plugin: StripPlugin): string {
  const accounts = plugin.accounts?.filter(Boolean) ?? [];
  if (plugin.mode === "each_person") return [`${plugin.providerName}: each person's own`, accounts.length ? `yours is ${accounts.join(", ")}` : null].filter(Boolean).join("; ");
  return accounts.length ? `${plugin.providerName}: ${accounts.join(", ")}` : plugin.providerName;
}

/** How many logos a line shows before "+N". */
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

/** At most six logos, then "+N" for the rest. */
export function iconStrip(items: readonly StripPlugin[], max = STRIP_MAX): { shown: StripPlugin[]; more: number } {
  const plugins = distinctPlugins(items);
  return { shown: plugins.slice(0, max), more: Math.max(0, plugins.length - max) };
}
