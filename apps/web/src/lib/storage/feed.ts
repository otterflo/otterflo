import type { StorageTokenSource } from "./client";
import type { FeedEvent, FeedMessage } from "./types";

/** The storage service closes the feed with this code when the token expires. */
export const TOKEN_EXPIRED_CLOSE_CODE = 4401;

/** The server can no longer replay from the client's cursor: reload the whole tree. */
export const RELOAD_REQUIRED_CLOSE_CODE = 4410;

/**
 * `connecting`: first connection. `live`: open. `reconnecting`: the connection dropped and
 * the client is waiting or connecting again. `stopped`: `stop()` was called.
 */
export type FeedStatus = "idle" | "connecting" | "live" | "reconnecting" | "stopped";

/** The parts of a browser `WebSocket` the feed uses, so tests can pass a fake. */
export interface FeedSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface FeedClientOptions {
  tokens: StorageTokenSource;
  /** The last cursor the client has seen. Read on every (re)connect. */
  getCursor: () => string | null;
  onEvent: (event: FeedEvent) => void;
  onStatusChange?: (status: FeedStatus) => void;
  /**
   * The server closed with 4410: the cursor is too old to replay from. The feed stops; the
   * caller reloads the full tree and calls `start()` again with the new cursor. Without this
   * handler the feed keeps retrying.
   */
  onReloadRequired?: () => void;
  createSocket?: (url: string, protocols: string[]) => FeedSocket;
  /** Reconnect delays: doubling from `initialMs` up to `maxMs`, with jitter. */
  backoff?: { initialMs?: number; maxMs?: number };
  /** No message (not even a ping, sent every 25 s) for this long means the link is dead. */
  idleTimeoutMs?: number;
  now?: () => number;
  random?: () => number;
}

/** A connection that lasted this long and then got 4401 simply outlived its token. */
const TOKEN_LIFETIME_HINT_MS = 5_000;

/** The subprotocol the feed speaks; the server answers with it. */
export const FEED_PROTOCOL = "otterflo.feed";

