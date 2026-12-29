// Plugins in the web app (contracts/plugins.md): app accounts, GitHub and databases in one list,
// what can be connected, connect flows, rules, actions and write cards.

export type PluginKind = "account" | "github" | "database";

/** The sections, in the order the page shows them ("Groups"). */
export type PluginGroup = "email" | "dev_and_chat" | "social" | "ads" | "analytics" | "commerce" | "files_and_data" | "more";

/**
 * What agents may do with an ability (contracts/plugins.md, "Rules"). `needs_approval` runs in Auto and
 * asks in the other modes, `ask` asks in every mode. GitHub's and databases' tool rules never take
 * `needs_approval`. How people read them: `ruleWords` (@otterflo/ui/lib/rule-words).
 */
export type Rule = "allowed" | "needs_approval" | "ask" | "off";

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

/** The row's summary: "Reads run · sending asks", or "Read-only". */
export interface PluginRuleSummary {
  reads: Rule;
  /** The provider's headline change: `{ ability: "send", label: "sending", rule: "ask" }`; null when it has none. */
  changes: { ability: string; label: string; rule: Rule } | null;
  /** No change can run at all (a database, or every change ability Off). */
  readOnly: boolean;
}

/** `paused`: the workspace doesn't allow its app right now (contracts/plugins.md, "Workspace policy"); it comes back once allowed. */
export type AccountStatus = "connected" | "needs_reconnect" | "disconnected" | "paused";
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

export type AccountKind = "profile" | "page" | "channel" | "server" | "workspace" | "mailbox" | "store" | "ad_account" | "property" | "site" | "organization" | "account";

