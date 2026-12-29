/*
 * The apps there are (contracts/lookups.md, "5. Discover"): the marketplace's categories, which apps a
 * category and a search show, and the words on their cards and their pages. Plain functions, tested on
 * their own.
 */
import type { TagTone } from "@otterflo/ui/components/tag";
import { ruleWords } from "@otterflo/ui/lib/rule-words";
import type { EntryOffer } from "../home";
import { doesWords, matchesQuery } from "../home";
import type { CatalogEntry, ConnectedRow, MarketplaceCategory, PluginCatalog, PluginRequest, Rule } from "../types";

/** Every app, or those of one marketplace category. */
export type DiscoverCategory = "all" | MarketplaceCategory;

export const MARKETPLACE: ReadonlyArray<{ id: MarketplaceCategory; title: string }> = [
  { id: "communication", title: "Communication" },
  { id: "sales_crm", title: "Sales/CRM" },
  { id: "marketing", title: "Marketing" },
  { id: "projects_tasks", title: "Projects/Tasks" },
  { id: "files_documents", title: "Files/Documents" },
  { id: "customer_support", title: "Customer support" },
  { id: "payments", title: "Payments" },
  { id: "finance_accounting", title: "Finance/Accounting" },
  { id: "developer_tools", title: "Developer tools" },
  { id: "data_analytics", title: "Data/Analytics" },
  { id: "design", title: "Design" },
  { id: "hr_recruiting", title: "HR/Recruiting" },
  { id: "other", title: "Other" },
];

/** The lookups' categories by id (contracts/lookups.md, "Categories"), for "Pick it in Built-in Lookups › Lead gen". */
export const LOOKUP_CATEGORY_TITLES: Record<string, string> = {
  search_seo: "Search & SEO",
  social: "Social media",
  lead_gen: "Lead gen",
  news: "News",
  ecommerce: "E-commerce",
  travel: "Travel",
  finance: "Finance",
  jobs: "Job data",
  government: "Government data",
};

export function isDiscoverCategory(value: unknown): value is DiscoverCategory {
  return value === "all" || MARKETPLACE.some((category) => category.id === value);
}

export function categoryInfo(id: DiscoverCategory): { id: DiscoverCategory; title: string } {
  if (id === "all") return { id, title: "All categories" };
  return MARKETPLACE.find((category) => category.id === id) ?? { id, title: "Other" };
}

/** An entry's category: the API's, else Other. */
export const entryCategory = (entry: Pick<CatalogEntry, "category">): MarketplaceCategory => entry.category ?? "other";

/** The categories to pick from, with how many of these apps each has. One without any is left out, unless it is the one that shows. */
export function categoryRows(apps: readonly CatalogEntry[], shown: DiscoverCategory = "all"): Array<{ id: DiscoverCategory; title: string; count: number }> {
  const rows = MARKETPLACE.map((category) => ({ ...category, count: apps.filter((entry) => entryCategory(entry) === category.id).length }));
  return [{ ...categoryInfo("all"), count: apps.length }, ...rows.filter((row) => row.count > 0 || row.id === shown)];
}

export type DiscoverSort = "popular" | "name";

