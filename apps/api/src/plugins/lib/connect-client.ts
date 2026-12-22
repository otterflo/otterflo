// The one seam between Otterflo and Otterflo Cloud's connect service (contracts/cloud-services.md,
// "Plugins: the connect service", "The client"; PLG-A's PrimaryApiClient, renamed). Everything the
// API asks the connect service goes through this interface. It holds no key: the cloud client
// under it adds the link's credentials and the workspace's header. Framework-free.
import type { MailDiscovery } from './mail/lookup.js';

/**
 * Who asked for a sign-in or a GitHub install (contracts/cloud-services.md, "Sign-in and return"): the signed-in person,
 * named on the cloud's confirmation page before the provider's consent. Only what the cloud takes: a name of 1 to 200
 * characters and a valid address; anything else is left out rather than refused.
 */
export interface RequestedBy {
  name?: string;
  email?: string;
}

export function requestedByOf(person: { name?: string | null }): RequestedBy {
  // The name only, never the email (decided 2026-11-30): owner tags keep the cloud from tying one person across
  // workspaces, and an address would undo that. A hostile server could name anyone anyway; the page's real check is the
  // server and the host the browser returns to.
  const name = person.name?.trim() ?? '';
  return name.length >= 1 && name.length <= 200 ? { name } : {};
}

/** A provider the connect service can connect (`GET /v1/providers`): availability is this instance's and plan's. */
export interface ConnectProvider {
  id: string;
  name: string;
  /** W120's group, when the service gives one. */
  group: string | null;
  available: boolean;
  /** Why not: `in_review`, `plan_limit`, `not_configured`, … */
  reason: string | null;
  /** `oauth2`, `api_key`, `credentials`; empty: it can't be connected here. */
  authMethods: string[];
}

export type ConnectWrites = 'never' | 'always' | 'sometimes';

/** An API's contract (`GET /v1/apis`, `GET /v1/apis/:api`): only what Otterflo uses. */
export interface ConnectApi {
  /** Its id, such as `notion.search`. */
  api: string;
  title: string;
  summary: string;
  provider: string;
  /** Otterflo's ability id (`read`, `send`, `post`, …); one Otterflo doesn't know counts as `change`. */
  ability: string;
  writes: ConnectWrites;
  /** With `sometimes`: when, in words. */
  writesIf: string | null;
  /** Input field → its role (`recipients`, `subject`, `body`, `text`, `media`, `channel`, …), for write cards. */
  inputRoles: Record<string, string>;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  examples: Array<{ input: Record<string, unknown> }>;
  notes: string | null;
}

/**
 * An account at the connect service (`GET /v1/accounts/:accountId`), as the cloud's ConnectAccount
 * (contracts/cloud-services.md, "As built (Otterflo Cloud)"). Never a token. `status: "revoked"`
 * is a disconnected account: the cloud still answers it, with its `reason`.
 */
export interface ConnectAccount {
  accountId: string;
  provider: string;
  /** The account at the provider: `hello@acme.example`, `Acme`. */
  handle: string;
  /** The provider's display name for it, when it has one. */
  name: string | null;
  accountKind: string | null;
  /** `personal`, `business` or `creator`, where the provider says. */
  accountType: string | null;
  resources: Array<{ kind: string; count: number }>;
  status: 'active' | 'needs_reconnect' | 'revoked';
  /** Why it needs reconnecting, or why it was disconnected; null while active. */
  reason: string | null;
  /** The owner tag it was connected with (`workspace` or `person:<opaque>`). */
  owner: string | null;
  /** `oauth2`, `api_key` or `credentials` (the wire also names `client_credentials`, which this server no longer connects). */
  authMethod: string | null;
  /** The provider's capabilities this account's grant covers. */
  capabilities: string[];
  /** A step still needed at the provider after connecting, or null. */
  setupUrl: string | null;
  connectedAt: string | null;
  lastUsedAt: string | null;
}

/** A sign-in (`GET /v1/sessions/:id`): what the return reads, never the query. */
export interface ConnectSession {
  id: string;
  /** `canceled`: the server ended it (`DELETE /v1/sessions/:id`) while it was pending. */
  status: 'pending' | 'connected' | 'failed' | 'expired' | 'canceled';
  provider: string | null;
  /** The account connected (an existing one when `refreshed`); the session's own before that. */
  accountId: string | null;
  refreshed: boolean;
  /** With `admin_consent_required`: the link the organization's admin opens to approve Otterflo's app. */
  adminConsentUrl: string | null;
  expiresAt: string | null;
  /**
   * Why it failed. `handle` is the provider account the person signed in as (`bound_in_workspace`,
   * `wrong_account`); `accountId` is the account of this workspace that already holds it
   * (`bound_in_workspace`). Both null when the service doesn't say.
   */
  error: { code: string; message: string | null; accountId?: string | null; handle?: string | null } | null;
}

