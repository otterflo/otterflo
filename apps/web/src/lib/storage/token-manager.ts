import type { StorageToken } from "@/lib/api/types";

/** A storage access token, ready to use (contracts/access-token.md). */
export interface StorageCredentials {
  token: string;
  /** Storage service base URL, without a trailing slash. */
  storageUrl: string;
  /** Local clock time (ms) when the token expires. */
  expiresAt: number;
  /** Local clock time (ms) from which the token is refreshed before use. */
  refreshAt: number;
}

export interface StorageTokenManagerOptions {
  /** Fetches a new token: `POST /v1/workspaces/:id/storage-token`. */
  fetchToken: () => Promise<StorageToken>;
  /** Used when a token arrives without `storageUrl`. */
  fallbackStorageUrl?: string;
  /** Refresh this long before expiry. Default one minute (contracts/product-api.md). */
  refreshMarginMs?: number;
  /**
   * Refresh in the background at `refreshAt`, so a token is ready before anyone needs it.
   * Default true.
   */
  autoRefresh?: boolean;
  now?: () => number;
}

const ONE_MINUTE = 60_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

type Listener = (credentials: StorageCredentials | null) => void;

/**
 * Keeps one storage access token per workspace. Tokens live ten minutes; this refreshes a
 * minute before expiry, shares one request between concurrent callers, and drops a token
 * the storage service rejected (`invalidate`).
 */
export class StorageTokenManager {
  readonly #fetchToken: () => Promise<StorageToken>;
  readonly #fallbackStorageUrl: string | undefined;
  readonly #margin: number;
  readonly #autoRefresh: boolean;
  readonly #now: () => number;
  readonly #listeners = new Set<Listener>();
  #current: StorageCredentials | null = null;
  #inflight: Promise<StorageCredentials> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #disposed = false;

  constructor(options: StorageTokenManagerOptions) {
    this.#fetchToken = options.fetchToken;
    this.#fallbackStorageUrl = options.fallbackStorageUrl;
    this.#margin = options.refreshMarginMs ?? ONE_MINUTE;
    this.#autoRefresh = options.autoRefresh ?? true;
    this.#now = options.now ?? (() => Date.now());
  }

  /** The current token if it is not due for refresh, otherwise a fresh one. */
  getToken(): Promise<StorageCredentials> {
    const current = this.#current;
    if (current && this.#now() < current.refreshAt) return Promise.resolve(current);
    return this.refresh();
  }

  /** Fetches a new token. Concurrent calls share one request. */
  refresh(): Promise<StorageCredentials> {
    if (this.#disposed) return Promise.reject(new Error("The storage token manager was disposed."));
    if (!this.#inflight) {
      this.#inflight = this.#load().finally(() => {
        this.#inflight = null;
      });
    }
    return this.#inflight;
  }

  /**
   * Forgets the current token, so the next `getToken` fetches a new one. Pass the token
   * that was rejected: if it has already been replaced, nothing happens.
   */
  invalidate(token?: string): void {
    if (token !== undefined && this.#current?.token !== token) return;
    this.#current = null;
    this.#clearTimer();
  }

  get current(): StorageCredentials | null {
    return this.#current;
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#disposed = true;
    this.#clearTimer();
    this.#current = null;
    this.#listeners.clear();
  }

  async #load(): Promise<StorageCredentials> {
    const requestedAt = this.#now();
    const raw = await this.#fetchToken();
    const credentials = toCredentials(raw, requestedAt, this.#margin, this.#fallbackStorageUrl);
    if (this.#disposed) return credentials;
    this.#current = credentials;
    this.#schedule(credentials);
    for (const listener of this.#listeners) listener(credentials);
    return credentials;
  }

  #schedule(credentials: StorageCredentials): void {
    this.#clearTimer();
    if (!this.#autoRefresh || this.#disposed) return;
    this.#setTimer(credentials.refreshAt - this.#now(), credentials);
  }

  #setTimer(delay: number, credentials: StorageCredentials): void {
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.refresh().catch(() => this.#retryLater(credentials));
    }, Math.max(0, delay));
  }

  /** A background refresh failed: try again while the token still works. */
  #retryLater(credentials: StorageCredentials): void {
    if (this.#disposed || this.#timer || this.#current !== credentials) return;
    const remaining = credentials.expiresAt - this.#now();
    if (remaining <= 0) return;
    this.#setTimer(Math.min(RETRY_MAX_MS, Math.max(RETRY_MIN_MS, remaining / 2)), credentials);
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

/**
 * Works out when a token expires on this device's clock. The JWT's lifetime (`exp - iat`)
 * is counted from when it was requested, so a device clock that is off by minutes still
 * refreshes on time. Tokens without readable claims fall back to `expiresAt`.
 */
export function toCredentials(
  raw: StorageToken,
  requestedAt: number,
  marginMs: number = ONE_MINUTE,
  fallbackStorageUrl?: string,
): StorageCredentials {
  const claims = decodeJwtClaims(raw.token);
  const lifetimeMs =
    typeof claims?.exp === "number" && typeof claims.iat === "number" && claims.exp > claims.iat
      ? (claims.exp - claims.iat) * 1000
      : null;
  const parsed = Date.parse(raw.expiresAt);
  const expiresAt = lifetimeMs !== null ? requestedAt + lifetimeMs : Number.isFinite(parsed) ? parsed : requestedAt;
  // Never refresh earlier than halfway through a token's life, so short-lived tokens
  // can't cause a refresh loop.
  const margin = Math.min(marginMs, Math.max(0, expiresAt - requestedAt) / 2);
  const storageUrl = (raw.storageUrl || fallbackStorageUrl || "").replace(/\/+$/, "");
  return { token: raw.token, storageUrl, expiresAt, refreshAt: expiresAt - margin };
}

/** The payload of a JWT, without verifying it (the storage service verifies tokens). */
export function decodeJwtClaims(jwt: string): Record<string, unknown> | null {
  const payload = jwt.split(".")[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
