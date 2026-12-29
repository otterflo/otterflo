// The connect service over the wire (contracts/cloud-services.md, "The client"), through the base
// cloud client, which adds the link's credentials and headers. The same code serves the real
// cloud and the fake one (`OTTERFLO_CLOUD=fake` answers at the wire), so the tests exercise it.
// Providers and the API list are cached 10 minutes per instance, the list with its ETag.
// Framework-free.
import { randomUUID } from 'node:crypto';
import type { CloudClient } from '../../cloud/lib/cloud-client.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import type {
  ConnectAccount,
  ConnectApi,
  ConnectCallOptions,
  ConnectCallResult,
  ConnectCheck,
  ConnectClient,
  ConnectMailboxResult,
  ConnectProvider,
  ConnectSession,
  ConnectWrites,
  CredentialCheck,
  MailDiscovery,
  MailLogin,
  RequestedBy,
} from './connect-client.js';

type Json = Record<string, unknown>;

const CACHE_MS = 10 * 60_000;
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const list = (body: Json, ...names: string[]): Json[] => {
  for (const name of names) if (Array.isArray(body[name])) return body[name] as Json[];
  return [];
};
const writesOf = (value: unknown): ConnectWrites => (value === 'always' || value === 'sometimes' ? value : value === true ? 'always' : 'never');

export function toProvider(raw: Json): ConnectProvider {
  const authMethods = Array.isArray(raw.authMethods) ? raw.authMethods.filter((method): method is string => typeof method === 'string') : [];
  return { id: String(raw.id), name: str(raw.name) ?? String(raw.id), group: str(raw.group), available: raw.available === true, reason: str(raw.reason), authMethods };
}

export function toApi(raw: Json): ConnectApi {
  const roles: Record<string, string> = {};
  if (raw.inputRoles && typeof raw.inputRoles === 'object' && !Array.isArray(raw.inputRoles)) {
    for (const [field, role] of Object.entries(raw.inputRoles as Json)) if (typeof role === 'string') roles[field] = role;
  }
  const writes = writesOf(raw.writes);
  return {
    api: String(raw.api ?? raw.id),
    title: str(raw.title) ?? String(raw.api ?? raw.id),
    summary: str(raw.summary) ?? '',
    provider: String(raw.provider),
    ability: str(raw.ability) ?? (writes === 'never' ? 'read' : 'change'),
    writes,
    writesIf: writes === 'sometimes' ? str(raw.writesIf) : null,
    inputRoles: roles,
    inputSchema: (raw.inputSchema as Json) ?? {},
    outputSchema: (raw.outputSchema as Json) ?? {},
    examples: Array.isArray(raw.examples) ? (raw.examples as Array<{ input: Json }>).filter((example) => example && typeof example.input === 'object') : [],
    notes: str(raw.notes),
  };
}

export function toAccount(raw: Json): ConnectAccount {
  const status = str(raw.status);
  return {
    accountId: String(raw.accountId),
    provider: String(raw.provider),
    handle: str(raw.handle) ?? '',
    name: str(raw.name),
    accountKind: str(raw.accountKind),
    accountType: str(raw.accountType),
    resources: Array.isArray(raw.resources) ? (raw.resources as Array<{ kind: string; count: number }>).filter((item) => item && typeof item.kind === 'string') : [],
    status: status === 'needs_reconnect' || status === 'revoked' ? status : 'active',
    reason: str(raw.reason),
    owner: str(raw.owner),
    authMethod: str(raw.authMethod),
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.filter((capability): capability is string => typeof capability === 'string') : [],
    setupUrl: str(raw.setupUrl),
    connectedAt: str(raw.connectedAt),
    lastUsedAt: str(raw.lastUsedAt),
  };
}

const SESSION_STATUSES = ['connected', 'failed', 'expired', 'canceled'] as const;

function toSession(raw: Json): ConnectSession {
  const status = str(raw.status);
  const error = raw.error;
  return {
    id: String(raw.id),
    status: (SESSION_STATUSES as readonly string[]).includes(status ?? '') ? (status as ConnectSession['status']) : 'pending',
    provider: str(raw.provider),
    accountId: str(raw.accountId),
    refreshed: raw.refreshed === true,
    adminConsentUrl: str(raw.adminConsentUrl),
    expiresAt: str(raw.expiresAt),
    error:
      typeof error === 'string'
        ? { code: error, message: null }
        : error && typeof error === 'object'
          ? {
              code: str((error as Json).code) ?? 'internal_error',
              message: str((error as Json).message),
              accountId: str((error as Json).accountId),
              handle: str((error as Json).handle),
            }
          : null,
  };
}

