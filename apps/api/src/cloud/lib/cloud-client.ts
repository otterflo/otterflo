// The base client every Otterflo Cloud service uses (contracts/cloud-services.md, "The wire"): it
// adds the link's credentials (the instance key, or hosted's service token), `Otterflo-Server`,
// `Otterflo-Version`, `Otterflo-Workspace` on workspace routes and `Idempotency-Key` on writes;
// times out after 30 seconds (55 with `Prefer: wait`); follows no redirects; and turns every
// refusal into a CloudError. It never logs a key, a token, an input or an output. Framework-free.
import { neverConnected } from '../../common/lib/never-connected.js';
import { CLOUD_HEADERS, CloudError, notLinked } from './cloud-wire.js';
import type { CloudTransport, TransportResponse } from './cloud-transport.js';

type Json = Record<string, unknown>;

export interface CloudCredentials {
  /** `Bearer <key or service token>`. */
  authorization: string;
  serverId: string;
}

export interface CloudRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Under the cloud's base, such as `/v1/instance`; or a whole URL the cloud gave (an upload's `putUrl`). */
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Raw bytes instead of JSON (an upload's PUT), with their type. */
  raw?: { bytes: Uint8Array; contentType: string };
  /** A workspace route: `Otterflo-Workspace`, registered with the cloud first. */
  workspaceId?: string | null;
  idempotencyKey?: string;
  /** `Prefer: wait=N` (a call, the events' long poll is a query instead). */
  waitSeconds?: number;
  /** More headers (`if-none-match` for the API list's ETag); never `authorization`. */
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** `none`: a public route (the link code exchange). `credentials`: these, not the link's (a key being checked). */
  auth?: 'link' | 'none' | { credentials: CloudCredentials };
}

export interface CloudResponse<T = Json> {
  status: number;
  body: T;
  headers: Record<string, string>;
  requestId: string | null;
}

export interface CloudClientOptions {
  baseUrl: string;
  transport: CloudTransport;
  version: string;
  /** The link's credentials now, or null: requests that need them fail `not_linked`. */
  credentials(): Promise<CloudCredentials | null>;
  /** Before a workspace route: registers the workspace with the cloud when it needs it. */
  ensureWorkspace?(workspaceId: string, force: boolean): Promise<void>;
  /** Every answer the link's credentials got, or none: how the link keeps its status. */
  observe?(outcome: { status: number; code: string | null; requestId: string | null }): void;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export class CloudClient {
  constructor(private readonly options: CloudClientOptions) {}

  get baseUrl(): string {
    return this.options.baseUrl;
  }

  async request<T = Json>(request: CloudRequest): Promise<CloudResponse<T>> {
    try {
      return await this.once<T>(request);
    } catch (error) {
      // A workspace the cloud doesn't know yet (a new one, or the cloud lost it): register it and try once more.
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace === 'not_registered' && request.workspaceId && this.options.ensureWorkspace) {
        await this.registered(request.workspaceId, true);
        return this.once<T>(request);
      }
      throw error;
    }
  }

