/*
 * Discover (P12 to P15; contracts/lookups.md, "5. Discover"): the marketplace's categories with
 * their icons, which apps a category and a search show, and the words on cards, the app page and
 * the Connected tab. Plain functions, tested on their own.
 */
import { matchesQuery } from "../home";
import type { CatalogEntry, ConnectedRow, MarketplaceCategory, PluginCatalog, PluginRequest, Rule } from "../types";

/** A Discover category: every app, the built-in lookups, or one marketplace category. */
export type DiscoverCategory = "all" | "lookups" | MarketplaceCategory;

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

export const ALL_APPS = { id: "all" as const, title: "All apps" };
export const BUILT_IN_LOOKUPS = { id: "lookups" as const, title: "Built-in Lookups" };

/** How many built-in lookups there are, until the catalog says (contracts/lookups.md, "The 50 lookups"). */
export const LOOKUP_COUNT = 50;

/** The lookups' categories by id (contracts/lookups.md, "Categories"): P13's "Pick it in Lookups › Lead gen". */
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
  return value === "all" || value === "lookups" || MARKETPLACE.some((category) => category.id === value);
}

export function categoryInfo(id: DiscoverCategory): { id: DiscoverCategory; title: string } {
  if (id === "all") return ALL_APPS;
  if (id === "lookups") return BUILT_IN_LOOKUPS;
  return MARKETPLACE.find((category) => category.id === id) ?? { id, title: "Other" };
}

/** An entry's category: the API's, else Other (a server older than Discover). */
export const entryCategory = (entry: Pick<CatalogEntry, "category">): MarketplaceCategory => entry.category ?? "other";

/**
 * The category list (P12): All apps, Built-in Lookups, then each category in the marketplace's
 * order with its count. Other shows only when something is in it.
 */
export function categoryRows(catalog: Pick<PluginCatalog, "entries" | "categories"> | undefined): Array<{ id: DiscoverCategory; title: string; count: number }> {
  const entries = catalog?.entries ?? [];
  const lookups = catalog?.categories?.find((category) => category.id === "lookups")?.count ?? LOOKUP_COUNT;
  const rows = MARKETPLACE.map((category) => ({ ...category, count: entries.filter((entry) => entryCategory(entry) === category.id).length })).filter(
    (category) => category.id !== "other" || category.count > 0,
  );
  return [{ ...ALL_APPS, count: entries.length }, { ...BUILT_IN_LOOKUPS, count: lookups }, ...rows];
}

export type DiscoverSort = "popular" | "name";