function callResult(status: number, body: Json): ConnectCallResult {
  // Every answer names its call: one that doesn't can't be read, so it's no answer.
  if (!str(body.callId)) throw new CloudError(status, 'unreachable', "Otterflo Cloud's answer can't be read right now.");
  if (status === 202 || body.status === 'running') return { status: 'running', callId: String(body.callId), retryAfterSeconds: num(body.retryAfterSeconds, 5) };
  const output = (body.output as Json | undefined) ?? { found: false, data: null };
  return {
    status: 'done',
    callId: String(body.callId),
    output: { found: output.found === true, data: output.data ?? null, ...(typeof output.reason === 'string' ? { reason: output.reason } : {}) },
    items: num(body.items),
    nextCursor: str(body.nextCursor),
  };
}

const writeKey = (what: string) => `of-${what}-${randomUUID()}`;

export class HttpConnectClient implements ConnectClient {
  private providersCache: { scope: string; at: number; value: ConnectProvider[] } | null = null;
  private apisCache: { scope: string; at: number; etag: string | null; value: ConnectApi[] } | null = null;

  constructor(
    private readonly cloud: CloudClient,
    /** What the caches belong to: the link's instance, so a new link reads them again. */
    private readonly scope: () => Promise<string | null>,
  ) {}

  async providers(ws: string): Promise<ConnectProvider[]> {
    const scope = (await this.scope()) ?? '';
    if (this.providersCache && this.providersCache.scope === scope && Date.now() - this.providersCache.at < CACHE_MS) return this.providersCache.value;
    const { body } = await this.cloud.request({ method: 'GET', path: '/v1/providers', workspaceId: ws });
    const value = list(body, 'providers', 'items').map(toProvider);
    this.providersCache = { scope, at: Date.now(), value };
    return value;
  }

  /** Every API (cached with its ETag), or one provider's. */
  async apis(ws: string, filter: { provider?: string } = {}): Promise<ConnectApi[]> {
    const all = await this.allApis(ws);
    return filter.provider ? all.filter((api) => api.provider === filter.provider) : all;
  }

  private async allApis(ws: string): Promise<ConnectApi[]> {
    const scope = (await this.scope()) ?? '';
    const cached = this.apisCache && this.apisCache.scope === scope ? this.apisCache : null;
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    try {
      // The list kept past its 10 minutes is asked for again with its ETag: `304` keeps it.
      const response = await this.cloud.request({ method: 'GET', path: '/v1/apis', workspaceId: ws, ...(cached?.etag ? { headers: { 'if-none-match': cached.etag } } : {}) });
      const value = list(response.body, 'apis', 'items').map(toApi);
      this.apisCache = { scope, at: Date.now(), etag: response.headers.etag ?? null, value };
      return value;
    } catch (error) {
      // Still the same list: keep it.
      if (error instanceof CloudError && error.status === 304 && cached) {
        cached.at = Date.now();
        return cached.value;
      }
      throw error;
    }
  }

