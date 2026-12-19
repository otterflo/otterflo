/*
 * Made-up Discover data for the component tests and the dev gallery (`/dev/discover`): the
 * catalog's answer with Discover's fields, an app's page, the Connected tab. Sample names only.
 */
import type { AppPage, CatalogEntry, ConnectedRow, PluginCatalog, PluginRequest } from "../types";
import type { LookupsSummary } from "./lookups-stub";
import { CONTRACT_CATEGORIES } from "./lookups-stub";

export const TEAM_IDS = {
  general: "00000000-0000-4000-8000-000000000001",
  engineering: "00000000-0000-4000-8000-000000000002",
  marketing: "00000000-0000-4000-8000-000000000003",
  studio: "00000000-0000-4000-8000-000000000004",
};

export const PEOPLE = {
  alex: { userId: "00000000-0000-4000-8000-0000000000a1", name: "Alex Morgan" },
  sam: { userId: "00000000-0000-4000-8000-0000000000a2", name: "Sam Taylor" },
  dana: { userId: "00000000-0000-4000-8000-0000000000a3", name: "Dana Brooks" },
};

const counts = (reads: number, changes: number) => ({ reads, changes, triggers: 0 });

const app = (provider: string, name: string, category: CatalogEntry["category"], tools: [number, number], extra: Partial<CatalogEntry> = {}): CatalogEntry => ({
  kind: "account",
  provider,
  name,
  group: "more",
  via: "cloud",
  available: true,
  reason: null,
  authMethods: ["oauth"],
  connected: 0,
  counts: counts(tools[0], tools[1]),
  category,
  toolCount: tools[0] + tools[1],
  canAnswer: [],
  requested: { open: 0, teams: [], mine: false, by: [] },
  ...extra,
});

export const ENTRIES: CatalogEntry[] = [
  app("imap", "Email (IMAP)", "communication", [5, 4], { via: "direct", group: "email", authMethods: ["credentials"], connected: 2 }),
  app("slack", "Slack", "communication", [90, 77], { connected: 1 }),
  app("google-calendar", "Google Calendar", "communication", [30, 17]),
  app("hubspot", "HubSpot", "sales_crm", [184, 171], {
    canAnswer: ["company_lookup", "person_lookup"],
    requested: { open: 1, teams: [{ teamId: TEAM_IDS.marketing, name: "Marketing" }], mine: false, by: [PEOPLE.sam] },
  }),
  app("salesforce", "Salesforce", "sales_crm", [120, 92]),
  app("hootsuite", "Hootsuite", "marketing", [20, 14], { connected: 1, canAnswer: ["social_profile", "social_posts", "social_search"] }),
  app("linear", "Linear", "projects_tasks", [30, 17], { connected: 4 }),
  app("jira", "Jira", "projects_tasks", [100, 67]),
  app("notion", "Notion", "files_documents", [40, 19], { group: "files_and_data", connected: 1 }),
  app("google-drive", "Google Drive", "files_documents", [60, 32], { connected: 6 }),
  app("zendesk", "Zendesk", "customer_support", [40, 24]),
  app("stripe", "Stripe", "payments", [90, 48], { connected: 1 }),
  app("quickbooks", "QuickBooks", "finance_accounting", [60, 36]),
  { ...app("github", "GitHub", "developer_tools", [4, 8]), kind: "github", via: "cloud", group: "dev_and_chat", authMethods: ["install"] },
  { ...app("postgres", "Postgres", "data_analytics", [3, 0]), kind: "database", via: "direct", group: "files_and_data", authMethods: ["credentials"] },
  app("figma", "Figma", "design", [20, 11]),
  app("greenhouse", "Greenhouse", "hr_recruiting", [25, 10], { available: false, reason: "in_review" }),
];

export const CATALOG: PluginCatalog = {
  cloud: { mode: "hosted", ready: true, canLink: false },
  entries: ENTRIES,
  categories: [{ id: "lookups", title: "Built-in Lookups", count: 50 }],
  popular: ["imap", "slack", "hubspot", "notion", "linear", "google-drive"],
};

const row = (provider: string, providerName: string, extra: Partial<ConnectedRow>): ConnectedRow => ({
  provider,
  providerName,
  kind: "account",
  who: { mode: "shared", account: { accountId: `acct-${provider}`, name: "Acme", ownerName: PEOPLE.dana.name } },
  teams: [],
  allTeams: true,
  weekCalls: 0,
  status: "connected",
  answers: [],
  accountIds: [`acct-${provider}`],
  ...extra,
});