  /**
   * A request whose answer comes back as it is, any status, when it carries `upstreamHeader`: the
   * GitHub service's REST pass-through answers GitHub's own answers so (`Otterflo-Upstream:
   * github`). An answer without it is the cloud's own, and a refusal throws CloudError as
   * `request` does. `headers` go with the request (never `authorization`); `maxBytes` reads only
   * the answer's first bytes (`bytes`).
   */
  async passThrough(request: CloudRequest & { headers?: Record<string, string>; upstreamHeader: string; maxBytes?: number }): Promise<TransportResponse> {
    const attempt = async (): Promise<TransportResponse> => {
      const { response, credentials, auth } = await this.send(request, { headers: request.headers, maxBytes: request.maxBytes });
      if (response.headers[request.upstreamHeader.toLowerCase()] === undefined) {
        // The cloud's own answer: a refusal throws.
        this.answer(response, credentials, auth);
        return response;
      }
      if (credentials && auth === 'link') this.options.observe?.({ status: 200, code: null, requestId: response.headers[CLOUD_HEADERS.requestId] ?? null });
      return response;
    };
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && error.details?.workspace === 'not_registered' && request.workspaceId && this.options.ensureWorkspace) {
        await this.registered(request.workspaceId, true);
        return attempt();
      }
      throw error;
    }
  }

  private async once<T>(request: CloudRequest): Promise<CloudResponse<T>> {
    const { response, credentials, auth } = await this.send(request, { headers: request.headers });
    const parsed = this.answer(response, credentials, auth);
    return { status: response.status, body: parsed as T, headers: response.headers, requestId: response.headers[CLOUD_HEADERS.requestId] ?? null };
  }

  /** The answer's JSON, after noting it for the link; a refusal throws CloudError. */
  private answer(response: TransportResponse, credentials: CloudCredentials | null, auth: NonNullable<CloudRequest['auth']>): Json {
    const requestId = response.headers[CLOUD_HEADERS.requestId] ?? null;
    let parsed: Json = {};
    try {
      parsed = response.text ? (JSON.parse(response.text) as Json) : {};
    } catch {
      parsed = {};
    }
    if (response.status >= 300) {
      const error = (parsed.error ?? {}) as Json;
      const code = str(error.code) ?? (response.status === 401 ? 'unauthorized' : response.status >= 500 ? 'unavailable' : response.status >= 300 && response.status < 400 ? 'redirect' : 'failed');
      const details = (error.details as Json | undefined) ?? null;
      const retry = Number(response.headers['retry-after'] ?? (details?.retryAfterSeconds as number | undefined));
      if (credentials && auth === 'link') this.options.observe?.({ status: response.status, code, requestId });
      throw new CloudError(
        response.status,
        code,
        (str(error.message) ?? `Otterflo Cloud answered ${response.status}.`).slice(0, 500),
        details,
        Number.isFinite(retry) && retry > 0 ? retry : null,
        requestId,
      );
    }
    if (credentials && auth === 'link') this.options.observe?.({ status: response.status, code: null, requestId });
    return parsed;
  }

  /** Registers the workspace first. When that fails, the request that needed it was never sent, and its error says so. */
  private async registered(workspaceId: string, force: boolean): Promise<void> {
    try {
      await this.options.ensureWorkspace?.(workspaceId, force);
    } catch (error) {
      if (!(error instanceof CloudError)) throw error;
      throw new CloudError(error.status, error.code, error.message, error.details, error.retryAfterSeconds, error.requestId, true);
    }
  }

  /** Sends one request with the link's headers; throws CloudError `unreachable` when nothing answered. */
  private async send(
    request: CloudRequest,
    extra: { headers?: Record<string, string>; maxBytes?: number } = {},
  ): Promise<{ response: TransportResponse; credentials: CloudCredentials | null; auth: NonNullable<CloudRequest['auth']> }> {
    const auth = request.auth ?? 'link';
    const credentials = auth === 'none' ? null : auth === 'link' ? await this.options.credentials() : auth.credentials;
    if (auth !== 'none' && !credentials) throw notLinked();
    if (request.workspaceId) await this.registered(request.workspaceId, false);

    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `Otterflo/${this.options.version}`, [CLOUD_HEADERS.version]: this.options.version };
    for (const [name, value] of Object.entries(extra.headers ?? {})) if (name.toLowerCase() !== 'authorization') headers[name.toLowerCase()] = value;
    if (credentials) {
      headers.authorization = credentials.authorization;
      headers[CLOUD_HEADERS.server] = credentials.serverId;
    }
    if (request.workspaceId) headers[CLOUD_HEADERS.workspace] = request.workspaceId;
    if (request.idempotencyKey) headers[CLOUD_HEADERS.idempotencyKey] = request.idempotencyKey;
    if (request.waitSeconds) headers[CLOUD_HEADERS.prefer] = `wait=${request.waitSeconds}`;
    let body: string | Uint8Array | undefined;
    if (request.raw) {
      headers['content-type'] = request.raw.contentType;
      body = request.raw.bytes;
    } else if (request.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(request.body);
    }

    const absolute = /^https?:\/\//.test(request.path);
    const url = new URL(absolute ? request.path : `${this.options.baseUrl}${request.path}`);
    for (const [name, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
    }
    // An upload's own address takes no credentials of ours.
    if (absolute && !url.href.startsWith(this.options.baseUrl)) {
      delete headers.authorization;
      delete headers[CLOUD_HEADERS.server];
    }

    const timeoutMs = request.timeoutMs ?? (request.waitSeconds ? DEFAULT_TIMEOUT_MS + request.waitSeconds * 1000 : DEFAULT_TIMEOUT_MS);
    let response: TransportResponse;
    try {
      response = await this.options.transport({
        method: request.method,
        url: url.toString(),
        headers,
        body,
        timeoutMs,
        signal: request.signal,
        ...(extra.maxBytes !== undefined ? { maxBytes: extra.maxBytes } : {}),
      });
    } catch (error) {
      if (request.signal?.aborted) throw error;
      if (credentials && auth === 'link') this.options.observe?.({ status: 0, code: 'unreachable', requestId: null });
      throw new CloudError(0, 'unreachable', "Otterflo Cloud can't be reached right now.", null, null, null, neverConnected(error));
    }
    return { response, credentials, auth };
  }
}
