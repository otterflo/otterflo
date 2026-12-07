import type { StorageTokenSource } from "@/lib/storage/client";
import type { StorageCredentials } from "@/lib/storage/token-manager";
import {
  CHANNEL_AWARENESS,
  cleanView,
  decodeFrame,
  encodeFrame,
  LIVE_CLOSE,
  liveProtocols,
  liveUrl,
  parseServerMessage,
  type ClientMessage,
  type ClientView,
  type LiveChannel,
  type LiveLimits,
  type PresenceState,
  type RoomServerMessage,
  type ServerMessage,
} from "./protocol";

/*
 * The live socket (contracts/live.md): one per tab, carrying the workspace's presence and the
 * rooms the tab joins. It says `hello` first, sends a fresh token in-band before the old one
 * expires, reconnects with the same tab id (so the server keeps the presence entry for 30 s and
 * faces don't flicker), joins its rooms again after a reconnect, and treats a minute without a
 * frame as a dead link once the server has shown it pings.
 *
 * Live is an extra: with live off on the server (404), unreachable, or a room refused, the app
 * keeps working on versions, as it did before (versions first).
 */

/**
 * `connecting`: the first connection. `live`: welcomed. `reconnecting`: dropped, waiting or
 * connecting again. `off`: the server runs with live off. `failed`: refused for good (4400, 4403).
 * `stopped`: `stop()` was called.
 */
export type LiveStatus = "idle" | "connecting" | "live" | "reconnecting" | "off" | "failed" | "stopped";

/** The parts of a browser `WebSocket` the client uses, so tests and the fake server can pass their own. */
export interface LiveSocket {
  binaryType?: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface LiveTokenSource extends StorageTokenSource {
  /** Called with each new token; the web app's manager refreshes a minute before expiry. */
  subscribe?(listener: (credentials: StorageCredentials | null) => void): () => void;
}

export type JoinRequest = Omit<Extract<ClientMessage, { t: "join" }>, "t" | "node">;

/** What a room hears from the client. */
export interface RoomListener {
  /** The join to send, read on every (re)join, so a room can offer the generation it holds. */
  joinRequest(): JoinRequest;
  /** `room`, `writer`, `outside`, `saved`, `left` and `error` for this node. */
  onMessage(message: RoomServerMessage): void;
  /** A binary frame for this node. */
  onFrame(channel: LiveChannel, payload: Uint8Array): void;
  /** The socket dropped; the room is joined again once the client is welcomed back. */
  onDisconnect(): void;
}

export interface LiveProblem {
  /** A close code, or an error code without a node. */
  code: number | string;
  message: string;
}

export interface LiveClientOptions {
  tokens: LiveTokenSource;
  /** 8 to 64 characters, stable for the tab's life. */
  tab: string;
  app?: "web" | "desktop";
  createSocket?: (url: string, protocols: string[]) => LiveSocket;
  /**
   * Whether `GET /v1/live` answers 404 (`LIVE=off`). Asked once, after the socket failed to open
   * twice in a row, since a browser can't see why an upgrade failed.
   */
  probe?: (storageUrl: string) => Promise<"off" | "unknown">;
  onStatusChange?: (status: LiveStatus) => void;
  onMessage?: (message: Extract<ServerMessage, { t: "welcome" | "people" }>) => void;
  onProblem?: (problem: LiveProblem) => void;
  /** Reconnect delays: doubling from `initialMs` up to `maxMs`, with jitter. */
  backoff?: { initialMs?: number; maxMs?: number };
  /** No frame for this long means the link is dead (once the server has pinged). */
  idleTimeoutMs?: number;
  /** No `welcome` this long after opening: try again. */
  welcomeTimeoutMs?: number;
  /** `view` updates wait this long for the next one. */
  viewDebounceMs?: number;
  now?: () => number;
  random?: () => number;
}

/** A connection that lasted this long and then got 4401 simply outlived its token. */
const TOKEN_LIFETIME_HINT_MS = 5_000;

/** Awareness frames a second, across rooms: under the server's 20. */
const AWARENESS_PER_SECOND = 18;

export class LiveClient {
  readonly #tokens: LiveTokenSource;
  readonly #tab: string;
  readonly #app: "web" | "desktop";
  readonly #createSocket: (url: string, protocols: string[]) => LiveSocket;
  readonly #probe: ((storageUrl: string) => Promise<"off" | "unknown">) | undefined;
  readonly #onStatusChange: ((status: LiveStatus) => void) | undefined;
  readonly #onMessage: LiveClientOptions["onMessage"];
  readonly #onProblem: ((problem: LiveProblem) => void) | undefined;
  readonly #initialDelay: number;
  readonly #maxDelay: number;
  readonly #idleTimeout: number;
  readonly #welcomeTimeout: number;
  readonly #viewDebounce: number;
  readonly #now: () => number;
  readonly #random: () => number;

