// PrimaryAPI's REST API, for real (contracts/plugins.md, "The PrimaryAPI client"). Never used in
// tests: the e2e suites and development use the fake. Framework-free.
import {
  type PaApi,
  type PaConnectedApp,
  type PaCredentialsResult,
  type PaInvite,
  type PaKeyInfo,
  type PaMailLogin,
  type PaProvider,
  type PaQuote,
  type PaRunOptions,
  type PaRunResult,
  PrimaryApiError,
  type PrimaryApiClient,
} from './primaryapi-client.js';

const TIMEOUT_MS = 30_000;
const CACHE_MS = 10 * 60_000;

type Json = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function toConnectedApp(raw: Json): PaConnectedApp {
  const status = str(raw.status);
  return {
    id: String(raw.id),
    provider: String(raw.provider),
    label: str(raw.label) ?? '',
    customId: str(raw.customId),
    status: status === 'needs_reauth' || status === 'revoked' ? status : 'active',
    inviteId: str(raw.inviteId),
    accountKind: str(raw.accountKind),
  };
}

export function toApi(raw: Json): PaApi | null {
  const access = raw.access as Json | undefined;
  if (!access || access.kind !== 'connection' || typeof access.provider !== 'string') return null;
  return {
    sku: String(raw.sku),
    title: str(raw.title) ?? String(raw.sku),
    summary: str(raw.summary) ?? '',
    provider: access.provider,
    capabilities: Array.isArray(access.capabilities) ? access.capabilities.filter((c): c is string => typeof c === 'string') : [],
    writes: raw.writes === true,
    writesIf: raw.writes === true ? str(raw.writesIf) : null,
    inputSchema: (raw.inputSchema as Json) ?? {},
    outputSchema: (raw.outputSchema as Json) ?? {},
    examples: Array.isArray(raw.examples) ? (raw.examples as Array<{ input: Json }>).filter((e) => e && typeof e.input === 'object') : [],
    fromCredits: num(raw.fromCredits, 1),
    maxCredits: num(raw.maxCredits, num(raw.fromCredits, 1)),
    notes: str(raw.notes),
  };
}

function runResult(status: number, body: Json): PaRunResult {
  if (status === 202 || body.status === 'running' || body.status === 'queued') {
    return { status: 'running', requestId: String(body.requestId), retryAfterSeconds: num(body.retryAfterSeconds, 5) };
  }
  const result = (body.result as Json | undefined) ?? body;
  const output = (result.output as Json | undefined) ?? { found: false, data: null };
  return {
    status: 'done',
    output: { found: output.found === true, data: output.data ?? null, ...(typeof output.reason === 'string' ? { reason: output.reason } : {}) },
    credits: num(result.credits),
    items: num(result.items),
    requestId: String(result.requestId ?? body.requestId),
    nextCursor: str(result.nextCursor),
  };
}

export class LivePrimaryApiClient implements PrimaryApiClient {
  private providersCache: { at: number; value: PaProvider[] } | null = null;
  private catalogCache: { at: number; value: PaApi[] } | null = null;

  constructor(private readonly options: { baseUrl: string; userAgent?: string }) {}