/** The apps of a category that a search finds, by its name, what it is or what it does: popular ones first, then connected ones, or by name. */
export function discoverApps(
  entries: readonly CatalogEntry[],
  options: { category: DiscoverCategory; query: string; sort: DiscoverSort; popular?: readonly string[] },
): CatalogEntry[] {
  const shown = entries.filter(
    (entry) =>
      (options.category === "all" || entryCategory(entry) === options.category) &&
      matchesQuery([entry.name, entry.provider, categoryInfo(entryCategory(entry)).title, appSummary(entry), doesWords(entry)], options.query),
  );
  const rank = (entry: CatalogEntry) => {
    const at = options.popular?.indexOf(entry.provider) ?? -1;
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...shown].sort((a, b) =>
    options.sort === "name"
      ? a.name.localeCompare(b.name, "en", { sensitivity: "base" })
      : rank(a) - rank(b) || Number(b.connected > 0) - Number(a.connected > 0) || Number(b.available) - Number(a.available) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
}

/** Popular in the workspace: the API's order, the entries it names. */
export function popularApps(catalog: Pick<PluginCatalog, "entries" | "popular"> | undefined): CatalogEntry[] {
  const entries = catalog?.entries ?? [];
  return (catalog?.popular ?? []).flatMap((provider) => entries.filter((entry) => entry.provider === provider));
}

/** What an app is, in a word or two, as its page says it. */
const SUMMARY: Record<string, string> = {
  gmail: "Email",
  imap: "Email",
  microsoft: "Email and calendar",
  slack: "Messaging",
  discord: "Messaging",
  "google-calendar": "Calendar",
  hubspot: "CRM and marketing",
  salesforce: "CRM",
  "google-contacts": "Contacts",
  linkedin: "Social",
  x: "Social",
  instagram: "Social",
  facebook: "Social",
  tiktok: "Social video",
  "tiktok-business": "Ads",
  youtube: "Video",
  reddit: "Communities",
  "meta-ads": "Ads",
  "google-ads": "Ads",
  hootsuite: "Social scheduling",
  "google-business": "Local listings",
  notion: "Docs and wikis",
  "google-drive": "Files",
  dropbox: "Files",
  linear: "Issues",
  jira: "Issues",
  asana: "Projects",
  zendesk: "Support",
  intercom: "Support",
  stripe: "Payments",
  shopify: "Store",
  quickbooks: "Accounting",
  xero: "Accounting",
  github: "Code",
  cloudflare: "DNS and hosting",
  postgres: "Database",
  "google-analytics": "Analytics",
  "search-console": "Search",
  "google-tag-manager": "Tags",
  bing: "Search",
  figma: "Design",
  greenhouse: "Recruiting",
};

export function appSummary(entry: Pick<CatalogEntry, "provider" | "category">): string {
  return SUMMARY[entry.provider] ?? categoryInfo(entryCategory(entry)).title;
}

/** "CRM and marketing · 6 tools", with More detail. */
export function toolsLine(entry: Pick<CatalogEntry, "provider" | "category" | "toolCount" | "counts">): string {
  const count = entry.toolCount ?? (entry.counts ? entry.counts.reads + entry.counts.changes : null);
  return count === null ? appSummary(entry) : `${appSummary(entry)} · ${count.toLocaleString("en-US")} ${count === 1 ? "tool" : "tools"}`;
}

/** "Sam" from "Sam Taylor". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

/** "Marketing", "Marketing and Studio", "Marketing, Studio and Sales". */
export function andList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** What stands at the right of an app's card. */
export interface CardState {
  /** How it is: "Connected", "Sign in again". */
  tag: { tone: TagTone; label: string } | null;
  /** The same in plain words, where nobody has to act on it: "Sam asked", "In review". */
  words: string | null;
  /** What this person can do about it right here. */
  action: "connect" | "ask" | null;
}

/** How an app stands in this workspace, and what this person can do about it. */
export function cardState(entry: Pick<CatalogEntry, "connected" | "requested" | "allowed">, row: Pick<ConnectedRow, "status"> | undefined, offer: EntryOffer): CardState {
  const tag = (tone: TagTone, label: string): CardState => ({ tag: { tone, label }, words: null, action: null });
  const isConnected = Boolean(row) || entry.connected > 0;
  const mine = Boolean(entry.requested?.mine);
  // The workspace's policy (contracts/plugins.md, "Workspace policy"): its accounts are paused, and nobody connects one.
  if (entry.allowed === false) return isConnected ? tag("gray", "Paused") : mine ? tag("gray", "Asked") : { tag: null, words: "Not allowed", action: offer.kind === "ask" ? "ask" : null };
  if (row?.status === "needs_attention") return tag("red", "Sign in again");
  if (isConnected) return tag("green", "Connected");
  if (mine) return tag("gray", "Asked");
  if (offer.kind === "connect" || offer.kind === "ask") return { tag: null, words: askedWords(entry.requested), action: offer.kind };
  return { tag: null, words: offer.kind === "none" ? offer.why : null, action: null };
}

/** "Sam asked", "3 people asked". */
function askedWords(requested: CatalogEntry["requested"]): string | null {
  if (!requested?.open) return null;
  const by = requested.by ?? [];
  if (requested.open === 1 && by[0]?.name) return `${firstName(by[0].name)} asked`;
  return requested.open === 1 ? "Asked for" : `${requested.open} people asked`;
}

/** "one shared account", "2 accounts", "9 people signed in". `accounts`: how many of the app's accounts are connected. */
export function connectedHow(row: ConnectedRow, accounts = 1): string {
  if (row.who.mode === "shared") return accounts > 1 ? `${accounts} accounts` : "one shared account";
  const n = row.who.signedIn;
  return `${n} ${n === 1 ? "person" : "people"} signed in`;
}

// What is connected -----------------------------------------------------------------------------------

/** "Answers Search social posts": the built-in lookups this app answers from. */
export function answersLine(row: Pick<ConnectedRow, "answers">): string | null {
  return row.answers.length ? `Answers ${andList(row.answers.map((answer) => answer.title))}` : null;
}

export function connectedMatches(row: ConnectedRow, query: string): boolean {
  return matchesQuery([row.providerName, row.provider, ...row.teams.map((team) => team.name), row.who.mode === "shared" ? row.who.account.name : null], query);
}

// An app's page ----------------------------------------------------------------------------------------------

/** How people connect it, in two lines. */
export function connectLines(page: { connect: { modes: readonly string[]; signIn: string } }, name: string): { who: string; signIn: string } {
  const who = page.connect.modes.includes("each_person") ? "One shared account, or each person signs in" : "One for the workspace";
  const signIn =
    page.connect.signIn === "provider"
      ? `Signs in on ${name}'s own page`
      : page.connect.signIn === "key"
        ? `Connects with a key from ${name}`
        : page.connect.signIn === "install"
          ? `Installs the ${name} app`
          : "Connects with a short form";
  return { who, signIn };
}

/** "Sam Taylor asked for HubSpot in Marketing". */
export function requestLine(request: Pick<PluginRequest, "requestedBy" | "providerName" | "team">): string {
  return `${request.requestedBy.name || "Someone"} asked for ${request.providerName}${request.team ? ` in ${request.team.name}` : ""}`;
}

/**
 * The rules a new account starts with, in a line: "Reads: Always allow. Changes: Ask first." A change that needs
 * nobody's yes still asks in the stricter modes until somebody picks its rule, so it says "Allow in Auto".
 */
export function startingRules(apis: { reads: { total: number; rule: Rule }; changes: { total: number; rule: Rule } } | undefined): string {
  if (!apis) return "Reads: Always allow. Changes: Ask first.";
  const says = (what: string, rule: Rule) => `${what}: ${ruleWords(rule).label}.`;
  return [apis.reads.total ? says("Reads", apis.reads.rule) : null, apis.changes.total ? says("Changes", apis.changes.rule === "allowed" ? "needs_approval" : apis.changes.rule) : null].filter(Boolean).join(" ");
}
