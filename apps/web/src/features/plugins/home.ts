/*
 * What an app offers this person (Connect, Open, Link this server, Ask an admin), how a search finds
 * apps and accounts, and where an agent asked for one. Plain functions, tested on their own.
 */
import { connectAction, groupTitle, isLockedEntry, type Role } from "./format";
import { whoPart, wherePart } from "./lately";
import type { AskedProvider, CatalogEntry, CatalogReason, Plugin, PluginCatalog } from "./types";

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

/** What an app does, for a search by it: it reads, it changes things, or something in it starts a routine. */
export function doesWords(entry: Pick<CatalogEntry, "provider" | "counts">): string {
  const { counts } = entry;
  return [counts?.reads ? "reads" : null, counts?.changes ? "changes" : null, counts?.triggers ? TRIGGER_WORDS[entry.provider] : null].filter(Boolean).join(" ");
}

export function pluginMatches(plugin: Pick<Plugin, "name" | "handle" | "providerName" | "provider" | "group">, query: string): boolean {
  return matchesQuery([plugin.name, plugin.handle, plugin.providerName, plugin.provider, groupTitle(plugin.group), TRIGGER_WORDS[plugin.provider]], query);
}

/** What a catalog card offers this person. */
export type EntryOffer =
  | { kind: "connect" }
  /** GitHub, connected: its page. */
  | { kind: "open" }
  /** A server admin, while the server isn't linked: Settings › Otterflo Cloud. */
  | { kind: "link" }
  /** A member who can't connect it: an Inbox item for the owners and admins. */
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
  // The workspace doesn't allow it (contracts/plugins.md, "Workspace policy"): an owner or admin allows it first.
  if (entry.allowed === false && entry.kind === "account") return role === "member" ? { kind: "ask" } : { kind: "none", why: "Not allowed" };
  if (connectAction(entry, role)) return { kind: "connect" };
  if (isLockedEntry(entry) && cloud?.canLink) return { kind: "link" };
  const member = role === "member";
  // GitHub and databases are the owners' and admins' to add; app accounts wait for the server's link.
  if (member && (entry.available || isLockedEntry(entry))) return { kind: "ask" };
  return { kind: "none", why: (entry.reason && REASONS[entry.reason]) ?? "Not available" };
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