  async api(ws: string, api: string): Promise<ConnectApi | null> {
    try {
      const { body } = await this.cloud.request({ method: 'GET', path: `/v1/apis/${encodeURIComponent(api)}`, workspaceId: ws });
      return toApi(body);
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace !== 'not_registered') return null;
      throw error;
    }
  }

  async check(ws: string, input: { api: string; accountId: string; input: Json }): Promise<ConnectCheck> {
    const { body } = await this.cloud.request({ method: 'POST', path: '/v1/calls/check', workspaceId: ws, body: input, idempotencyKey: writeKey('check') });
    const items = (body.items as Json | undefined) ?? {};
    const raw = body.problem;
    // The error a call would answer: `{ code, message, details? }` (a bare string is read as its message).
    const problem =
      raw && typeof raw === 'object'
        ? { code: str((raw as Json).code) ?? 'invalid', message: str((raw as Json).message) ?? '', ...((raw as Json).details && typeof (raw as Json).details === 'object' ? { details: (raw as Json).details as Json } : {}) }
        : typeof raw === 'string'
          ? { code: 'invalid', message: raw }
          : null;
    return { valid: body.valid !== false, problem, writes: typeof body.writes === 'boolean' ? body.writes : null, items: { max: typeof items.max === 'number' ? items.max : null } };
  }

  async call(ws: string, input: { api: string; accountId: string; input: Json; fields?: string[]; maxItems?: number }, options: ConnectCallOptions): Promise<ConnectCallResult> {
    const { status, body } = await this.cloud.request({
      method: 'POST',
      path: '/v1/calls',
      workspaceId: ws,
      body: { api: input.api, accountId: input.accountId, input: input.input, ...(input.fields?.length ? { fields: input.fields } : {}), ...(input.maxItems ? { maxItems: input.maxItems } : {}) },
      idempotencyKey: options.idempotencyKey,
      waitSeconds: options.waitSeconds,
      signal: options.signal,
    });
    return callResult(status, body);
  }

  async result(ws: string, callId: string, trim: { fields?: string[]; maxItems?: number }): Promise<ConnectCallResult> {
    const { status, body } = await this.cloud.request({
      method: 'GET',
      path: `/v1/calls/${encodeURIComponent(callId)}`,
      workspaceId: ws,
      query: { fields: trim.fields?.length ? trim.fields.join(',') : undefined, maxItems: trim.maxItems },
    });
    return callResult(status, body);
  }

  async startSession(
    ws: string,
    input: { accountId: string; provider: string; owner: string; reconnect: boolean; redirectUrl: string; requestedBy?: RequestedBy },
  ): Promise<{ id: string; url: string; expiresAt: string }> {
    const { body } = await this.cloud.request({ method: 'POST', path: '/v1/sessions', workspaceId: ws, body: input, idempotencyKey: writeKey('session') });
    const url = str(body.url);
    if (!url) throw new CloudError(502, 'invalid', 'Otterflo Cloud sent no sign-in address.');
    return { id: String(body.id), url, expiresAt: str(body.expiresAt) ?? new Date(Date.now() + 30 * 60_000).toISOString() };
  }

  async endSession(ws: string, sessionId: string): Promise<void> {
    try {
      await this.cloud.request({ method: 'DELETE', path: `/v1/sessions/${encodeURIComponent(sessionId)}`, workspaceId: ws, idempotencyKey: writeKey('end') });
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return;
      throw error;
    }
  }

  async session(ws: string, sessionId: string): Promise<ConnectSession | null> {
    try {
      const { body } = await this.cloud.request({ method: 'GET', path: `/v1/sessions/${encodeURIComponent(sessionId)}`, workspaceId: ws });
      return toSession(body);
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace !== 'not_registered') return null;
      throw error;
    }
  }

  async account(ws: string, accountId: string): Promise<ConnectAccount | null> {
    try {
      const { body } = await this.cloud.request({ method: 'GET', path: `/v1/accounts/${encodeURIComponent(accountId)}`, workspaceId: ws });
      return toAccount(body);
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace !== 'not_registered') return null;
      throw error;
    }
  }

  async accounts(ws: string, accountIds: readonly string[]): Promise<ConnectAccount[]> {
    const out: ConnectAccount[] = [];
    for (let at = 0; at < accountIds.length; at += 100) {
      const { body } = await this.cloud.request({ method: 'GET', path: '/v1/accounts', workspaceId: ws, query: { ids: accountIds.slice(at, at + 100).join(',') } });
      out.push(...list(body, 'accounts', 'items').map(toAccount));
    }
    return out;
  }

  async disconnect(ws: string, accountId: string): Promise<void> {
    try {
      await this.cloud.request({ method: 'DELETE', path: `/v1/accounts/${encodeURIComponent(accountId)}`, workspaceId: ws, idempotencyKey: writeKey('disconnect') });
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return;
      throw error;
    }
  }

  async changeOwner(ws: string, accountId: string, owner: string): Promise<ConnectAccount> {
    const { body } = await this.cloud.request({ method: 'PATCH', path: `/v1/accounts/${encodeURIComponent(accountId)}`, workspaceId: ws, body: { owner }, idempotencyKey: writeKey('owner') });
    return toAccount(body);
  }

  async connectWithKey(ws: string, input: { accountId: string; provider: string; owner: string; apiKey: string }): Promise<ConnectAccount> {
    const { body } = await this.cloud.request({ method: 'POST', path: '/v1/accounts/key', workspaceId: ws, body: input, idempotencyKey: writeKey('key') });
    return toAccount((body.account as Json | undefined) ?? body);
  }

  async connectMailbox(ws: string, input: { accountId: string; owner: string; login: MailLogin; dryRun: boolean }): Promise<ConnectMailboxResult> {
    try {
      const { body } = await this.cloud.request({
        method: 'POST',
        path: '/v1/accounts/credentials',
        workspaceId: ws,
        body: { accountId: input.accountId, owner: input.owner, dryRun: input.dryRun, ...input.login },
        idempotencyKey: writeKey('credentials'),
      });
      const checks = (body.checks as CredentialCheck[] | undefined) ?? [];
      if (body.dryRun === true || input.dryRun) return { dryRun: true, ok: body.ok === true, reason: str(body.reason), checks, useProvider: str(body.useProvider) };
      return { dryRun: false, ok: true, account: toAccount((body.account as Json | undefined) ?? body), refreshed: body.refreshed === true, checks };
    } catch (error) {
      // A failed check: 400 with the reason, every step and, for `use_oauth`, the provider to connect instead (item 13).
      if (error instanceof CloudError && error.status === 400 && error.details && Array.isArray(error.details.checks)) {
        return { dryRun: true, ok: false, reason: str(error.details.reason), checks: error.details.checks as CredentialCheck[], useProvider: str(error.details.useProvider) };
      }
      throw error;
    }
  }

  async upload(ws: string, file: { name: string; size: number; contentType: string }, bytes: Uint8Array): Promise<{ uploadId: string }> {
    const { body } = await this.cloud.request({ method: 'POST', path: '/v1/uploads', workspaceId: ws, body: file, idempotencyKey: writeKey('upload') });
    const putUrl = str(body.putUrl);
    const uploadId = str(body.id) ?? str(body.uploadId);
    if (!putUrl || !uploadId) throw new CloudError(502, 'invalid', 'Otterflo Cloud sent no upload address.');
    // The bytes go as the upload's `putHeaders` say (`content-type: application/octet-stream`); the URL is the credential.
    const putHeaders = body.putHeaders && typeof body.putHeaders === 'object' ? (body.putHeaders as Json) : {};
    const contentType = str(putHeaders['content-type']) ?? 'application/octet-stream';
    await this.cloud.request({ method: 'PUT', path: putUrl, raw: { bytes, contentType }, timeoutMs: 120_000 });
    return { uploadId };
  }

  async mailDiscovery(ws: string, email: string): Promise<MailDiscovery> {
    const { body } = await this.cloud.request({ method: 'POST', path: '/v1/mail-discovery', workspaceId: ws, body: { email } });
    const server = (value: unknown): MailDiscovery['imap'] => {
      const data = value && typeof value === 'object' ? (value as Json) : null;
      if (!data || typeof data.host !== 'string' || typeof data.port !== 'number') return null;
      return { host: data.host, port: data.port, security: data.security === 'starttls' ? 'starttls' : 'tls', ...(typeof data.username === 'string' ? { username: data.username } : {}) };
    };
    const auth = (body.auth && typeof body.auth === 'object' ? body.auth : {}) as Json;
    return {
      route: body.route === 'use_oauth' || body.route === 'unsupported' ? body.route : 'imap',
      provider: str(body.provider),
      useProvider: typeof body.useProvider === 'string' && /^[a-z0-9-]{1,40}$/.test(body.useProvider) ? body.useProvider : null,
      source: (str(body.source) as MailDiscovery['source']) ?? null,
      imap: server(body.imap),
      smtp: server(body.smtp),
      auth: { kind: auth.kind === 'app_password' ? 'app_password' : 'password', helpUrl: str(auth.helpUrl), steps: Array.isArray(auth.steps) ? auth.steps.filter((step): step is string => typeof step === 'string') : [] },
    };
  }

}