export const CONNECTED: ConnectedRow[] = [
  row("google-drive", "Google Drive", {
    who: { mode: "each_person", signedIn: 6, needSignIn: 3 },
    teams: [
      { teamId: TEAM_IDS.engineering, name: "Engineering" },
      { teamId: TEAM_IDS.studio, name: "Studio" },
    ],
    allTeams: false,
    weekCalls: 41,
    status: "needs_attention",
  }),
  row("imap", "Email (IMAP)", { who: { mode: "each_person", signedIn: 9, needSignIn: 0 }, weekCalls: 214 }),
  row("slack", "Slack", { who: { mode: "shared", account: { accountId: "acct-slack", name: "Acme workspace", ownerName: null } }, weekCalls: 96 }),
  row("linear", "Linear", { who: { mode: "each_person", signedIn: 4, needSignIn: 0 }, teams: [{ teamId: TEAM_IDS.engineering, name: "Engineering" }], allTeams: false, weekCalls: 57 }),
  row("notion", "Notion", { teams: [{ teamId: TEAM_IDS.studio, name: "Studio" }], allTeams: false, weekCalls: 18 }),
  row("hootsuite", "Hootsuite", { weekCalls: 12, answers: [{ lookup: "social_search", title: "Search social posts" }] }),
  row("stripe", "Stripe", {
    who: { mode: "shared", account: { accountId: "acct-stripe", name: "Acme", ownerName: PEOPLE.alex.name } },
    teams: [{ teamId: TEAM_IDS.studio, name: "Studio" }],
    allTeams: false,
    status: "unused",
  }),
];

export const HUBSPOT_REQUEST: PluginRequest = {
  id: "00000000-0000-4000-8000-0000000000f1",
  provider: "hubspot",
  providerName: "HubSpot",
  group: "more",
  requestedBy: PEOPLE.sam,
  createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  connectedAt: null,
  doneAt: null,
  team: { teamId: TEAM_IDS.marketing, name: "Marketing" },
  reason: "So the weekly report agent can pull deal stages and campaign results.",
  declinedAt: null,
  declinedBy: null,
};

export const HUBSPOT_PAGE: AppPage = {
  entry: ENTRIES.find((entry) => entry.provider === "hubspot")!,
  summary: "CRM and marketing",
  madeBy: "HubSpot",
  connect: { modes: ["shared", "each_person"], signIn: "provider" },
  apis: {
    reads: {
      total: 184,
      rule: "allowed",
      items: [
        { api: "hubspot.contacts.search", title: "Find contacts and companies", rule: "allowed" },
        { api: "hubspot.deals.list", title: "Read deals and pipeline stages", rule: "allowed" },
        { api: "hubspot.campaigns.results", title: "Read campaign and email results", rule: "allowed" },
        { api: "hubspot.lists.read", title: "Read lists", rule: "allowed" },
      ],
    },
    changes: {
      total: 171,
      rule: "ask",
      items: [
        { api: "hubspot.contacts.update", title: "Create and update contacts", rule: "ask" },
        { api: "hubspot.deals.move", title: "Move a deal to another stage", rule: "ask" },
        { api: "hubspot.emails.send", title: "Send a marketing email", rule: "off" },
        { api: "hubspot.lists.update", title: "Change lists", rule: "ask" },
      ],
    },
  },
  canAnswer: [
    { lookup: "company_lookup", title: "Look up a company", category: "lead_gen" },
    { lookup: "person_lookup", title: "Look up a person", category: "lead_gen" },
  ],
  requests: [HUBSPOT_REQUEST],
  connectedSummary: null,
};

export const LOOKUPS: LookupsSummary = {
  backend: { kind: "cloud", ready: true, reason: null, canLink: false },
  categories: CONTRACT_CATEGORIES.map((category) =>
    category.id === "travel" ? { ...category, status: "off" as const, offBy: { userId: PEOPLE.alex.userId, name: PEOPLE.alex.name } } : category,
  ),
  lookups: [],
  canManage: true,
};

export const TEAMS = [
  { id: TEAM_IDS.general, name: "General", isGeneral: true },
  { id: TEAM_IDS.engineering, name: "Engineering", isGeneral: false },
  { id: TEAM_IDS.marketing, name: "Marketing", isGeneral: false },
  { id: TEAM_IDS.studio, name: "Studio", isGeneral: false },
].map((team) => ({ ...team, key: team.name.slice(0, 3).toUpperCase(), color: "indigo", icon: "home", rootId: `root-${team.id}`, memberCount: 4, isMember: team.name !== "Marketing" }));