/** What "All apps" shows: one category's, the search's, by Popular (popular first, then connected, then name) or by name. */
export function discoverApps(
  entries: readonly CatalogEntry[],
  options: { category: DiscoverCategory; query: string; sort: DiscoverSort; popular?: readonly string[] },
): CatalogEntry[] {
  const shown = entries.filter(
    (entry) =>
      (options.category === "all" || options.category === "lookups" || entryCategory(entry) === options.category) &&
      matchesQuery([entry.name, entry.provider, categoryInfo(entryCategory(entry)).title, appSummary(entry)], options.query),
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

/** The card's line under the name: what it is, then how many tools. "CRM · 355 tools". */
const SUMMARY: Record<string, string> = {
  gmail: "Email",
  imap: "Email",
  microsoft: "Email and calendar",
  slack: "Messaging",
  discord: "Messaging",
  "google-calendar": "Calendar",
  hubspot: "CRM",
  salesforce: "CRM",
  notion: "Docs and wikis",
  "google-drive": "Files",
  dropbox: "Files",
  linear: "Issues",
  jira: "Issues",
  asana: "Projects",
  github: "Code",
  postgres: "Database",
  stripe: "Payments",
  shopify: "Store",
  quickbooks: "Accounting",
  xero: "Accounting",
  zendesk: "Support",
  intercom: "Support",
  figma: "Design",
  greenhouse: "Recruiting",
};

export function appSummary(entry: Pick<CatalogEntry, "provider" | "category">): string {
  return SUMMARY[entry.provider] ?? categoryInfo(entryCategory(entry)).title;
}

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

export type CardStatus = { tone: "success" | "warning" | "muted"; label: string; detail: string | null } | null;

/**
 * A card's status (P12): Connected with how people sign in, a request with who asked and for which
 * folder, or nothing.
 */
export function cardStatus(entry: Pick<CatalogEntry, "connected" | "requested" | "available" | "allowed">, row: ConnectedRow | undefined): CardStatus {
  // The workspace doesn't allow it (contracts/plugins.md, "Workspace policy"): its accounts are paused.
  if (entry.allowed === false && (row || entry.connected > 0)) return { tone: "muted", label: "Paused", detail: "not allowed in this workspace" };
  if (entry.allowed === false && !entry.requested?.open) return { tone: "muted", label: "Not allowed", detail: null };
  if (row || entry.connected > 0) {
    if (!row) return { tone: "success", label: "Connected", detail: null };
    if (row.status === "needs_attention") return { tone: "warning", label: "Needs attention", detail: connectedHow(row, entry.connected) };
    return { tone: "success", label: "Connected", detail: connectedHow(row, entry.connected) };
  }
  const requested = entry.requested;
  if (requested && requested.open > 0) {
    const requester = requested.by?.[0]?.name;
    const who = requested.mine ? "you" : requester ? firstName(requester) : null;
    const label = who ? `Requested by ${who}` : requested.open === 1 ? "Requested" : `Requested ${requested.open}×`;
    const teams = requested.teams.map((team) => team.name);
    return { tone: "warning", label, detail: teams.length ? `for ${andList(teams)}` : null };
  }
  return null;
}

/** "one shared account", "2 accounts", "9 people signed in". `accounts`: how many of the app's accounts are connected. */
export function connectedHow(row: ConnectedRow, accounts = 1): string {
  if (row.who.mode === "shared") return accounts > 1 ? `${accounts} accounts` : "one shared account";
  const n = row.who.signedIn;
  return `${n} ${n === 1 ? "person" : "people"} signed in`;
}

// The Connected tab (P15) ------------------------------------------------------------------------------

/** "Each person · 6 signed in", "Shared · Dana's account". */
export function whoSignsIn(row: ConnectedRow): { mode: string; detail: string } {
  if (row.who.mode === "each_person") return { mode: "Each person", detail: `${row.who.signedIn} signed in` };
  const owner = row.who.account.ownerName;
  return { mode: "Shared", detail: owner ? `${firstName(owner)}'s account` : row.who.account.name };
}

/** "All folders", "Engineering, Studio", or "None yet". */
export function teamFoldersLine(row: Pick<ConnectedRow, "teams" | "allTeams">): string {
  if (row.allTeams) return "All folders";
  return row.teams.length ? row.teams.map((team) => team.name).join(", ") : "None yet";
}

/** "41 calls", "1 call", "None". */
export function weekCallsLine(calls: number): string {
  return calls === 0 ? "None" : `${calls.toLocaleString("en-US")} ${calls === 1 ? "call" : "calls"}`;
}

export type RowAction = "remind" | "remove" | "reconnect" | null;

/** The status column's words and its inline action: Remind people, Remove an unused shared account, Reconnect a shared one. */
export function rowStatus(row: ConnectedRow, canManage: boolean): { tone: "success" | "warning" | "muted"; text: string; action: RowAction } {
  if (row.status === "needs_attention") {
    if (row.who.mode === "each_person") {
      const n = row.who.needSignIn;
      return { tone: "warning", text: `${n} ${n === 1 ? "needs" : "need"} to sign in again`, action: canManage && n > 0 ? "remind" : null };
    }
    return { tone: "warning", text: row.kind === "database" ? "Can't reach it" : row.kind === "github" ? "Suspended on GitHub" : "Needs to sign in again", action: row.kind === "account" || !row.kind ? "reconnect" : null };
  }
  if (row.status === "unused") return { tone: "muted", text: "Unused for 30 days", action: canManage && row.who.mode === "shared" && (row.kind ?? "account") === "account" ? "remove" : null };
  return { tone: "success", text: "Connected", action: null };
}

/** The row's sub-line under the app: "Answers Search social posts". */
export function answersLine(row: Pick<ConnectedRow, "answers">): string | null {
  return row.answers.length ? `Answers ${andList(row.answers.map((answer) => answer.title))}` : null;
}

export function connectedMatches(row: ConnectedRow, query: string): boolean {
  return matchesQuery([row.providerName, row.provider, ...row.teams.map((team) => team.name), row.who.mode === "shared" ? row.who.account.name : null], query);
}

// An app's page (P13) ------------------------------------------------------------------------------------

export function ruleChip(rule: Rule): { label: string; tone: "success" | "warning" | "muted" } {
  if (rule === "allowed") return { label: "Allowed", tone: "success" };
  if (rule === "needs_approval") return { label: "Needs approval", tone: "warning" };
  if (rule === "ask") return { label: "Ask first", tone: "warning" };
  return { label: "Off", tone: "muted" };
}

/** "184 tools · run on their own by default", "171 tools · ask a person first by default". */
export function groupLine(total: number, rule: Rule): string {
  const tools = `${total.toLocaleString("en-US")} ${total === 1 ? "tool" : "tools"}`;
  const how =
    rule === "allowed"
      ? "run on their own by default"
      : rule === "needs_approval"
        ? "need approval outside Auto by default"
        : rule === "ask"
          ? "ask a person first by default"
          : "off by default";
  return `${tools} · ${how}`;
}

/** P13's header line: "CRM and marketing · 355 tools · works in chats, agents and routines". */
export function appHeaderLine(summary: string, toolCount: number | null | undefined): string {
  return [summary, toolCount == null ? null : `${toolCount.toLocaleString("en-US")} ${toolCount === 1 ? "tool" : "tools"}`, "works in chats, agents and routines"].filter(Boolean).join(" · ");
}

/** P13's How people connect, in two lines. */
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

/** The connect dialog's rule chips (P14): reads, changes, and each change off by default. */
export function ruleChips(apis: { reads: { total: number; rule: Rule }; changes: { total: number; rule: Rule; items: ReadonlyArray<{ title: string; rule: Rule }> } } | undefined): Array<{ label: string; tone: "success" | "warning" | "muted" }> {
  if (!apis) return [];
  const chips: Array<{ label: string; tone: "success" | "warning" | "muted" }> = [];
  const words: Record<Rule, string> = { allowed: "allowed", needs_approval: "need approval", ask: "ask first", off: "off" };
  if (apis.reads.total) chips.push({ label: `Reads ${words[apis.reads.rule]}`, tone: ruleChip(apis.reads.rule).tone });
  if (apis.changes.total) chips.push({ label: `Changes ${words[apis.changes.rule]}`, tone: ruleChip(apis.changes.rule).tone });
  if (apis.changes.rule !== "off") {
    for (const item of apis.changes.items.filter((candidate) => candidate.rule === "off").slice(0, 2)) chips.push({ label: `${item.title} off`, tone: "muted" });
  }
  return chips;
}