  #status: LiveStatus = "idle";
  #running = false;
  #socket: LiveSocket | null = null;
  #socketToken: string | null = null;
  #welcomed = false;
  #session: string | null = null;
  #limits: LiveLimits | null = null;
  #openedAt: number | null = null;
  #everOpened = false;
  #attempt = 0;
  #authStreak = 0;
  #failedOpens = 0;
  #probed = false;
  #pinged = false;
  #generation = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #welcomeTimer: ReturnType<typeof setTimeout> | null = null;
  #viewTimer: ReturnType<typeof setTimeout> | null = null;
  #unsubscribeTokens: (() => void) | null = null;
  #freshToken: string | null = null;
  #awarenessTokens = AWARENESS_PER_SECOND;
  #awarenessAt = 0;
  #presence: { state: PresenceState; view: ClientView } = { state: "active", view: { activity: "files" } };
  #sentPresence: string | null = null;
  readonly #rooms = new Map<string, RoomListener>();

  constructor(options: LiveClientOptions) {
    this.#tokens = options.tokens;
    this.#tab = options.tab;
    this.#app = options.app ?? "web";
    this.#createSocket =
      options.createSocket ??
      ((url, protocols) => {
        const socket = new WebSocket(url, protocols);
        socket.binaryType = "arraybuffer";
        return socket as unknown as LiveSocket;
      });
    this.#probe = options.probe;
    this.#onStatusChange = options.onStatusChange;
    this.#onMessage = options.onMessage;
    this.#onProblem = options.onProblem;
    this.#initialDelay = options.backoff?.initialMs ?? 1_000;
    this.#maxDelay = options.backoff?.maxMs ?? 30_000;
    this.#idleTimeout = options.idleTimeoutMs ?? 60_000;
    this.#welcomeTimeout = options.welcomeTimeoutMs ?? 15_000;
    this.#viewDebounce = options.viewDebounceMs ?? 250;
    this.#now = options.now ?? (() => Date.now());
    this.#random = options.random ?? Math.random;
  }

  get status(): LiveStatus {
    return this.#status;
  }

  /** The server's id for this tab's session, once welcomed. */
  get session(): string | null {
    return this.#session;
  }

  get limits(): LiveLimits | null {
    return this.#limits;
  }

  get tab(): string {
    return this.#tab;
  }

  /** Welcomed and able to send. */
  get ready(): boolean {
    return this.#welcomed && this.#socket !== null;
  }

