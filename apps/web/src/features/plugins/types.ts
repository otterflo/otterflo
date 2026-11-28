// Plugins in the web app (contracts/plugins.md): app accounts, GitHub and databases in one list,
// what can be connected, the PrimaryAPI link, connect flows, rules, actions and write cards.

export type PluginKind = "account" | "github" | "database";

/** W120's sections, in the order the page shows them ("Groups"). */
export type PluginGroup = "email" | "dev_and_chat" | "social" | "ads" | "analytics" | "commerce" | "files_and_data" | "more";

/** What agents may do with an ability: "Runs", "Asks first", "Off". */
export type Rule = "allowed" | "ask" | "off";

export type PluginOwner = { kind: "workspace" } | { kind: "person"; userId: string; name: string };

/** One entry of "Who can use it": a team, whole (`folder: null`) or one folder in it. */
export interface UsedByEntry {
  teamId: string;
  /** The team's name. */
  name: string;
  /** A workspace path in the team's folder (`/Sales/Leads`), or null for the whole team folder. */
  folder: string | null;
}

/** What a PATCH or a connect sends for `usedBy`. */
export type UsedByInput = Pick<UsedByEntry, "teamId" | "folder">;

/** The row's summary (W120's right column): "Reads run · sending asks", or "Read-only". */
export interface PluginRuleSummary {
  reads: Rule;
  /** The provider's headline change: `{ ability: "send", label: "sending", rule: "ask" }`; null when it has none. */
  changes: { ability: string; label: string; rule: Rule } | null;
  /** No change can run at all (a database, or every change ability Off). */
  readOnly: boolean;
}

export type AccountStatus = "connected" | "needs_reconnect" | "disconnected";
export type GithubPluginStatus = "connected" | "suspended";
export type DatabasePluginStatus = "ready" | "warning" | "untested" | "refused" | "unreachable";
export type PluginStatus = AccountStatus | GithubPluginStatus | DatabasePluginStatus;

/** `detail` per kind, for the row's subtitle. */
export interface AccountDetail {
  accountKind: AccountKind | null;
}
export interface GithubDetail {
  /** How many repos the GitHub App sees: null in the list, which doesn't ask GitHub. */
  repos: number | null;
  mounted: number;
}
export interface DatabaseDetail {
  tables: number;
  runner: { id: string; name: string } | null;
}

export type AccountKind = "profile" | "page" | "channel" | "server" | "mailbox" | "store" | "ad_account" | "property" | "site";

/** One row of `GET /v1/workspaces/:id/plugins` ("The plugin list"). */
export interface Plugin {
  kind: PluginKind;
  id: string;
  provider: string;
  providerName: string;
  group: PluginGroup;
  /** An account's handle (`hello@acme.example`), the GitHub account (`github.com/acme`), the database's name. */
  name: string;
  owner: PluginOwner;
  /** Null for a person's own account and for GitHub. */
  usedBy: UsedByEntry[] | null;
  status: PluginStatus;
  statusMessage: string | null;
  /** Null on someone else's own account: owners and admins see its row, not its rules. */
  rules: PluginRuleSummary | null;
  detail: AccountDetail | GithubDetail | DatabaseDetail | null;
  via: "primaryapi" | "direct";
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

// The catalog -----------------------------------------------------------------------------------

export type AuthMethod = "oauth" | "api_key" | "credentials" | "install";

export type CatalogReason = "needs_key" | "primaryapi_unreachable" | "github_not_set_up" | "off";

export interface CatalogEntry {
  kind: PluginKind;
  provider: string;
  name: string;
  group: PluginGroup;
  via: "primaryapi" | "direct";
  available: boolean;
  reason: CatalogReason | null;
  authMethods: AuthMethod[];
  /** How many of the caller's visible plugins use this provider. */
  connected: number;
}

export type PrimaryApiMode = "deployment" | "workspace" | "off";

/** `GET /v1/workspaces/:id/plugins/catalog`. */
export interface PluginCatalog {
  primaryapi: { mode: PrimaryApiMode; ready: boolean };
  entries: CatalogEntry[];
}

// The PrimaryAPI link (W124a, W124b) ------------------------------------------------------------

export type PrimaryApiStatus = "none" | "connected" | "key_refused" | "unreachable";

export interface PrimaryApiApp {
  provider: string;
  providerName: string;
  /** `managed` (Plugin Connector), `yours` (the workspace's own app, active) or `draft` (saved, not tested yet). */
  app: "managed" | "yours" | "draft";
  /** The app's name in PrimaryAPI ("Acme Agents"), or null for a managed one. */
  name: string | null;
}

/** `GET /v1/workspaces/:id/plugins/primaryapi`. In `deployment` and `off` mode only `mode` and `status` are set. */
export interface PrimaryApiLink {
  mode: PrimaryApiMode;
  status: PrimaryApiStatus;
  host: string | null;
  key: { last4: string; addedBy: { userId: string; name: string }; addedAt: string } | null;
  account: {
    workspaceName: string;
    plan: { name: string; interval: string } | null;
    balance: { credits: number };
    usedThisMonth: { credits: number };
  } | null;
  apps: PrimaryApiApp[] | null;
  redirectBase: string | null;
  links: { dashboard: string; keys: string; topUp: string; addApp: string } | null;
}

// Accounts --------------------------------------------------------------------------------------

export interface Ability {
  /** `read`, `draft`, `send`, `post`, `message`, `organize`, `delete`, `refund`, `spend`, `change`. */
  id: string;
  label: string;
  effect: "read" | "write";
  rule: Rule;
  /** The rule with none set. */
  default: Rule;
  /** The rules it can take: `spend` never takes `allowed`. */
  takes: Rule[];
  /** How many APIs it covers. */
  apis: number;
}

export type MailSecurity = "tls" | "starttls";

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
  username?: string | null;
}

