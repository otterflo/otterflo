// The base client every Otterflo Cloud service uses (contracts/cloud-services.md, "The wire"): it
// adds the link's credentials (the instance key, or hosted's service token), `Otterflo-Server`,
// `Otterflo-Version`, `Otterflo-Workspace` on workspace routes and `Idempotency-Key` on writes;
// times out after 30 seconds (55 with `Prefer: wait`); follows no redirects; and turns every
// refusal into a CloudError. It never logs a key, a token, an input or an output. Framework-free.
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
        await this.options.ensureWorkspace(request.workspaceId, true);
        return this.once<T>(request);
      }
      throw error;
    }
  }

  private async once<T>(request: CloudRequest): Promise<CloudResponse<T>> {
    const auth = request.auth ?? 'link';
    const credentials = auth === 'none' ? null : auth === 'link' ? await this.options.credentials() : auth.credentials;
    if (auth !== 'none' && !credentials) throw notLinked();
    if (request.workspaceId && this.options.ensureWorkspace) await this.options.ensureWorkspace(request.workspaceId, false);

    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `Otterflo/${this.options.version}`, [CLOUD_HEADERS.version]: this.options.version };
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
      response = await this.options.transport({ method: request.method, url: url.toString(), headers, body, timeoutMs, signal: request.signal });
    } catch (error) {
      if (request.signal?.aborted) throw error;
      if (credentials && auth === 'link') this.options.observe?.({ status: 0, code: 'unreachable', requestId: null });
      throw new CloudError(0, 'unreachable', "Otterflo Cloud can't be reached right now.");
    }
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
    return { status: response.status, body: parsed as T, headers: response.headers, requestId };
  }
}