  start(): void {
    if (this.#running || this.#status === "off" || this.#status === "failed") return;
    this.#running = true;
    this.#attempt = 0;
    this.#authStreak = 0;
    this.#unsubscribeTokens = this.#tokens.subscribe?.((credentials) => this.#onToken(credentials)) ?? null;
    void this.#connect();
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#generation++;
    this.#clearTimers();
    this.#unsubscribeTokens?.();
    this.#unsubscribeTokens = null;
    const socket = this.#socket;
    this.#dropSocket();
    if (socket) socket.close(1000, "stopped");
    this.#setStatus("stopped");
  }

  /** Skips the backoff wait, for example when the browser comes back online. */
  reconnectNow(): void {
    if (!this.#running || this.#socket || !this.#retryTimer) return;
    this.#clearRetry();
    void this.#connect();
  }

  /** Where this tab is and whether the person is active. Sent after a short wait, and with every `hello`. */
  setPresence(state: PresenceState, view: ClientView): void {
    this.#presence = { state: state === "reconnecting" ? "active" : state, view: cleanView(view) };
    if (!this.ready) return;
    if (this.#viewTimer) return;
    this.#viewTimer = setTimeout(() => {
      this.#viewTimer = null;
      this.#sendPresence();
    }, this.#viewDebounce);
  }

  /** Joins a room now, and again after every reconnect, until the returned function is called. */
  openRoom(node: string, listener: RoomListener): () => void {
    const previous = this.#rooms.get(node);
    if (previous && previous !== listener) previous.onDisconnect();
    this.#rooms.set(node, listener);
    if (this.ready) this.#sendJoin(node, listener);
    return () => {
      if (this.#rooms.get(node) !== listener) return;
      this.#rooms.delete(node);
      if (this.ready) this.send({ t: "leave", node });
    };
  }

  /** Sends a message when welcomed; false when it couldn't. */
  send(message: ClientMessage): boolean {
    const socket = this.#socket;
    if (!socket || !this.#welcomed) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Sends a binary frame for a room when welcomed; false when it couldn't. Awareness frames share
   * a budget of 18 a second across rooms (the server allows 20): past it, false, and the room's
   * awareness tries again a moment later.
   */
  sendFrame(channel: LiveChannel, node: string, payload: Uint8Array): boolean {
    const socket = this.#socket;
    if (!socket || !this.#welcomed) return false;
    if (channel === CHANNEL_AWARENESS && !this.#takeAwarenessToken()) return false;
    const frame = encodeFrame(channel, node, payload);
    if (!frame) return false;
    try {
      socket.send(frame);
      return true;
    } catch {
      return false;
    }
  }

  #takeAwarenessToken(): boolean {
    const now = this.#now();
    this.#awarenessTokens = Math.min(AWARENESS_PER_SECOND, this.#awarenessTokens + ((now - this.#awarenessAt) / 1_000) * AWARENESS_PER_SECOND);
    this.#awarenessAt = now;
    if (this.#awarenessTokens < 1) return false;
    this.#awarenessTokens -= 1;
    return true;
  }

  async #connect(): Promise<void> {
    const generation = ++this.#generation;
    this.#setStatus(this.#everOpened || this.#attempt > 0 ? "reconnecting" : "connecting");

    let credentials: StorageCredentials;
    try {
      credentials = await this.#tokens.getToken();
    } catch {
      if (generation === this.#generation && this.#running) this.#scheduleRetry();
      return;
    }
    if (generation !== this.#generation || !this.#running) return;

    let socket: LiveSocket;
    try {
      socket = this.#createSocket(liveUrl(credentials.storageUrl), liveProtocols(credentials.token));
    } catch {
      this.#scheduleRetry();
      return;
    }
    this.#socket = socket;
    this.#socketToken = credentials.token;
    this.#openedAt = null;
    this.#welcomed = false;
    this.#pinged = false;
    const storageUrl = credentials.storageUrl;

    socket.onopen = () => {
      if (this.#socket !== socket) return;
      this.#openedAt = this.#now();
      this.#everOpened = true;
      this.#failedOpens = 0;
      const { state, view } = this.#presence;
      this.#sentPresence = presenceKey(state, view);
      try {
        socket.send(JSON.stringify({ t: "hello", tab: this.#tab, app: this.#app, state, view } satisfies ClientMessage));
      } catch {
        // The close event follows.
      }
      this.#clearWelcome();
      this.#welcomeTimer = setTimeout(() => {
        if (this.#socket !== socket || this.#welcomed) return;
        this.#dropSocket();
        socket.close(4000, "no welcome");
        this.#scheduleRetry();
      }, this.#welcomeTimeout);
    };

    socket.onmessage = (event) => {
      if (this.#socket !== socket) return;
      if (this.#pinged) this.#armIdle(socket);
      const data = event.data;
      if (typeof data === "string") {
        const message = parseServerMessage(data);
        if (message) this.#handle(message, socket);
        return;
      }
      const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
      if (!bytes) return;
      const frame = decodeFrame(bytes);
      if (!frame) return;
      this.#rooms.get(frame.node)?.onFrame(frame.channel, frame.payload);
    };

    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      const opened = this.#openedAt !== null;
      this.#dropSocket();
      if (!this.#running) return;
      this.#onClose(event.code, event.reason, opened, credentials.token, storageUrl);
    };

    // A close event always follows an error.
    socket.onerror = () => {};
  }

  #handle(message: ServerMessage, socket: LiveSocket): void {
    switch (message.t) {
      case "ping":
        if (!this.#pinged) {
          this.#pinged = true;
          this.#armIdle(socket);
        }
        return;
      case "welcome": {
        this.#clearWelcome();
        this.#welcomed = true;
        this.#session = message.session;
        this.#limits = message.limits;
        this.#attempt = 0;
        this.#onMessage?.(message);
        this.#setStatus("live");
        this.#sendFreshToken();
        // The presence may have moved on since `hello`.
        if (this.#sentPresence !== presenceKey(this.#presence.state, this.#presence.view)) this.#sendPresence();
        for (const [node, listener] of this.#rooms) this.#sendJoin(node, listener);
        return;
      }
      case "people":
        this.#onMessage?.(message);
        return;
      case "error":
        if (message.node) {
          this.#rooms.get(message.node)?.onMessage({ ...message, node: message.node });
          return;
        }
        this.#onProblem?.({ code: message.code, message: message.message });
        return;
      default:
        this.#rooms.get(message.node)?.onMessage(message);
    }
  }

  #onClose(code: number, reason: string, opened: boolean, token: string, storageUrl: string): void {
    switch (code) {
      case LIVE_CLOSE.badHello:
        // A bad `hello` is this client's fault: report it rather than loop.
        this.#fail({ code, message: reason || "The live server refused this client's hello." });
        return;
      case LIVE_CLOSE.forbidden:
        this.#fail({ code, message: reason || "The token is for another workspace or person." });
        return;
      case LIVE_CLOSE.token: {
        this.#tokens.invalidate(token);
        const livedFor = this.#openedAt === null ? 0 : this.#now() - this.#openedAt;
        if (livedFor >= TOKEN_LIFETIME_HINT_MS) this.#authStreak = 0;
        this.#authStreak++;
        // Usually the token simply ran out: a new one, at once.
        if (this.#authStreak === 1) {
          void this.#connect();
          return;
        }
        this.#scheduleRetry();
        return;
      }
      case LIVE_CLOSE.overloaded:
        this.#scheduleRetry(10_000 + this.#random() * 20_000);
        return;
      case LIVE_CLOSE.tooMany:
        this.#scheduleRetry(10_000);
        return;
      case LIVE_CLOSE.elsewhere:
        this.#onProblem?.({ code, message: reason || "Another storage instance holds this workspace's rooms." });
        this.#scheduleRetry();
        return;
      default:
        break;
    }
    if (!opened) {
      // Never opened: unreachable, or live is off (404 before the upgrade). Ask once.
      this.#failedOpens++;
      if (this.#failedOpens >= 2 && !this.#probed && this.#probe) {
        this.#probed = true;
        const generation = this.#generation;
        void this.#probe(storageUrl)
          .catch(() => "unknown" as const)
          .then((answer) => {
            if (generation !== this.#generation || !this.#running) return;
            if (answer === "off") {
              this.#running = false;
              this.#clearTimers();
              this.#setStatus("off");
            }
          });
      }
    }
    this.#scheduleRetry();
  }

  #fail(problem: LiveProblem): void {
    this.#running = false;
    this.#generation++;
    this.#clearTimers();
    this.#onProblem?.(problem);
    this.#setStatus("failed");
  }

  #onToken(credentials: StorageCredentials | null): void {
    if (!credentials) return;
    this.#freshToken = credentials.token;
    this.#sendFreshToken();
  }

  /** A token newer than the socket's goes in-band (contracts/live.md, `token`). */
  #sendFreshToken(): void {
    const token = this.#freshToken;
    if (!token || !this.ready || token === this.#socketToken) return;
    if (this.send({ t: "token", token })) this.#socketToken = token;
  }

  #sendJoin(node: string, listener: RoomListener): void {
    this.send({ t: "join", node, ...listener.joinRequest() });
  }

  #sendPresence(): void {
    const { state, view } = this.#presence;
    const key = presenceKey(state, view);
    if (key === this.#sentPresence) return;
    if (this.send({ t: "view", state, view })) this.#sentPresence = key;
  }

  /** Forgets the socket and tells the rooms; they join again after the next welcome. */
  #dropSocket(): void {
    const socket = this.#socket;
    this.#socket = null;
    this.#socketToken = null;
    const wasWelcomed = this.#welcomed;
    this.#welcomed = false;
    this.#clearIdle();
    this.#clearWelcome();
    if (this.#viewTimer) clearTimeout(this.#viewTimer);
    this.#viewTimer = null;
    if (socket) detach(socket);
    if (wasWelcomed) for (const listener of [...this.#rooms.values()]) listener.onDisconnect();
  }

  #scheduleRetry(delayMs?: number): void {
    this.#clearRetry();
    if (!this.#running) return;
    let delay = delayMs;
    if (delay === undefined) {
      const base = Math.min(this.#maxDelay, this.#initialDelay * 2 ** this.#attempt);
      delay = Math.round(base * (0.75 + this.#random() * 0.5));
    }
    this.#attempt++;
    this.#setStatus("reconnecting");
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#running) void this.#connect();
    }, delay);
  }

  #armIdle(socket: LiveSocket): void {
    this.#clearIdle();
    this.#idleTimer = setTimeout(() => {
      if (this.#socket !== socket) return;
      // Half-open (the laptop slept): replace it.
      this.#dropSocket();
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

  #clearWelcome(): void {
    if (this.#welcomeTimer) clearTimeout(this.#welcomeTimer);
    this.#welcomeTimer = null;
  }

  #clearTimers(): void {
    this.#clearRetry();
    this.#clearIdle();
    this.#clearWelcome();
    if (this.#viewTimer) clearTimeout(this.#viewTimer);
    this.#viewTimer = null;
  }

  #setStatus(status: LiveStatus): void {
    if (status === this.#status) return;
    this.#status = status;
    this.#onStatusChange?.(status);
  }
}

function presenceKey(state: PresenceState, view: ClientView): string {
  return `${state}\u0000${view.activity}\u0000${view.node ?? ""}`;
}

function detach(socket: LiveSocket): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
}

/** `GET /v1/live` without an upgrade: 404 means the server runs with live off. */
export async function probeLive(storageUrl: string, fetchImpl: typeof fetch = fetch): Promise<"off" | "unknown"> {
  try {
    const response = await fetchImpl(`${storageUrl.replace(/\/+$/, "")}/v1/live`, { method: "GET", credentials: "omit" });
    return response.status === 404 ? "off" : "unknown";
  } catch {
    return "unknown";
  }
}

/** A tab id: 8 to 64 characters, made once per page load. */
export function newTabId(): string {
  const crypto = globalThis.crypto;
  if (crypto.randomUUID) return crypto.randomUUID();
  return `tab-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (value) => value.toString(16).padStart(2, "0")).join("")}`;
}
