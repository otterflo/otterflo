// The one seam between Otterflo and PrimaryAPI (contracts/plugins.md, "The PrimaryAPI client").
// Everything Otterflo asks PrimaryAPI goes through this interface, with a live client
// (live-primaryapi-client.ts) and an in-memory fake (fake-primaryapi-client.ts). Framework-free.
//
// PrimaryAPI's names since 2026-11-28: "connected apps" are account connections, "apps" the
// credentials they are made with. Its rename is still under way: anything else is wrapped here.

/** A provider PrimaryAPI connects (`GET /v1/connected-apps/providers`). */
export interface PaProvider {
  id: string;
  name: string;
  /** Its sign-in can be started here. */
  available: boolean;
  /** `oauth2`, `api_key`, `credentials`, `client_credentials`; empty: it can't be connected here. */
  authMethods: string[];
  note?: string;
}

/** A connection API's contract (`GET /v1/catalog`, `GET /v1/apis/:sku`): only what Otterflo uses. */
export interface PaApi {
  sku: string;
  title: string;
  summary: string;
  /** The connected app's provider it runs as (`access.provider`). */
  provider: string;
  capabilities: string[];
  /** It changes something in the account. */
  writes: boolean;
  /** With `writes`: the words saying which calls write; null when every call does. */
  writesIf: string | null;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  examples: Array<{ input: Record<string, unknown> }>;
  /** Credits a call normally costs, and at most. */
  fromCredits: number;
  maxCredits: number;
  notes: string | null;
}

export type PaConnectedAppStatus = 'active' | 'needs_reauth' | 'revoked';

/** A connected app (`GET /v1/connected-apps/:id`). Tokens are never part of it. */
export interface PaConnectedApp {
  id: string;
  provider: string;
  /** The account's own handle at the provider. */
  label: string;
  customId: string | null;
  status: PaConnectedAppStatus;
  /** The invite it last came through. */
  inviteId: string | null;
  /** Not in PrimaryAPI yet ("Until PrimaryAPI offers it", item 11): null. */
  accountKind: string | null;
}

export interface PaInvite {
  id: string;
  provider: string;
  customId: string | null;
  status: 'pending' | 'connected' | 'expired' | 'revoked';
  /** The connect page; its last path segment is the invite's token. */
  url: string | null;
  /** Where the browser goes straight to the provider's consent screen (the preview's `continueUrl`). */
  continueUrl: string | null;
  expiresAt: string;
}

export interface PaQuote {
  sku: string;
  credits: number;
  maxCredits: number;
  /** Whether this call writes, when PrimaryAPI says (`writes` on quotes: item 2); else null. */
  writes: boolean | null;
}

export interface PaOutput {
  found: boolean;
  data: unknown;
  reason?: string;
}

export type PaRunResult =
  | { status: 'done'; output: PaOutput; credits: number; items: number; requestId: string; nextCursor: string | null }
  | { status: 'running'; requestId: string; retryAfterSeconds: number };

export interface PaRunOptions {
  /** A write never runs twice for one key. */
  idempotencyKey: string;
  fields?: string[];
  maxItems?: number;
  /** `Prefer: wait=N`. */
  waitSeconds: number;
  signal?: AbortSignal;
}

/** IMAP and SMTP credentials as PrimaryAPI's `ImapCredentialsSchema` takes them. */
export interface PaMailLogin {
  email: string;
  displayName?: string;
  password: string;
  imap: { host: string; port: number; security: 'tls' | 'starttls'; username?: string };
  smtp?: { host: string; port: number; security: 'tls' | 'starttls'; username?: string; password?: string };
}

export interface PaCredentialCheck {
  id: string;
  ok: boolean | null;
  detail: string | null;
  problem: string | null;
}

export type PaCredentialsResult =
  | { dryRun: true; ok: boolean; reason: string | null; checks: PaCredentialCheck[] }
  | { dryRun: false; ok: true; connectedApp: PaConnectedApp; checks: PaCredentialCheck[] };

export interface PaKeyInfo {
  /** The PrimaryAPI workspace's name, when PrimaryAPI says (key introspection: item 6); else null. */
  workspaceName: string | null;
  plan: { name: string; interval: string } | null;
}

/** What PrimaryAPI answered, when it refused or failed. Never carries the key. */
export class PrimaryApiError extends Error {
  constructor(
    /** The HTTP status, or 0 when PrimaryAPI couldn't be reached. */
    readonly status: number,
    /** PrimaryAPI's error code: `invalid_input`, `connection_needs_reauth`, `rate_limited`, …; `unreachable` for status 0. */
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'PrimaryApiError';
  }
}

/**
 * PrimaryAPI's REST API, as Otterflo uses it. `key` is the PrimaryAPI key of the workspace's
 * link (or the server's). The client never logs it.
 */
export interface PrimaryApiClient {
  /** Providers that can connect (`authMethods` not empty). Public: works without a key. */
  providers(key: string | null): Promise<PaProvider[]>;
  /** Every connection API (`access.kind: "connection"`). */
  catalog(): Promise<PaApi[]>;
  quote(key: string, sku: string, input: Record<string, unknown>): Promise<PaQuote>;
  run(key: string, sku: string, input: Record<string, unknown>, options: PaRunOptions): Promise<PaRunResult>;
  /** A call's result once it is there (free): `GET /v1/requests/:id`. */
  request(key: string, requestId: string, trim: { fields?: string[]; maxItems?: number }): Promise<PaRunResult>;
  createInvite(key: string, provider: string, input: { customId: string; redirectUrl: string; expiresInDays: number }): Promise<PaInvite>;
  revokeInvite(key: string, inviteId: string): Promise<void>;
  connectedApp(key: string, id: string): Promise<PaConnectedApp | null>;
  setCustomId(key: string, id: string, customId: string): Promise<void>;
  revokeConnectedApp(key: string, id: string): Promise<void>;
  connectWithKey(key: string, provider: string, input: { apiKey: string; customId: string }): Promise<PaConnectedApp>;
  connectWithCredentials(key: string, input: PaMailLogin & { customId: string; dryRun: boolean }): Promise<PaCredentialsResult>;
  /** The key works, and has full access. Throws PrimaryApiError (401, 403) otherwise. */
  checkKey(key: string): Promise<PaKeyInfo>;
  balance(key: string): Promise<{ credits: number; creditPriceUsd: number }>;
  webhookSecret(key: string): Promise<string>;
  createWebhookEndpoint(key: string, input: { url: string; events: string[]; description: string }): Promise<{ id: string }>;
  deleteWebhookEndpoint(key: string, id: string): Promise<void>;
}

/** The lifecycle events Otterflo subscribes to (contracts/plugins.md, "Events from PrimaryAPI"). */
export const PRIMARYAPI_EVENTS = [
  'connected_app.connected',
  'connected_app.needs_reauth',
  'connected_app.disconnected',
  'connected_app.invite_expired',
  'connected_app.revoked_at_provider',
] as const;