  private async call(method: string, path: string, init: { key?: string | null; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}) {
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': this.options.userAgent ?? 'Otterflo', ...init.headers };
    if (init.key) headers.authorization = `Bearer ${init.key}`;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS + 30_000)]) : AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new PrimaryApiError(0, 'unreachable', "PrimaryAPI can't be reached right now.");
    }
    const text = await response.text();
    let body: Json = {};
    try {
      body = text ? (JSON.parse(text) as Json) : {};
    } catch {
      body = {};
    }
    if (response.status >= 400 || (response.status >= 300 && response.status < 400)) {
      const retry = Number(response.headers.get('retry-after'));
      throw new PrimaryApiError(
        response.status,
        str(body.code) ?? (response.status === 401 ? 'unauthorized' : 'failed'),
        (str(body.error) ?? str(body.message) ?? `PrimaryAPI answered ${response.status}.`).slice(0, 500),
        (body.details as Json | undefined) ?? null,
        Number.isFinite(retry) && retry > 0 ? retry : null,
      );
    }
    return { status: response.status, body };
  }

  async providers(key: string | null): Promise<PaProvider[]> {
    if (this.providersCache && Date.now() - this.providersCache.at < CACHE_MS) return this.providersCache.value;
    const { body } = await this.call('GET', '/v1/connected-apps/providers', { key });
    const value = ((body.items as Json[]) ?? []).map((raw) => ({
      id: String(raw.id),
      name: str(raw.name) ?? String(raw.id),
      available: raw.available === true,
      authMethods: Array.isArray(raw.authMethods) ? raw.authMethods.filter((m): m is string => typeof m === 'string') : raw.available ? ['oauth2'] : [],
      ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
    }));
    this.providersCache = { at: Date.now(), value };
    return value;
  }

  async catalog(): Promise<PaApi[]> {
    if (this.catalogCache && Date.now() - this.catalogCache.at < CACHE_MS) return this.catalogCache.value;
    const { body } = await this.call('GET', '/v1/catalog');
    const apis = Array.isArray(body.apis) ? (body.apis as Json[]) : Array.isArray(body.items) ? (body.items as Json[]) : [];
    const value = apis.map(toApi).filter((api): api is PaApi => api !== null);
    this.catalogCache = { at: Date.now(), value };
    return value;
  }

  async quote(key: string, sku: string, input: Json): Promise<PaQuote> {
    const { body } = await this.call('POST', `/v1/quote/${encodeURIComponent(sku)}`, { key, body: input });
    return { sku, credits: num(body.credits), maxCredits: num(body.maxCredits, num(body.credits)), writes: typeof body.writes === 'boolean' ? body.writes : null };
  }

  async run(key: string, sku: string, input: Json, options: PaRunOptions): Promise<PaRunResult> {
    const query = new URLSearchParams();
    if (options.fields?.length) query.set('fields', options.fields.join(','));
    if (options.maxItems) query.set('max_items', String(options.maxItems));
    const { status, body } = await this.call('POST', `/v1/run/${encodeURIComponent(sku)}${query.size ? `?${query}` : ''}`, {
      key,
      body: input,
      headers: { 'idempotency-key': options.idempotencyKey, prefer: `wait=${options.waitSeconds}` },
      signal: options.signal,
    });
    return runResult(status, body);
  }

  async request(key: string, requestId: string, trim: { fields?: string[]; maxItems?: number }): Promise<PaRunResult> {
    const query = new URLSearchParams();
    if (trim.fields?.length) query.set('fields', trim.fields.join(','));
    if (trim.maxItems) query.set('max_items', String(trim.maxItems));
    const { status, body } = await this.call('GET', `/v1/requests/${encodeURIComponent(requestId)}${query.size ? `?${query}` : ''}`, { key });
    return runResult(status, body);
  }

  async createInvite(key: string, provider: string, input: { customId: string; redirectUrl: string; expiresInDays: number }): Promise<PaInvite> {
    const { body } = await this.call('POST', `/v1/connected-apps/${encodeURIComponent(provider)}/invites`, {
      key,
      body: { capabilities: [], customId: input.customId, redirectUrl: input.redirectUrl, expiresInDays: input.expiresInDays },
    });
    const url = str(body.url);
    let continueUrl = str(body.continueUrl);
    // Until PrimaryAPI answers it on create (item 4): the public preview has it.
    const token = url ? decodeURIComponent(url.replace(/\/+$/, '').split('/').pop() ?? '') : '';
    if (!continueUrl && token) {
      const preview = await this.call('GET', `/v1/connect/${encodeURIComponent(token)}`).catch(() => null);
      continueUrl = preview ? str(preview.body.continueUrl) : null;
    }
    return {
      id: String(body.id),
      provider,
      customId: str(body.customId),
      status: (str(body.status) as PaInvite['status']) ?? 'pending',
      url,
      continueUrl,
      expiresAt: str(body.expiresAt) ?? new Date(Date.now() + 86_400_000).toISOString(),
    };
  }

  async revokeInvite(key: string, inviteId: string): Promise<void> {
    await this.call('DELETE', `/v1/connected-apps/invites/${encodeURIComponent(inviteId)}`, { key });
  }

  async connectedApp(key: string, id: string): Promise<PaConnectedApp | null> {
    try {
      const { body } = await this.call('GET', `/v1/connected-apps/${encodeURIComponent(id)}`, { key });
      return toConnectedApp(body);
    } catch (error) {
      if (error instanceof PrimaryApiError && error.status === 404) return null;
      throw error;
    }
  }

  async setCustomId(key: string, id: string, customId: string): Promise<void> {
    await this.call('PATCH', `/v1/connected-apps/${encodeURIComponent(id)}`, { key, body: { customId } });
  }

  async revokeConnectedApp(key: string, id: string): Promise<void> {
    try {
      await this.call('DELETE', `/v1/connected-apps/${encodeURIComponent(id)}`, { key });
    } catch (error) {
      if (error instanceof PrimaryApiError && error.status === 404) return;
      throw error;
    }
  }

  async connectWithKey(key: string, provider: string, input: { apiKey: string; customId: string }): Promise<PaConnectedApp> {
    const { body } = await this.call('POST', `/v1/connected-apps/${encodeURIComponent(provider)}/api-key`, {
      key,
      body: { apiKey: input.apiKey, customId: input.customId, capabilities: [] },
    });
    return toConnectedApp((body.connection as Json) ?? body);
  }

  async connectWithCredentials(key: string, input: PaMailLogin & { customId: string; dryRun: boolean }): Promise<PaCredentialsResult> {
    try {
      const { body } = await this.call('POST', '/v1/connected-apps/imap/credentials', { key, body: { ...input, capabilities: [] } });
      const checks = (body.checks as PaCredentialsResult['checks']) ?? [];
      if (body.dryRun === true) return { dryRun: true, ok: body.ok === true, reason: null, checks };
      return { dryRun: false, ok: true, connectedApp: toConnectedApp((body.connection as Json) ?? body), checks };
    } catch (error) {
      // A failed check: 400 with the stage and reason, and every step (item 13).
      if (error instanceof PrimaryApiError && error.status === 400 && error.details && Array.isArray(error.details.checks)) {
        return { dryRun: true, ok: false, reason: str(error.details.reason), checks: error.details.checks as PaCredentialsResult['checks'] };
      }
      throw error;
    }
  }

  async checkKey(key: string): Promise<PaKeyInfo> {
    // Until PrimaryAPI has key introspection (item 6): the signing secret needs a key with full access.
    await this.call('GET', '/v1/webhooks/secret', { key });
    return { workspaceName: null, plan: null };
  }

  async balance(key: string): Promise<{ credits: number; creditPriceUsd: number }> {
    const { body } = await this.call('GET', '/v1/balance', { key });
    return { credits: num(body.credits), creditPriceUsd: num(body.creditPriceUsd) };
  }

  async webhookSecret(key: string): Promise<string> {
    const { body } = await this.call('GET', '/v1/webhooks/secret', { key });
    const secret = str(body.secret);
    if (!secret) throw new PrimaryApiError(502, 'failed', 'PrimaryAPI sent no webhook signing secret.');
    return secret;
  }

  async createWebhookEndpoint(key: string, input: { url: string; events: string[]; description: string }): Promise<{ id: string }> {
    const { body } = await this.call('POST', '/v1/webhook-endpoints', { key, body: input });
    return { id: String(body.id) };
  }

  async deleteWebhookEndpoint(key: string, id: string): Promise<void> {
    try {
      await this.call('DELETE', `/v1/webhook-endpoints/${encodeURIComponent(id)}`, { key });
    } catch (error) {
      if (error instanceof PrimaryApiError && error.status === 404) return;
      throw error;
    }
  }
}
