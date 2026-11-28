// Sample plugins for the tests (contracts/plugins.md), with Acme's sample people and teams.
import type { Account, CatalogEntry, Plugin, PluginAction, PluginApproval, PluginCatalog, PrimaryApiLink } from "../types";

export const ME = { id: "u-alex", name: "Alex Morgan" };

export const TEAMS = {
  support: { id: "t-support", name: "Support" },
  sales: { id: "t-sales", name: "Sales" },
  marketing: { id: "t-marketing", name: "Marketing" },
  development: { id: "t-dev", name: "Development" },
};

const base = {
  status: "connected" as const,
  statusMessage: null,
  via: "primaryapi" as const,
  createdBy: { userId: "u-dana", name: "Dana Brooks" },
  createdAt: "2026-11-20T10:00:00Z",
  lastUsedAt: null,
};

export const ALEX_GMAIL: Plugin = {
  ...base,
  kind: "account",
  id: "acc-alex",
  provider: "gmail",
  providerName: "Gmail",
  group: "email",
  name: "alex@acme.example",
  owner: { kind: "person", userId: ME.id, name: ME.name },
  usedBy: null,
  rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
  detail: { accountKind: "mailbox" },
};

export const HELLO_GMAIL: Plugin = {
  ...base,
  kind: "account",
  id: "acc-hello",
  provider: "gmail",
  providerName: "Gmail",
  group: "email",
  name: "hello@acme.example",
  owner: { kind: "workspace" },
  usedBy: [
    { teamId: TEAMS.support.id, name: "Support", folder: null },
    { teamId: TEAMS.sales.id, name: "Sales", folder: "/Sales/Leads" },
  ],
  rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
  detail: { accountKind: "mailbox" },
};

export const GITHUB: Plugin = {
  ...base,
  kind: "github",
  id: "gh-1",
  provider: "github",
  providerName: "GitHub",
  group: "dev_and_chat",
  name: "github.com/acme",
  owner: { kind: "workspace" },
  usedBy: null,
  rules: { reads: "allowed", changes: { ability: "push", label: "pushing", rule: "ask" }, readOnly: false },
  detail: { repos: 4, mounted: 3 },
  via: "direct",
};

export const LINKEDIN: Plugin = {
  ...base,
  kind: "account",
  id: "acc-linkedin",
  provider: "linkedin",
  providerName: "LinkedIn",
  group: "social",
  name: "Acme",
  owner: { kind: "workspace" },
  usedBy: [{ teamId: TEAMS.marketing.id, name: "Marketing", folder: null }],
  rules: { reads: "allowed", changes: { ability: "post", label: "posting", rule: "ask" }, readOnly: false },
  detail: { accountKind: "page" },
};

export const POSTGRES: Plugin = {
  ...base,
  kind: "database",
  id: "db-1",
  provider: "postgres",
  providerName: "Postgres",
  group: "files_and_data",
  name: "prod database",
  owner: { kind: "workspace" },
  usedBy: [{ teamId: TEAMS.support.id, name: "Customer data", folder: null }],
  status: "ready",
  rules: { reads: "allowed", changes: null, readOnly: true },
  detail: { tables: 12, runner: { id: "r1", name: "Alex’s Mac" } },
  via: "direct",
};

export const PLUGINS: Plugin[] = [ALEX_GMAIL, HELLO_GMAIL, GITHUB, LINKEDIN, POSTGRES];

const entry = (provider: string, name: string, group: CatalogEntry["group"], extra: Partial<CatalogEntry> = {}): CatalogEntry => ({
  kind: "account",
  provider,
  name,
  group,
  via: "primaryapi",
  available: true,
  reason: null,
  authMethods: ["oauth"],
  connected: 0,
  ...extra,
});

export const CATALOG: PluginCatalog = {
  primaryapi: { mode: "deployment", ready: true },
  entries: [
    entry("gmail", "Gmail", "email", { connected: 2 }),
    entry("microsoft", "Microsoft email", "email"),
    entry("imap", "IMAP email", "email", { via: "direct", authMethods: ["credentials"] }),
    entry("github", "GitHub", "dev_and_chat", { kind: "github", via: "direct", authMethods: ["install"], connected: 1 }),
    entry("discord", "Discord", "dev_and_chat"),
    entry("linkedin", "LinkedIn", "social", { connected: 1 }),
    entry("instagram", "Instagram", "social"),
    entry("meta-ads", "Meta Ads", "ads"),
    entry("google-ads", "Google Ads", "ads"),
    entry("stripe-keys", "Stripe (key)", "commerce", { authMethods: ["api_key"] }),
    entry("postgres", "Postgres", "files_and_data", { kind: "database", via: "direct", authMethods: ["credentials"], connected: 1 }),
    entry("google-calendar", "Google Calendar", "more"),
  ],
};

