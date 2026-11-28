// The one seam between Otterflo and Otterflo Cloud's connect service (contracts/cloud-services.md,
// "Plugins: the connect service", "The client"; PLG-A's PrimaryApiClient, renamed). Everything the
// API asks the connect service goes through this interface. It holds no key: the cloud client
// under it adds the link's credentials and the workspace's header. Framework-free.

/** A provider the connect service can connect (`GET /v1/providers`): availability is this instance's and plan's. */
export interface ConnectProvider {
  id: string;
  name: string;
  /** W120's group, when the service gives one. */
  group: string | null;
  available: boolean;
  /** Why not: `in_review`, `plan_limit`, `not_priced`, … */
  reason: string | null;
  /** `oauth2`, `api_key`, `credentials`, `client_credentials`; empty: it can't be connected here. */
  authMethods: string[];
}

export type ConnectWrites = 'never' | 'always' | 'sometimes';

/** An API's contract (`GET /v1/apis`, `GET /v1/apis/:api`): only what Otterflo uses. */
export interface ConnectApi {
  /** Its id, such as `gmail.send`. */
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

/** An account at the connect service (`GET /v1/accounts/:accountId`). Never a token. */
export interface ConnectAccount {
  accountId: string;
  provider: string;
  /** The account at the provider: `hello@acme.example`, `@acme`, `Acme`. */
  handle: string;
  accountKind: string | null;
  resources: Array<{ kind: string; count: number }>;
  status: 'active' | 'needs_reconnect' | 'revoked';
  reason: string | null;
  connectedAt: string | null;
}

/** A sign-in (`GET /v1/sessions/:id`): what the return reads, never the query. */
export interface ConnectSession {
  id: string;
  status: 'pending' | 'connected' | 'failed' | 'expired';
  accountId: string | null;
  refreshed: boolean;
  error: { code: string; message: string | null } | null;
}

/** `POST /v1/calls/check`: free and unmetered. `writes` is for this input. */
export interface ConnectCheck {
  valid: boolean;
  problem: string | null;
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

export type ConnectMailboxResult =
  | { dryRun: true; ok: boolean; reason: string | null; checks: CredentialCheck[] }
  | { dryRun: false; ok: true; account: ConnectAccount; checks: CredentialCheck[] };

/** A mailbox's settings (`GET /v1/mail-discovery`): Thunderbird's ISPDB, then RFC 6186's SRV records. */
export interface MailSettings {
  imap: { host: string; port: number; security: 'tls' | 'starttls' } | null;
  smtp: { host: string; port: number; security: 'tls' | 'starttls' } | null;
  source: string | null;
}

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
  startSession(ws: string, input: { accountId: string; provider: string; owner: string; reconnect: boolean; redirectUrl: string }): Promise<{ id: string; url: string; expiresAt: string }>;
  endSession(ws: string, sessionId: string): Promise<void>;
  session(ws: string, sessionId: string): Promise<ConnectSession | null>;
  account(ws: string, accountId: string): Promise<ConnectAccount | null>;
  /** At most 100 at a time. */
  accounts(ws: string, accountIds: readonly string[]): Promise<ConnectAccount[]>;
  /** Revokes at the provider where it can; nothing there is fine. */
  disconnect(ws: string, accountId: string): Promise<void>;
  connectWithKey(ws: string, input: { accountId: string; provider: string; owner: string; apiKey: string }): Promise<ConnectAccount>;
  connectMailbox(ws: string, input: { accountId: string; owner: string; login: MailLogin; dryRun: boolean }): Promise<ConnectMailboxResult>;
  connectWithClientCredentials(ws: string, input: { accountId: string; provider: string; owner: string; clientId: string; clientSecret: string; shop?: string }): Promise<ConnectAccount>;
  /** Media for a call's input: `{ uploadId }`, kept 24 hours, at most 96 MB. */
  upload(ws: string, file: { name: string; size: number; contentType: string }, bytes: Uint8Array): Promise<{ uploadId: string }>;
  mailDiscovery(ws: string, email: string): Promise<MailSettings | null>;
}
