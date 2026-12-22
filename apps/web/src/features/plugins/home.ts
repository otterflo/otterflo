/*
 * The Plugins home (W142; contracts/plugins.md, "The home"): search, the catalog by group, what
 * each catalog card offers this person (Connect, Open, Link this server, Ask an admin), and the
 * words on "Agents asked for". Plain functions, tested on their own.
 */
import { at, type Target } from "@/lib/links";
import { connectAction, GROUPS, groupTitle, isLockedEntry, type Role } from "./format";
import { whoPart, wherePart } from "./lately";
import type { AskedProvider, CatalogEntry, CatalogReason, Plugin, PluginCatalog, PluginGroup } from "./types";

/** A group of the catalog, or every group. */
export type Category = PluginGroup | "all";

export function isCategory(value: unknown): value is PluginGroup {
  return typeof value === "string" && GROUPS.some((group) => group.id === value);
}

const words = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query is in one of the texts. */
export function matchesQuery(texts: ReadonlyArray<string | null | undefined>, query: string): boolean {
  const wanted = words(query);
  if (!wanted.length) return true;
  const haystack = texts.filter(Boolean).join(" ").toLowerCase();
  return wanted.every((word) => haystack.includes(word));
}

/** The words of what a provider's triggers listen for, so "email arrives" finds a mailbox. */
const TRIGGER_WORDS: Record<string, string> = {
  imap: "triggers email arrives reply",
  github: "triggers pull request comment check fails",
};

export function pluginMatches(plugin: Pick<Plugin, "name" | "handle" | "providerName" | "provider" | "group">, query: string): boolean {
  return matchesQuery([plugin.name, plugin.handle, plugin.providerName, plugin.provider, groupTitle(plugin.group), TRIGGER_WORDS[plugin.provider]], query);
}

export function entryMatches(entry: Pick<CatalogEntry, "name" | "provider" | "group" | "counts">, query: string): boolean {
  const reads = entry.counts?.reads ? "reads" : null;
  const changes = entry.counts?.changes ? "changes" : null;
  return matchesQuery([entry.name, entry.provider, groupTitle(entry.group), reads, changes, entry.counts?.triggers ? TRIGGER_WORDS[entry.provider] : null], query);
}

/**
 * The catalog in W120's group order, each group's entries together: one group when `category`
 * names it, and the entries the query finds.
 */
export function catalogEntries(entries: readonly CatalogEntry[], options: { category: Category; query: string }): CatalogEntry[] {
  return GROUPS.flatMap(({ id }) => {
    if (options.category !== "all" && options.category !== id) return [];
    return entries.filter((entry) => entry.group === id && entryMatches(entry, options.query));
  });
}

/** The side panel's Browse: every entry, then each group with entries, with how many. */
export function categoryCounts(entries: readonly CatalogEntry[]): { all: number; groups: Array<{ id: PluginGroup; title: string; count: number }> } {
  return {
    all: entries.length,
    groups: GROUPS.flatMap(({ id, title }) => {
      const count = entries.filter((entry) => entry.group === id).length;
      return count ? [{ id, title, count }] : [];
    }),
  };
}

/** What a catalog card offers this person. */
export type EntryOffer =
  | { kind: "connect" }
  /** GitHub, connected: its page. */
  | { kind: "open" }
  /** A server admin, while the server isn't linked: Settings › Otterflo Cloud. */
  | { kind: "link" }
  /** A member who can't connect it (Q5): an Inbox item for the owners and admins. */
  | { kind: "ask" }
  | { kind: "none"; why: string };

const REASONS: Partial<Record<CatalogReason, string>> = {
  in_review: "In review",
  github_not_set_up: "Not set up here",
  off: "Not on this server",
  not_linked: "Needs Otterflo Cloud",
  service_off: "Off in Otterflo Cloud",
  plan_limit: "Plan limit reached",
  cloud_unreachable: "Can’t reach Otterflo Cloud",
};

export function entryOffer(entry: CatalogEntry, role: Role, cloud: Pick<PluginCatalog["cloud"], "canLink"> | undefined): EntryOffer {
  if (entry.kind === "github" && entry.connected > 0) return { kind: "open" };
  if (connectAction(entry, role)) return { kind: "connect" };
  if (isLockedEntry(entry) && cloud?.canLink) return { kind: "link" };
  const member = role === "member";
  // GitHub and databases are the owners' and admins' to add; app accounts wait for the server's link.
  if (member && (entry.available || isLockedEntry(entry))) return { kind: "ask" };
  return { kind: "none", why: (entry.reason && REASONS[entry.reason]) ?? "Not available" };
}

/** "Asked 4×" */
export function askedCount(runs: number): string {
  return `Asked ${runs}×`;
}

/**
 * Where an agent asked, for the person: "Spring launch notes · Claude Code for Sam Taylor",
 * "COPV-2 New hero copy · Claude Code for you", "Routine · Weekly studio status · Otterflo". Null
 * when they can open none of the runs that asked.
 */
export function askedPlace(asked: Pick<AskedProvider, "latest">, viewerId: string): string | null {
  const latest = asked.latest;
  if (!latest) return null;
  const where = wherePart(latest.where);
  const who = latest.where?.kind === "routine" ? (latest.agent?.name ?? null) : whoPart({ agent: latest.agent, person: latest.person }, viewerId);
  return [where, who].filter(Boolean).join(" · ") || null;
}

/** A plugin's page in the Plugins activity: an account's, GitHub's or a database's. */
export function pluginTarget(plugin: Pick<Plugin, "kind" | "id" | "name" | "handle">): Target {
  if (plugin.kind === "github") return at.githubPlugin();
  if (plugin.kind === "database") return at.database({ id: plugin.id, name: plugin.name });
  return at.pluginAccount({ id: plugin.id, handle: plugin.handle ?? plugin.name });
}