export const HELLO_ACCOUNT: Account = {
  ...(HELLO_GMAIL as Plugin & { kind: "account" }),
  kind: "account",
  handle: "hello@acme.example",
  accountKind: "mailbox",
  lastUsedAt: "2026-11-28T11:56:00Z",
  abilities: [
    { id: "read", label: "Read email and attachments", effect: "read", rule: "allowed", default: "allowed", takes: ["allowed", "ask", "off"], apis: 5 },
    { id: "draft", label: "Write drafts", effect: "write", rule: "allowed", default: "ask", takes: ["allowed", "ask", "off"], apis: 1 },
    { id: "send", label: "Send email and replies", effect: "write", rule: "ask", default: "ask", takes: ["allowed", "ask", "off"], apis: 3 },
    { id: "organize", label: "Archive, label and move", effect: "write", rule: "ask", default: "ask", takes: ["allowed", "ask", "off"], apis: 2 },
    { id: "delete", label: "Delete email", effect: "write", rule: "off", default: "ask", takes: ["allowed", "ask", "off"], apis: 1 },
  ],
  canManage: true,
  cantSee: [
    { teamId: TEAMS.marketing.id, name: "Marketing" },
    { teamId: TEAMS.development.id, name: "Development" },
  ],
  routinesUsing: [
    { id: "rt1", name: "Sort the support inbox", owner: { userId: "u-sam", name: "Sam Taylor" } },
    { id: "rt2", name: "Tidy the inbox on Fridays", owner: { userId: "u-dana", name: "Dana Brooks" } },
  ],
  connectedAt: "2026-11-20T10:00:00Z",
  mail: null,
};

export const ACTIONS: PluginAction[] = [
  {
    id: "x1",
    summary: "Sent a reply to riley@northwind.example",
    api: "gmail.reply",
    ability: "send",
    writes: true,
    agent: { id: "claude-code", name: "Claude Code" },
    person: { userId: "u-sam", name: "Sam Taylor" },
    where: { kind: "task", taskId: "SUP-41", title: "Refund question" },
    outcome: "allowed",
    decidedBy: { userId: "u-sam", name: "Sam Taylor" },
    waitingFor: null,
    approvalId: "ap1",
    runId: "r1",
    credits: 1,
    at: "2026-11-28T11:56:00Z",
  },
  {
    id: "x2",
    summary: "Read 14 new emails",
    api: "gmail.search",
    ability: "read",
    writes: false,
    agent: { id: "otterflo", name: "Otterflo agent" },
    person: { userId: "u-sam", name: "Sam Taylor" },
    where: { kind: "routine", routineId: "rt1", name: "Sort the support inbox" },
    outcome: "ran",
    decidedBy: null,
    waitingFor: null,
    approvalId: null,
    runId: "r2",
    credits: 1,
    at: "2026-11-28T11:48:00Z",
  },
];

export const LINK_NONE: PrimaryApiLink = {
  mode: "workspace",
  status: "none",
  host: "otterflo.acme.example",
  key: null,
  account: null,
  apps: null,
  redirectBase: "https://otterflo.acme.example/oauth",
  links: { dashboard: "https://primaryapi.example/dashboard", keys: "https://primaryapi.example/keys", topUp: "https://primaryapi.example/billing", addApp: "https://primaryapi.example/apps" },
};

export const LINK_CONNECTED: PrimaryApiLink = {
  ...LINK_NONE,
  status: "connected",
  key: { last4: "8f2c", addedBy: { userId: ME.id, name: ME.name }, addedAt: "2026-11-27T09:00:00Z" },
  account: { workspaceName: "Acme", plan: { name: "Pro", interval: "monthly" }, balance: { credits: 48200 }, usedThisMonth: { credits: 6940 } },
  apps: [
    { provider: "github", providerName: "GitHub", app: "yours", name: "Acme Agents" },
    { provider: "slack", providerName: "Slack", app: "draft", name: "Acme Agents" },
    { provider: "google-calendar", providerName: "Google", app: "managed", name: null },
    { provider: "gmail", providerName: "Gmail", app: "managed", name: null },
    { provider: "linkedin", providerName: "LinkedIn", app: "managed", name: null },
  ],
};

const BODY = (name: string) => `Hi ${name}, thanks for trying Acme this week. Want 15 minutes on Thursday?\n\nDana Brooks, Acme`;

export const EMAIL_CARD: PluginApproval = {
  account: { id: "acc-hello", provider: "gmail", providerName: "Gmail", name: "hello@acme.example", owner: { kind: "workspace" } },
  api: { sku: "gmail.send", title: "Send email" },
  ability: { id: "send", label: "Send email and replies" },
  items: 3,
  preview: {
    kind: "email",
    to: ["riley@northwind.example", "jamie@brightside.example", "morgan@harbor.example"],
    cc: [],
    bcc: [],
    subject: "Your Acme trial: a quick setup call?",
    body: BODY("Riley"),
    attachments: [],
    messages: 3,
    paths: { to: "to", subject: "subject", body: "text" },
  },
  rule: { label: "sending email asks a person", source: "account" },
  notes: ["3 separate emails", "first names filled in"],
  editable: true,
  waitsUntil: "2026-11-29T12:00:00Z",
};

export const EMAIL_INPUT = {
  api: "gmail.send",
  inputs: [
    { to: ["riley@northwind.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Riley") },
    { to: ["jamie@brightside.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Jamie") },
    { to: ["morgan@harbor.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Morgan") },
  ],
};

export const POST_CARD: PluginApproval = {
  account: { id: "acc-linkedin", provider: "linkedin", providerName: "LinkedIn", name: "Acme company page", owner: { kind: "workspace" } },
  api: { sku: "linkedin.post", title: "Post" },
  ability: { id: "post", label: "Post and reply as Acme" },
  items: 1,
  preview: {
    kind: "post",
    as: "Acme",
    text: "Checkout is twice as fast this month.",
    media: [{ kind: "image", name: "november-release.png", url: "https://api.otterflo.example/media/1" }],
    visibility: "public",
    paths: { text: "text" },
  },
  rule: { label: "posting asks a person", source: "account" },
  notes: ["Text and 1 image", "public"],
  editable: true,
  waitsUntil: null,
};