/** An app account (contracts/plugins.md, "Accounts"): the plugin's fields and its own. */
export interface Account extends Plugin {
  kind: "account";
  handle: string;
  accountKind: AccountKind | null;
  abilities: Ability[];
  /** The caller may change its rules and disconnect it. */
  canManage: boolean;
  /** Workspace accounts, for owners and admins: the teams not on `usedBy`. */
  cantSee: Array<{ teamId: string; name: string }> | null;
  /** The routines whose runs used it in the last 30 days: they pause if it is disconnected. */
  routinesUsing: Array<{ id: string; name: string; owner: { userId: string; name: string } }>;
  connectedAt: string | null;
  /** A direct IMAP mailbox's settings, for who manages it. */
  mail: {
    email: string;
    displayName: string | null;
    imap: MailServer;
    smtp: MailServer | null;
    hasPassword: boolean;
  } | null;
}

export interface AccountPatch {
  rules?: Record<string, Rule | null>;
  usedBy?: UsedByInput[];
  password?: string;
  mail?: { imap?: MailServer; smtp?: MailServer | null; displayName?: string | null };
}

// Connecting ------------------------------------------------------------------------------------

export type OwnerChoice = "me" | "workspace";

export interface ConnectInput {
  provider: string;
  owner: OwnerChoice;
  usedBy?: UsedByInput[];
}

export type FlowStatus = "pending" | "connected" | "failed" | "canceled" | "expired";

export interface ConnectFlow {
  id: string;
  provider: string;
  owner: OwnerChoice;
  status: FlowStatus;
  /** The address to open, while pending, to the person who started it. */
  url: string | null;
  expiresAt: string;
  account: { id: string } | null;
  refreshed: boolean;
  error: { code: string; message: string } | null;
}

/** What W123's form sends (contracts/plugins.md, "The form"). */
export interface ImapForm {
  owner: OwnerChoice;
  usedBy?: UsedByInput[];
  email: string;
  displayName?: string;
  password: string;
  imap: MailServer;
  smtp?: MailServer & { password?: string };
  dryRun: boolean;
}

export type MailCheckId = "sign_in" | "inbox" | "send";

export interface MailCheck {
  id: MailCheckId;
  /** Null when it didn't run: a step before it failed, or there is no SMTP. */
  ok: boolean | null;
  detail: string | null;
  problem: string | null;
}

export interface MailCheckResult {
  ok: boolean;
  checks: MailCheck[];
}

// Actions (W122) --------------------------------------------------------------------------------

export type ActionOutcome = "ran" | "allowed" | "waiting" | "denied" | "expired" | "failed" | "canceled";

export type ActionWhere =
  | { kind: "task"; taskId: string; title: string }
  | { kind: "chat"; chatId: string }
  | { kind: "routine"; routineId: string; name: string }
  | { kind: "folder"; path: string };

export interface PluginAction {
  id: string;
  summary: string;
  api: string;
  ability: string;
  writes: boolean;
  agent: { id: string; name: string };
  person: { userId: string; name: string };
  where: ActionWhere | null;
  outcome: ActionOutcome;
  /** "Sam Taylor said yes". */
  decidedBy: { userId: string; name: string } | null;
  /** Whom a waiting action waits for. */
  waitingFor: { userId: string; name: string } | null;
  approvalId: string | null;
  runId: string | null;
  credits: number | null;
  at: string;
}

// Write cards (W125) ----------------------------------------------------------------------------

export interface EmailPreview {
  kind: "email";
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  attachments: Array<{ name: string; size: number }>;
  /** How many emails go out. */
  messages: number;
}

export interface PreviewMedia {
  kind: "image" | "video";
  name: string;
  url?: string | null;
  path?: string | null;
}

export interface PostPreview {
  kind: "post";
  as: string;
  text: string;
  media: PreviewMedia[];
  visibility: string | null;
}

export interface MessagePreview {
  kind: "message";
  to: string;
  text: string;
  media: PreviewMedia[];
}

export interface FieldsPreview {
  kind: "fields";
  rows: Array<{ label: string; value: string }>;
}

export type WritePreview = (EmailPreview | PostPreview | MessagePreview | FieldsPreview) & {
  /** Where each preview field is in the input (`{ subject: "subject", body: "text", to: "to" }`), so an edit lands there. */
  paths?: Record<string, string>;
};

/** An approval card's `plugin` (contracts/plugins.md, "Approval cards for writes"). */
export interface PluginApproval {
  account: { id: string; provider: string; providerName: string; name: string; owner?: PluginOwner | null };
  api: { sku: string; title: string };
  ability: { id: string; label: string };
  /** How many calls the card covers (a batch). */
  items: number;
  preview: WritePreview;
  rule: { label: string; source: "account" | "tool" };
  /** Short facts for the chips: "3 separate emails", "first names filled in". */
  notes: string[];
  /** The person may change it before it goes. */
  editable: boolean;
  /** When the card expires if nobody answers. */
  waitsUntil: string | null;
  /** Its call's hold ended unanswered: the card waits for its person past the run (contracts/plugins.md, "Waiting actions"). */
  waiting?: boolean;
}