/** One row of `GET /v1/workspaces/:id/plugins` ("The plugin list"). */
export interface Plugin {
  kind: PluginKind;
  id: string;
  provider: string;
  providerName: string;
  group: PluginGroup;
  /** An account's own name ("Sam's LinkedIn", "Acme support inbox"), the GitHub account (`github.com/acme`), the database's name. */
  name: string;
  /** An account's handle at the provider (`hello@acme.example`, `@acme`): its second line. Accounts only. */
  handle?: string;
  owner: PluginOwner;
  /** Null for a person's own account and for GitHub. */
  usedBy: UsedByEntry[] | null;
  status: PluginStatus;
  statusMessage: string | null;
  /** Null on someone else's own account: owners and admins see its row, not its rules. */
  rules: PluginRuleSummary | null;
  detail: AccountDetail | GithubDetail | DatabaseDetail | null;
  via: "cloud" | "direct";
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

// The catalog -----------------------------------------------------------------------------------

export type AuthMethod = "oauth" | "api_key" | "credentials" | "install";

/**
 * Why an entry can't connect now (contracts/plugins.md, "The catalog"): the server isn't linked to
 * Otterflo Cloud, its `plugins` service is off, a plan limit, the provider's app review, the cloud
 * out of reach, no GitHub App here, or `OTTERFLO_CLOUD=off`.
 */
export type CatalogReason = "not_linked" | "service_off" | "plan_limit" | "in_review" | "cloud_unreachable" | "github_not_set_up" | "off";

export interface CatalogEntry {
  kind: PluginKind;
  provider: string;
  name: string;
  group: PluginGroup;
  via: "cloud" | "direct";
  available: boolean;
  reason: CatalogReason | null;
  authMethods: AuthMethod[];
  /** How many of the caller's visible plugins use this provider. */
  connected: number;
  /** How many of its APIs read and change, and its triggers (the home's cards); null when the connect service can't be asked. */
  counts?: AbilityCounts | null;
  /** Discover's category (contracts/lookups.md, "The catalog's additions"). */
  category?: MarketplaceCategory;
  /** Reads and changes together; null without counts. */
  toolCount?: number | null;
  /** Built-in lookups its account can answer instead. */
  canAnswer?: string[];
  /** Open requests the caller can see. */
  requested?: { open: number; teams: Array<{ teamId: string; name: string }>; mine: boolean; by?: Array<{ userId: string; name: string }> };
  /** Whether the workspace's teams can use it ("Workspace policy"): not allowed, nobody connects it, members can ask. */
  allowed?: boolean;
}

/** Discover's categories (contracts/lookups.md, "Marketplace categories"). */
export type MarketplaceCategory =
  | "communication"
  | "sales_crm"
  | "marketing"
  | "projects_tasks"
  | "files_documents"
  | "customer_support"
  | "payments"
  | "finance_accounting"
  | "developer_tools"
  | "data_analytics"
  | "design"
  | "hr_recruiting"
  | "other";

export interface AbilityCounts {
  reads: number;
  changes: number;
  triggers: number;
}

/** `GET /v1/workspaces/:id/plugins/catalog`. */
export interface PluginCatalog {
  /** The server's Otterflo Cloud link: `canLink` when the caller is a server admin (the not-linked line's Link this server). */
  cloud: { mode: "hosted" | "self_hosted" | "off"; ready: boolean; canLink: boolean };
  entries: CatalogEntry[];
  /** Discover's categories with how many entries each; `lookups` counts the built-in lookups. */
  categories?: Array<{ id: MarketplaceCategory | "lookups"; title: string; count: number }>;
  /** At most six providers: connected or requested, by plugin calls in the last 30 days. */
  popular?: string[];
}

// Discover (contracts/lookups.md, "5. Discover") ---------------------------------------------------

export type ConnectMode = "shared" | "each_person";

/** An API on an app's page, with the rule it has by default. */
export interface AppApi {
  api: string;
  title: string;
  rule: Rule;
  /** The rules its ability takes (`spend` never runs on its own): what the workspace policy offers. */
  takes?: Rule[];
}

export interface AppApiGroup {
  total: number;
  rule: Rule;
  items: AppApi[];
}

/** `GET …/plugins/catalog/:provider`. */
export interface AppPage {
  entry: CatalogEntry;
  summary: string;
  madeBy: string | null;
  connect: { modes: ConnectMode[]; signIn: "provider" | "key" | "form" | "install" };
  apis: { reads: AppApiGroup; changes: AppApiGroup };
  canAnswer: Array<{ lookup: string; title: string; category: string }>;
  requests: PluginRequest[];
  connectedSummary: ConnectedRow | null;
  /** The workspace's policy for the app, for owners and admins; null for members. */
  policy?: AppPolicy | null;
}

// Workspace policy (contracts/plugins.md, "Workspace policy") ---------------------------------------

/** `any`: every app unless turned off. `approved`: only the apps an owner or admin approved. */
export type PolicyMode = "any" | "approved";

/** A tool's policy: `lock`, the rule for every account; `floor`, the least strict rule an account may have. */
export interface ToolPolicy {
  kind: "lock" | "floor";
  rule: Rule;
}

/** An app's tools' policies, by API id; a tool not here is up to each account ("Teams decide"). */
export type PolicyTools = Record<string, ToolPolicy>;

/** The policy panel: the mode, whether teams can use the app, its tools' policies and its accounts. */
export interface AppPolicy {
  mode: PolicyMode;
  allowed: boolean;
  tools: PolicyTools;
  accounts: number;
  locked: number;
  floors: number;
}

/** An app on the policy page: a catalog provider or a custom server (`mcp:<id>`). */
export interface PolicyApp {
  key: string;
  name: string;
  kind: "app" | "custom";
  allowed: boolean;
  tools: PolicyTools;
  /** Its accounts (or a server's connections) not disconnected. */
  accounts: number;
  /** The teams that use it, by name. */
  teams: string[];
  locked: number;
  floors: number;
}

/** `GET …/plugin-policy`: members get the mode and `allowLocal`, with no apps or requests. */
export interface PluginPolicy {
  mode: PolicyMode;
  /** The desktop app may add local MCP servers. */
  allowLocal: boolean;
  apps: PolicyApp[];
  /** Requests to allow an app that isn't: "Asked for". */
  requests: Array<PluginRequest & { key: string }>;
}

export type ConnectedStatus = "connected" | "needs_attention" | "unused";

/** A row of `GET …/plugins/connected`. */
export interface ConnectedRow {
  provider: string;
  providerName: string;
  kind?: PluginKind;
  who:
    | { mode: "each_person"; signedIn: number; needSignIn: number }
    | { mode: "shared"; account: { accountId: string; name: string; handle?: string | null; ownerName: string | null } };
  teams: Array<{ teamId: string; name: string }>;
  allTeams: boolean;
  weekCalls: number;
  status: ConnectedStatus;
  answers: Array<{ lookup: string; title: string }>;
  accountIds: string[];
}

// Accounts --------------------------------------------------------------------------------------

export interface Ability {
  /** `read`, `draft`, `send`, `post`, `message`, `organize`, `delete`, `refund`, `spend`, `change`. */
  id: string;
  label: string;
  effect: "read" | "write";
  /** What is set for it. With none set, `own` false, drafts and organizing say `allowed` here: ./abilities.ts, `abilityRule`. */
  rule: Rule;
  /** The rule with none set. */
  default: Rule;
  /** Someone set this rule. An older server doesn't say. */
  own?: boolean;
  /** The rules it can take: `spend` never takes `allowed`. */
  takes: Rule[];
  /** How many APIs it covers. */
  apis: number;
  /** The workspace's lock or floor, when every API of it shares one. */
  policy?: ToolPolicy | null;
}

/**
 * One rule of an account or a custom plugin that changed (contracts/plugins.md, "What changed"). `from`
 * and `to` are what really held, with the workspace's policy counted. All lines of one save share `at`.
 */
export interface RuleChangeLine {
  /** The ability whose rule it is, or null when it is one tool's: `api`. */
  ability: string | null;
  api: string | null;
  /** The words it was shown with then. */
  label: string;
  from: Rule;
  to: Rule;
  /** Null: that person's account is gone. */
  by: { userId: string; name: string } | null;
  /** An agent changed it, for that person. */
  agent: boolean;
  /** The person changed the workspace's policy, and not this plugin's own rules. */
  policy: boolean;
  at: string;
}

/** What changed about a plugin's rules. Both are missing where the server doesn't say, an older one or somebody else's own account. */
export interface ChangedRules {
  /** The newest 20, the newest first. */
  ruleChanges?: RuleChangeLine[];
  /** When the newest was. Null: none is known, which isn't the same as never. */
  changedAt?: string | null;
}

export type MailSecurity = "tls" | "starttls";

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
  username?: string | null;
}

