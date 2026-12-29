// Sample plugins for the tests (contracts/plugins.md), with Acme's sample people and teams. IMAP
// mailboxes and Notion are real providers; `sample-*` ones are made up, standing in for any
// provider the connect service adds (as the fake connect service's are).
import type { Account, AccountApi, AskedProvider, CatalogEntry, EmailPreview, LatelyItem, Plugin, PluginAction, PluginActivity, PluginApproval, PluginCatalog, Rule } from "../types";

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
  via: "cloud" as const,
  createdBy: { userId: "u-dana", name: "Dana Brooks" },
  createdAt: "2026-11-20T10:00:00Z",
  lastUsedAt: null,
};

export const ALEX_MAIL: Plugin = {
  ...base,
  kind: "account",
  id: "acc-alex",
  provider: "imap",
  providerName: "Email (IMAP)",
  group: "email",
  name: "Alex's Email",
  handle: "alex@acme.example",
  owner: { kind: "person", userId: ME.id, name: ME.name },
  usedBy: null,
  rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
  detail: { accountKind: "mailbox" },
};

export const HELLO_MAIL: Plugin = {
  ...base,
  kind: "account",
  id: "acc-hello",
  provider: "imap",
  providerName: "Email (IMAP)",
  group: "email",
  name: "Acme support inbox",
  handle: "hello@acme.example",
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

export const NOTION: Plugin = {
  ...base,
  kind: "account",
  id: "acc-notion",
  provider: "notion",
  providerName: "Notion",
  group: "files_and_data",
  name: "Acme Notion",
  handle: "Acme",
  owner: { kind: "workspace" },
  usedBy: [{ teamId: TEAMS.marketing.id, name: "Marketing", folder: null }],
  rules: { reads: "allowed", changes: { ability: "change", label: "changes", rule: "ask" }, readOnly: false },
  detail: { accountKind: "workspace" },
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

export const PLUGINS: Plugin[] = [ALEX_MAIL, HELLO_MAIL, GITHUB, NOTION, POSTGRES];

const entry = (provider: string, name: string, group: CatalogEntry["group"], extra: Partial<CatalogEntry> = {}): CatalogEntry => ({
  kind: "account",
  provider,
  name,
  group,
  via: "cloud",
  available: true,
  reason: null,
  authMethods: ["oauth"],
  connected: 0,
  ...extra,
});

export const CATALOG: PluginCatalog = {
  cloud: { mode: "hosted", ready: true, canLink: false },
  entries: [
    entry("imap", "IMAP email", "email", { via: "direct", authMethods: ["credentials"], connected: 2 }),
    entry("github", "GitHub", "dev_and_chat", { kind: "github", via: "direct", authMethods: ["install"], connected: 1 }),
    entry("sample-chat", "Sample Chat", "dev_and_chat"),
    entry("sample-social", "Sample Social", "social"),
    entry("sample-ads", "Sample Ads", "ads"),
    entry("sample-app", "Sample App", "commerce", { authMethods: ["api_key"] }),
    entry("notion", "Notion", "files_and_data", { connected: 1 }),
    entry("postgres", "Postgres", "files_and_data", { kind: "database", via: "direct", authMethods: ["credentials"], connected: 1 }),
    entry("sample-more", "Sample More", "more"),
  ],
};

export const HELLO_ACCOUNT: Account = {
  ...(HELLO_MAIL as Plugin & { kind: "account" }),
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
  apis: [
    { api: "imap.search", title: "Search mail", ability: "read", writes: "never" },
    { api: "imap.message", title: "Read an email", ability: "read", writes: "never" },
    { api: "imap.create_draft", title: "Save a draft", ability: "draft", writes: "always" },
    { api: "imap.send", title: "Send an email", ability: "send", writes: "always" },
    { api: "imap.reply", title: "Reply", ability: "send", writes: "always" },
    { api: "imap.move", title: "Move to a folder", ability: "organize", writes: "always" },
  ],
  triggers: [],
};

const EVERY_RULE: Rule[] = ["allowed", "needs_approval", "ask", "off"];
const slackTool = (api: string, title: string, ability: string, writes: AccountApi["writes"], rule: Rule): AccountApi => ({ api, title, ability, writes, rule, own: false, policy: null });

/** An account as the API answers it with all it knows: whose rule each one is, what the workspace holds, and what changed. Nobody set a rule yet. */
export const SLACK_ACCOUNT: Account = {
  ...base,
  kind: "account",
  id: "acc-slack",
  provider: "slack",
  providerName: "Slack",
  group: "dev_and_chat",
  name: "Acme Slack",
  handle: "acme",
  accountKind: "workspace",
  owner: { kind: "workspace" },
  usedBy: [{ teamId: TEAMS.support.id, name: "Support", folder: null }],
  rules: { reads: "allowed", changes: { ability: "post", label: "posting", rule: "ask" }, readOnly: false },
  detail: { accountKind: "workspace" },
  abilities: [
    { id: "read", label: "Read", effect: "read", rule: "allowed", default: "allowed", own: false, takes: EVERY_RULE, apis: 2, policy: null },
    { id: "draft", label: "Write drafts", effect: "write", rule: "allowed", default: "allowed", own: false, takes: EVERY_RULE, apis: 1, policy: null },
    { id: "post", label: "Post and reply", effect: "write", rule: "ask", default: "ask", own: false, takes: EVERY_RULE, apis: 2, policy: null },
  ],
  apis: [
    slackTool("slack.search", "Search messages", "read", "never", "allowed"),
    slackTool("slack.history", "Read a channel", "read", "never", "allowed"),
    slackTool("slack.draft", "Save a draft", "draft", "always", "allowed"),
    slackTool("slack.post", "Post a message", "post", "always", "ask"),
    slackTool("slack.reply", "Reply in a thread", "post", "always", "ask"),
  ],
  canManage: true,
  cantSee: [],
  routinesUsing: [],
  connectedAt: "2026-11-20T10:00:00Z",
  mail: null,
  triggers: [],
  ruleChanges: [],
  changedAt: null,
};

export const ACTIONS: PluginAction[] = [
  {
    id: "x1",
    summary: "Sent a reply to riley@globex.example",
    api: "imap.reply",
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
    items: 1,
    at: "2026-11-28T11:56:00Z",
  },
  {
    id: "x2",
    summary: "Read 14 new emails",
    api: "imap.search",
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
    items: 1,
    at: "2026-11-28T11:48:00Z",
  },
];

const BODY = (name: string) => `Hi ${name}, thanks for trying Acme this week. Want 15 minutes on Thursday?\n\nDana Brooks, Acme`;

/** The card's `input`: a copy of the call for showing (the same here: it has no secrets and no files). */
export const EMAIL_INPUT = {
  api: "imap.send",
  inputs: [
    { to: ["riley@globex.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Riley") },
    { to: ["jamie@brightside.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Jamie") },
    { to: ["morgan@harbor.example"], subject: "Your Acme trial: a quick setup call?", text: BODY("Morgan") },
  ],
};

export const EMAIL_CARD: PluginApproval = {
  account: { id: "acc-hello", provider: "imap", providerName: "Email (IMAP)", name: "Acme support inbox", handle: "hello@acme.example", owner: { kind: "workspace" } },
  api: { sku: "imap.send", title: "Send email" },
  ability: { id: "send", label: "Send email and replies" },
  items: 3,
  inputs: EMAIL_INPUT.inputs,
  preview: {
    kind: "email",
    to: ["riley@globex.example", "jamie@brightside.example", "morgan@harbor.example"],
    cc: [],
    bcc: [],
    subject: "Your Acme trial: a quick setup call?",
    body: BODY("Riley"),
    attachments: [],
    messages: 3,
    paths: { to: "to", cc: "cc", bcc: "bcc", subject: "subject", body: "text" },
  },
  rule: { label: "sending email asks a person", source: "account" },
  notes: ["3 separate emails", "first names filled in"],
  editable: true,
  waitsUntil: "2026-11-29T12:00:00Z",
};

/** A reply: its call names the message it answers, and nobody it goes to. */
export const REPLY_CARD: PluginApproval = {
  ...EMAIL_CARD,
  api: { sku: "imap.reply", title: "Reply" },
  items: 1,
  inputs: [{ id: "INBOX/1700000001/2", text: "Thanks, Riley. It ships on Friday." }],
  preview: {
    kind: "email",
    to: [],
    cc: [],
    bcc: [],
    subject: "",
    body: "Thanks, Riley. It ships on Friday.",
    answers: "reply",
    attachments: [],
    messages: 1,
    paths: { to: "to", cc: "cc", bcc: "bcc", subject: "subject", body: "text", html: "html", attachments: "attachments", thread: "id" },
  },
  notes: [],
};

export const FORWARD_CARD: PluginApproval = {
  ...REPLY_CARD,
  api: { sku: "imap.forward", title: "Forward" },
  inputs: [{ id: "INBOX/1700000001/3", to: ["sam@acme.example"], note: "Can you take this one?" }],
  preview: { ...(REPLY_CARD.preview as EmailPreview), to: ["sam@acme.example"], body: "Can you take this one?", answers: "forward", paths: { to: "to", cc: "cc", bcc: "bcc", subject: "subject", body: "note", thread: "id" } },
};

export const POST_CARD: PluginApproval = {
  account: { id: "acc-sample", provider: "sample-app", providerName: "Sample App", name: "Acme", owner: { kind: "workspace" } },
  api: { sku: "sample-app.create_post", title: "Post" },
  ability: { id: "post", label: "Post and reply" },
  items: 1,
  inputs: [{ text: "Checkout is twice as fast this month.", media: [{ url: "https://api.otterflo.example/media/1", alt: "november-release.png" }], visibility: "public" }],
  preview: {
    kind: "post",
    as: "Acme",
    text: "Checkout is twice as fast this month.",
    media: [{ kind: "image", name: "november-release.png", url: "https://api.otterflo.example/media/1" }],
    visibility: "public",
    paths: { text: "text", media: "media", visibility: "visibility" },
  },
  rule: { label: "posting asks a person", source: "account" },
  notes: ["Text and 1 image", "public"],
  editable: true,
  waitsUntil: null,
};

/** Lately's items for hello@acme.example: an approved reply, and a routine's read. */
export const LATELY: LatelyItem[] = [
  {
    id: "call:x1",
    plugin: { id: "acc-hello", kind: "account", provider: "imap", name: "hello@acme.example" },
    summary: "Sent a reply to riley@globex.example",
    effect: "change",
    ability: { id: "send", label: "Send email and replies" },
    outcome: "allowed",
    live: false,
    agent: { id: "claude-code", name: "Claude Code" },
    person: { userId: "u-sam", name: "Sam Taylor" },
    where: { kind: "task", taskId: "SUP-41", title: null },
    decidedBy: { userId: "u-sam", name: "Sam Taylor" },
    waitingFor: null,
    runId: "r1",
    approvalId: "ap1",
    items: 1,
    at: "2026-11-28T11:56:00Z",
  },
  {
    id: "call:x2",
    plugin: { id: "acc-hello", kind: "account", provider: "imap", name: "hello@acme.example" },
    summary: "Read 14 new emails",
    effect: "read",
    ability: { id: "read", label: "Read email and attachments" },
    outcome: "ran",
    live: false,
    agent: { id: "otterflo", name: "Otterflo agent" },
    person: { userId: "u-sam", name: "Sam Taylor" },
    where: { kind: "routine", routineId: "rt1", name: "Sort the support inbox" },
    decidedBy: null,
    waitingFor: null,
    runId: "r2",
    approvalId: null,
    items: 1,
    at: "2026-11-28T11:48:00Z",
  },
];

/** The home's Lately: hello@acme.example's week and newest item. */
export const ACTIVITY: PluginActivity = {
  plugins: [{ id: "acc-hello", kind: "account", days: [0, 1, 0, 3, 0, 2, 4], total: 10, live: false, latest: LATELY[0]! }],
  items: LATELY,
  next: null,
};

export const ASKED: AskedProvider[] = [
  {
    provider: "sample-chat",
    providerName: "Sample Chat",
    group: "dev_and_chat",
    runs: 4,
    lastAt: "2026-12-05T09:00:00Z",
    latest: {
      runId: "r9",
      agent: { id: "claude-code", name: "Claude Code" },
      person: { userId: "u-sam", name: "Sam Taylor" },
      where: { kind: "chat", chatId: "c1", title: "Spring launch notes" },
      at: "2026-12-05T09:00:00Z",
    },
  },
];