/**
 * `POST /v1/calls/check`: free and unmetered. `writes` is for this input. `problem` is the error a
 * call would answer (`invalid`, `not_found`, `account_needs_reconnect`, `missing_capability`,
 * `plan_limit`); `items.max` is null for APIs that don't count results.
 */
export interface ConnectCheck {
  valid: boolean;
  problem: { code: string; message: string; details?: Record<string, unknown> } | null;
  writes: boolean | null;
  items: { max: number | null };
}

export interface ConnectOutput {
  found: boolean;
  data: unknown;
  reason?: string;
}

export type ConnectCallResult =
  | { status: 'done'; callId: string; output: ConnectOutput; items: number; nextCursor: string | null }
  | { status: 'running'; callId: string; retryAfterSeconds: number };

export interface ConnectCallOptions {
  /** A write never runs twice for one key. */
  idempotencyKey: string;
  /** `Prefer: wait=N`. */
  waitSeconds: number;
  signal?: AbortSignal;
}

/** IMAP and SMTP credentials, as the connect service's mail login takes them. */
export interface MailLogin {
  email: string;
  displayName?: string;
  password: string;
  imap: { host: string; port: number; security: 'tls' | 'starttls'; username?: string };
  smtp?: { host: string; port: number; security: 'tls' | 'starttls'; username?: string; password?: string };
}

export interface CredentialCheck {
  id: string;
  ok: boolean | null;
  detail: string | null;
  problem: string | null;
}

/** `useProvider`: with `use_oauth`, the provider to connect instead, by its sign-in. */
export type ConnectMailboxResult =
  | { dryRun: true; ok: boolean; reason: string | null; checks: CredentialCheck[]; useProvider: string | null }
  | { dryRun: false; ok: true; account: ConnectAccount; refreshed: boolean; checks: CredentialCheck[] };

/** A mailbox's settings (`GET /v1/mail-discovery`): Thunderbird's ISPDB, then RFC 6186's SRV records. */
/** `POST /v1/mail-discovery`'s answer: where a mailbox's servers are (the server's own lookup answers the same). */
export type { MailDiscovery };

/**
 * The connect service, as Otterflo uses it. `ws` is the Otterflo workspace a call is for (its
 * `Otterflo-Workspace`); `owner` is an account's owner tag (`workspace`, or `person:<opaque>`).
 */
export interface ConnectClient {
  providers(ws: string): Promise<ConnectProvider[]>;
  apis(ws: string, filter?: { provider?: string }): Promise<ConnectApi[]>;
  api(ws: string, api: string): Promise<ConnectApi | null>;
  check(ws: string, input: { api: string; accountId: string; input: Record<string, unknown> }): Promise<ConnectCheck>;
  call(ws: string, input: { api: string; accountId: string; input: Record<string, unknown>; fields?: string[]; maxItems?: number }, options: ConnectCallOptions): Promise<ConnectCallResult>;
  /** A call's result once it is there (free), readable 24 hours. */
  result(ws: string, callId: string, trim: { fields?: string[]; maxItems?: number }): Promise<ConnectCallResult>;
  startSession(
    ws: string,
    input: { accountId: string; provider: string; owner: string; reconnect: boolean; redirectUrl: string; requestedBy?: RequestedBy },
  ): Promise<{ id: string; url: string; expiresAt: string }>;
  endSession(ws: string, sessionId: string): Promise<void>;
  session(ws: string, sessionId: string): Promise<ConnectSession | null>;
  account(ws: string, accountId: string): Promise<ConnectAccount | null>;
  /** At most 100 at a time. */
  accounts(ws: string, accountIds: readonly string[]): Promise<ConnectAccount[]>;
  /** Revokes at the provider where it can; nothing there is fine. */
  disconnect(ws: string, accountId: string): Promise<void>;
  /**
   * Moves an account to another owner tag (contracts/plugins.md, "Sharing an account"): only the
   * tag changes, its grant and id stay. 409 `account_revoked` or `bound_in_workspace`; 404 for none.
   */
  changeOwner(ws: string, accountId: string, owner: string): Promise<ConnectAccount>;
  connectWithKey(ws: string, input: { accountId: string; provider: string; owner: string; apiKey: string }): Promise<ConnectAccount>;
  connectMailbox(ws: string, input: { accountId: string; owner: string; login: MailLogin; dryRun: boolean }): Promise<ConnectMailboxResult>;
  /** Media for a call's input: `{ uploadId }`, kept 24 hours, at most 95 MiB. */
  upload(ws: string, file: { name: string; size: number; contentType: string }, bytes: Uint8Array): Promise<{ uploadId: string }>;
  /** Where a mailbox's servers are: Thunderbird's ISPDB, bundled, then SRV records (the connect service's). */
  mailDiscovery(ws: string, email: string): Promise<MailDiscovery>;
}