/** An app account (contracts/plugins.md, "Accounts"): the plugin's fields and its own. */
export interface Account extends Plugin, ChangedRules {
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
  /** What it can do: its provider's APIs, as a call of each counts (contracts/plugins.md, "Accounts"). */
  apis?: AccountApi[];
  /** The events it can start a routine on; none on this server's own mail client. */
  triggers?: AccountTrigger[];
  /** A direct IMAP mailbox's settings, for who manages it. */
  mail: {
    email: string;
    displayName: string | null;
    imap: MailServer;
    smtp: MailServer | null;
    hasPassword: boolean;
  } | null;
}

export interface AccountApi {
  api: string;
  title: string;
  ability: string;
  writes: "never" | "always" | "sometimes";
  /** Its rule: its own when someone set one, else its ability's. */
  rule?: Rule;
  /** Someone set a rule for this tool alone. */
  own?: boolean;
  /** The workspace's lock or floor on it ("Workspace policy"). */
  policy?: ToolPolicy | null;
}

export interface AccountTrigger {
  /** `email.received`. */
  event: string;
  /** "An email arrives". */
  label: string;
  /** "In the inbox, from anyone". */
  hint: string;
}

/** A change made in place on an account's page. Who can use it goes with the names the page shows. */
export interface AccountEdit extends Pick<AccountPatch, "rules" | "apiRules"> {
  usedBy?: UsedByEntry[];
}

export interface AccountPatch {
  /** Moves it: `workspace` shares it with the team (`usedBy` required), `me` makes it the caller's own. */
  owner?: OwnerChoice;
  /** Its new name: one line, 1 to 60 characters, unique for the provider in the workspace (409 when taken). */
  name?: string;
  rules?: Record<string, Rule | null>;
  /** One tool's rule, by API id, over its ability's; null: it follows its ability again. */
  apiRules?: Record<string, Rule | null>;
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
  /** The new account's name; left out: the default ("Sam's LinkedIn"). */
  name?: string;
}

/** `GET …/plugins/accounts/default-name`: the name a new account starts with; `taken`: one here has it, so its handle is added. */
export interface DefaultName {
  name: string;
  taken: boolean;
}

/** A pasted key: it goes to Otterflo Cloud only. */
export interface ApiKeyInput extends ConnectInput {
  apiKey: string;
}

/**
 * `GET …/plugins/accounts/imap/settings?email=` (the lookup): where a mailbox's servers are,
 * from Otterflo Cloud's list on a linked server or this server's own (`from`).
 */