/** `ws(s)://…/v1/feed?since=<cursor>`. The token never goes in the URL, which proxies log. */
export function feedUrl(storageUrl: string, cursor: string | null): string {
  const url = new URL(`${storageUrl.replace(/\/+$/, "")}/v1/feed`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (cursor) url.searchParams.set("since", cursor);
  return url.toString();
}

/**
 * The subprotocols to offer. A browser can't set headers on a WebSocket, so the access token
 * rides along as a second one, `bearer.<token>`, in the `Sec-WebSocket-Protocol` header.
 */
export function feedProtocols(token: string): string[] {
  return [FEED_PROTOCOL, `bearer.${token}`];
}

/**
 * The live change feed (contracts/change-events.md). It reconnects from the last cursor
 * after any drop, fetches a fresh token when the server closes with 4401, and backs off
 * while the service is unreachable.
 */
export class FeedClient {
  readonly #tokens: StorageTokenSource;
  readonly #getCursor: () => string | null;
  readonly #onEvent: (event: FeedEvent) => void;
  readonly #onStatusChange: ((status: FeedStatus) => void) | undefined;
  readonly #onReloadRequired: (() => void) | undefined;
  readonly #createSocket: (url: string, protocols: string[]) => FeedSocket;
  readonly #initialDelay: number;
  readonly #maxDelay: number;
  readonly #idleTimeout: number;
  readonly #now: () => number;
  readonly #random: () => number;

  #status: FeedStatus = "idle";
  #running = false;
  #socket: FeedSocket | null = null;
  #openedAt: number | null = null;
  #everOpened = false;
  /** Failed attempts since the last successful open. */
  #attempt = 0;
  /** 4401 closes in a row that came soon after opening. */
  #authStreak = 0;
  /** Bumped by every connect and stop, so a slow token fetch can't open a stale socket. */
  #generation = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: FeedClientOptions) {
    this.#tokens = options.tokens;
    this.#getCursor = options.getCursor;
    this.#onEvent = options.onEvent;
    this.#onStatusChange = options.onStatusChange;
    this.#onReloadRequired = options.onReloadRequired;
    this.#createSocket =
      options.createSocket ?? ((url, protocols) => new WebSocket(url, protocols) as unknown as FeedSocket);
    this.#initialDelay = options.backoff?.initialMs ?? 1_000;
    this.#maxDelay = options.backoff?.maxMs ?? 30_000;
    this.#idleTimeout = options.idleTimeoutMs ?? 60_000;
    this.#now = options.now ?? (() => Date.now());
    this.#random = options.random ?? Math.random;
  }

  get status(): FeedStatus {
    return this.#status;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#attempt = 0;
    this.#authStreak = 0;
    void this.#connect();
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#generation++;
    this.#clearRetry();
    this.#clearIdle();
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      detach(socket);
      socket.close(1000, "stopped");
    }
    this.#setStatus("stopped");
  }

  /** Skips the backoff wait, for example when the browser comes back online. */
  reconnectNow(): void {
    if (!this.#running || this.#socket || !this.#retryTimer) return;
    this.#clearRetry();
    void this.#connect();
  }

  async #connect(): Promise<void> {
    const generation = ++this.#generation;
    this.#setStatus(this.#everOpened || this.#attempt > 0 ? "reconnecting" : "connecting");

    let credentials;
    try {
      credentials = await this.#tokens.getToken();
    } catch {
      if (generation === this.#generation && this.#running) this.#scheduleRetry();
      return;
    }
    if (generation !== this.#generation || !this.#running) return;

    let socket: FeedSocket;
    try {
      socket = this.#createSocket(feedUrl(credentials.storageUrl, this.#getCursor()), feedProtocols(credentials.token));
    } catch {
      this.#scheduleRetry();
      return;
    }
    this.#socket = socket;
    this.#openedAt = null;

    socket.onopen = () => {
      if (this.#socket !== socket) return;
      this.#openedAt = this.#now();
      this.#everOpened = true;
      this.#attempt = 0;
      this.#setStatus("live");
      this.#armIdle(socket);
    };

    socket.onmessage = (message) => {
      if (this.#socket !== socket) return;
      this.#armIdle(socket);
      const parsed = parseMessage(message.data);
      if (parsed?.type !== "event") return;
      try {
        this.#onEvent(parsed.event);
      } catch (error) {
        // A failing handler must not take the feed down; surface it asynchronously.
        queueMicrotask(() => {
          throw error;
        });
      }
    };

    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#clearIdle();
      if (!this.#running) return;

      if (event.code === RELOAD_REQUIRED_CLOSE_CODE && this.#onReloadRequired) {
        // Replaying from this cursor is no longer possible: hand over to a full reload.
        this.#running = false;
        this.#generation++;
        this.#clearRetry();
        this.#setStatus("reconnecting");
        this.#onReloadRequired();
        return;
      }

      if (event.code === TOKEN_EXPIRED_CLOSE_CODE) {
        this.#tokens.invalidate(credentials.token);
        const livedFor = this.#openedAt === null ? 0 : this.#now() - this.#openedAt;
        if (livedFor >= TOKEN_LIFETIME_HINT_MS) this.#authStreak = 0;
        this.#authStreak++;
        // The usual case: the token ran out. Reconnect at once, from the last cursor.
        if (this.#authStreak === 1) {
          void this.#connect();
          return;
        }
      }
      this.#scheduleRetry();
    };

    // A close event always follows an error.
    socket.onerror = () => {};
  }

  #scheduleRetry(): void {
    this.#clearRetry();
    const base = Math.min(this.#maxDelay, this.#initialDelay * 2 ** this.#attempt);
    this.#attempt++;
    const delay = Math.round(base * (0.75 + this.#random() * 0.5));
    this.#setStatus("reconnecting");
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#running) void this.#connect();
    }, delay);
  }

  #armIdle(socket: FeedSocket): void {
    this.#clearIdle();
    this.#idleTimer = setTimeout(() => {
      if (this.#socket !== socket) return;
      // Half-open connection (for example after the laptop slept): replace it.
      this.#socket = null;
      detach(socket);
      socket.close(4000, "idle");
      this.#scheduleRetry();
    }, this.#idleTimeout);
  }

  #clearRetry(): void {
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  #clearIdle(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }

  #setStatus(status: FeedStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#onStatusChange?.(status);
  }
}

function detach(socket: FeedSocket): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
}

function parseMessage(data: unknown): FeedMessage | null {
  if (typeof data !== "string") return null;
  try {
    const message: unknown = JSON.parse(data);
    if (!message || typeof message !== "object") return null;
    const { type, event } = message as { type?: unknown; event?: unknown };
    if (type === "ping") return { type: "ping" };
    if (type === "event" && event && typeof event === "object") return { type: "event", event: event as FeedEvent };
    return null;
  } catch {
    return null;
  }
}