export interface MailLookup {
  email: string;
  from: "cloud" | "server";
  /** `imap`: the form, prefilled. `use_oauth`: connect `useProvider` instead. `unsupported`: nothing found, or no IMAP. */
  route: "imap" | "use_oauth" | "unsupported";
  provider: string | null;
  /** A provider the connect service connects here by its sign-in; null when none is offered. */
  useProvider: string | null;
  source: "preset" | "ispdb" | "mx" | "srv" | "autoconfig" | "guess" | null;
  imap: { host: string; port: number; security: MailSecurity; username?: string } | null;
  smtp: { host: string; port: number; security: MailSecurity; username?: string } | null;
  auth: { kind: "app_password" | "password"; helpUrl: string | null; steps: string[] };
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
  error: FlowError | null;
}

/**
 * Why a flow failed: `signedInAs` is the provider account the person signed in as
 * (`bound_in_workspace`, `wrong_account`), `expected` the one a reconnect is for, `account` the
 * account here that already holds it, when the person may open it, and `adminConsentUrl` the link
 * the organization's admin opens to approve Otterflo (`admin_consent_required`).
 */
export interface FlowError {
  code: string;
  message: string;
  signedInAs?: string | null;
  expected?: string | null;
  account?: { id: string; handle: string; owner: PluginOwner } | null;
  adminConsentUrl?: string | null;
}

/** What the IMAP form sends (contracts/plugins.md, "The form"). */
export interface ImapForm {
  owner: OwnerChoice;
  /** The mailbox's name here ("Acme support inbox"); left out: the default. */
  name?: string;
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

// Actions --------------------------------------------------------------------------------

/** `refused`: an Off rule refused the call ("Off · didn't run"). */
export type ActionOutcome = "ran" | "allowed" | "waiting" | "denied" | "expired" | "failed" | "canceled" | "refused";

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
  /** How many calls the action made. */
  items: number;
  at: string;
}

// Write cards ----------------------------------------------------------------------------

export interface EmailPreview {
  kind: "email";
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  /** One of the emails has an HTML version, which most mail apps show in place of the text (`paths.html`). */
  html?: boolean;
  /** It replies to another email or forwards one, which only the call's `paths.thread` field names. */
  answers?: "reply" | "forward";
  attachments: Array<{ name: string; size: number | null }>;
  /** How many emails go out. */
  messages: number;
}

export interface PreviewMedia {
  kind: "image" | "video";
  name: string;
  url?: string | null;
  path?: string | null;
  /** What it says to people who can't see it, which goes out too. */
  alt?: string;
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
  /** `name` is the account's own name; `handle` (cards made since names came in) the account at the provider. */
  account: { id: string; provider: string; providerName: string; name: string; handle?: string; owner?: PluginOwner | null };
  api: { sku: string; title: string };
  ability: { id: string; label: string };
  /** How many calls the card covers (a batch). */
  items: number;
  /**
   * The calls as they go out, one per item, files and all: an edit starts from these. The card's
   * `input` is a copy cleaned for showing, with secrets removed and files summed up. On a `tooBig`
   * card each file is `{ leftOut: <bytes> }`, which an edit sends back as it is.
   */
  inputs?: Array<Record<string, unknown>>;
  /** Too big to keep: only its agent's call has the files, so the card ends when that stops waiting (`expiresAt`). */
  tooBig?: boolean;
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
  /** The card it took the place of: its agent changed what it wants to send (contracts/plugins.md, "Changing a card that waits"). */
  replaces?: string;
  /** On that one, which is `canceled` now: the card in its place. */
  replacedBy?: string;
}

// The Plugins activity (contracts/plugins.md, "The Plugins activity") ----------------

export type LatelyOutcome = ActionOutcome | "running";

export type LatelyWhere =
  | { kind: "chat"; chatId: string; title?: string | null }
  | { kind: "task"; taskId: string; title: string | null }
  | { kind: "routine"; routineId: string; name: string };

/** One thing an agent or a person read or changed through a plugin. */
export interface LatelyItem {
  id: string;
  plugin: { id: string; kind: PluginKind; provider: string; name: string };
  summary: string;
  effect: "read" | "change";
  ability: { id: string; label: string } | null;
  outcome: LatelyOutcome;
  /** Its run is still going. */
  live: boolean;
  agent: { id: string; name: string } | null;
  person: { userId: string; name: string } | null;
  where: LatelyWhere | null;
  decidedBy: { userId: string; name: string } | null;
  waitingFor: { userId: string; name: string } | null;
  runId: string | null;
  approvalId: string | null;
  items: number;
  at: string;
}

/** A plugin's last seven days (UTC, oldest first) and its newest item. */
export interface PluginLately {
  id: string;
  kind: PluginKind;
  days: number[];
  total: number;
  live: boolean;
  latest: LatelyItem | null;
}

/** `GET …/plugins/activity`. */
export interface PluginActivity {
  plugins: PluginLately[];
  items: LatelyItem[];
  next: string | null;
}

/** A provider agents asked for (`GET …/plugins/asked`). */
export interface AskedProvider {
  provider: string;
  providerName: string;
  group: PluginGroup;
  /** How many runs asked, whoever's. */
  runs: number;
  lastAt: string;
  /** The newest asking run the person can open; null when they can open none. */
  latest: {
    runId: string;
    agent: { id: string; name: string } | null;
    person: { userId: string; name: string };
    where: LatelyWhere | null;
    at: string;
  } | null;
}

/** A member's request to connect a provider, as owners and admins see it in the Inbox. */
export interface PluginRequest {
  id: string;
  provider: string;
  providerName: string;
  group: PluginGroup;
  requestedBy: { userId: string; name: string };
  createdAt: string;
  connectedAt: string | null;
  doneAt: string | null;
  /** The team folder it is for (Discover). */
  team?: { teamId: string; name: string } | null;
  /** Why they ask, at most 280 characters. */
  reason?: string | null;
  /** An owner or admin declined it. */
  declinedAt?: string | null;
  declinedBy?: { userId: string; name: string } | null;
}

// Teamspace plugins (contracts/plugins.md, "Teamspace plugins") ------------------------------------

/** How a team uses a provider: one workspace account, or every member's own. */
export type TeamPluginMode = "shared" | "each_person";

export interface TeamPluginPerson {
  userId: string;
  name: string;
}

export interface TeamPlugin {
  provider: string;
  providerName: string;
  group: PluginGroup;
  mode: TeamPluginMode;
  /** The catalog's `available`: a gray card when false. */
  available: boolean;
  /** `each_person` only: the caller's own account of it. */
  yourStatus: { status: "connected" | "needs_reconnect" | "not_connected"; accountId: string | null; name?: string | null; handle: string | null } | null;
  /** `each_person` only: the team's members with their own account of it. */
  connectedCount: number | null;
  memberCount: number;
  connectedMembers: TeamPluginPerson[];
  rules: PluginRuleSummary;
  /** Workspace accounts of the provider the team uses (`folder` null: every folder of the team). */
  accounts: Array<{ id: string; name?: string; handle: string; status: string; folder: string | null; connectedBy: TeamPluginPerson | null }>;
  connectedBy: TeamPluginPerson | null;
  setBy: TeamPluginPerson | null;
  setAt: string | null;
}

/** A team's each-person provider the caller hasn't connected. */
export interface TeamPluginNudge {
  provider: string;
  providerName: string;
  teamId: string;
  teamName: string;
  /** Your own account of it that needs signing in again, when an owner or admin reminded you. */
  accountId?: string | null;
  /** Who reminded you to sign in again (Discover's Connected tab, Remind). */
  reminder?: { by: { userId: string; name: string } | null; at: string } | null;
}

export interface TeamPlugins {
  teamId: string;
  memberCount: number;
  canManage: boolean;
  plugins: TeamPlugin[];
  nudges: TeamPluginNudge[];
}

/** `GET /v1/plugins/accounts/:id/owner-change?to=`: what moving it stops (the confirm). */
export interface OwnerChangePreview {
  to: OwnerChoice;
  /** The teams and folders that use it now and won't (→ me). */
  teamsLosing: Array<{ teamId: string; name: string; folder: string | null }>;
  /** Routines that pause: their owners can't use it after. */
  routines: Array<{ id: string; name: string; owner: { userId: string; name: string } }>;
  /** Write cards waiting on it that are canceled. */
  approvals: number;
  /** Lookups it answers that go back to Otterflo's own. */
  lookups: Array<{ id: string; title: string }>;
}
