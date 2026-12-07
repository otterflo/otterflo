import { parseRunEvent, FINAL_EVENT_TYPES, type RunEvent } from "./run-types";
import { SseParser } from "./sse";

/**
 * - `connecting`: first connection. `live`: reading events. `reconnecting`: the connection
 *   dropped; waiting, then connecting again with `?since=`.
 * - `ended`: the run's last event arrived; the stream is done for good.
 * - `hidden`: 403, the run's content isn't for this person (an admin on someone's chat run).
 * - `not_found`: 404. `unauthorized`: 401, the session ended. `stopped`: `stop()` was called.
 */
export type RunStreamStatus =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "ended"
  | "hidden"
  | "not_found"
  | "unauthorized"
  | "stopped";

export interface RunStreamOptions {
  /** The product API, without a trailing slash. */
  apiUrl: string;
  runId: string;
  /** The last `seq` the caller has applied. Read on every (re)connect, as `?since=`. */
  getSince: () => number;
  onEvent: (event: RunEvent) => void;
  onStatusChange?: (status: RunStreamStatus) => void;
  fetch?: typeof fetch;
  /** Reconnect delays: doubling from `initialMs` up to `maxMs`, with a little jitter. */
  backoff?: { initialMs?: number; maxMs?: number };
  /** The API sends a comment every 25 s; nothing for this long means the link is dead. */
  idleTimeoutMs?: number;
  random?: () => number;
  /** The clock that dates events the server sends without a time (ms). */
  now?: () => number;
}

/** `…/v1/runs/:runId/events?since=<seq>`. */
export function runEventsUrl(apiUrl: string, runId: string, since: number): string {
  return `${apiUrl.replace(/\/+$/, "")}/v1/runs/${encodeURIComponent(runId)}/events?since=${Math.max(0, Math.floor(since))}`;
}

/**
 * A run's events (contracts/agent-runs.md, "Events"): read over `fetch`, parsed and handed over
 * in order. After a network drop, a server error or a silent link it reconnects with
 * `?since=<last seq>`, backing off; it stops for good after `run.finished` or `run.failed`.
 */
export class RunStreamClient {
  readonly #options: RunStreamOptions;
  readonly #fetch: typeof fetch;
  readonly #initialDelay: number;
  readonly #maxDelay: number;
  readonly #idleTimeout: number;
  readonly #random: () => number;
  readonly #now: () => number;

  #status: RunStreamStatus = "idle";
  #running = false;
  #attempt = 0;
  /** The highest `seq` this client has seen, applied or not. */
  #seen = 0;
  #controller: AbortController | null = null;
  #generation = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RunStreamOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#initialDelay = options.backoff?.initialMs ?? 1_000;
    this.#maxDelay = options.backoff?.maxMs ?? 15_000;
    this.#idleTimeout = options.idleTimeoutMs ?? 60_000;
    this.#random = options.random ?? Math.random;
    this.#now = options.now ?? Date.now;
  }

  get status(): RunStreamStatus {
    return this.#status;
  }

  /** Whether the stream is reading or will read again. */
  get running(): boolean {
    return this.#running;
  }

  start(): void {
    if (this.#running || this.#isFinal()) return;
    this.#running = true;
    this.#attempt = 0;
    void this.#connect();
  }

  stop(): void {
    if (!this.#running) return;
    this.#halt("stopped");
  }

  /** Skips the backoff wait, for example when the browser comes back online. */
  reconnectNow(): void {
    if (!this.#running || !this.#retryTimer) return;
    this.#clearRetry();
    void this.#connect();
  }

  #isFinal(): boolean {
    return this.#status === "ended" || this.#status === "hidden" || this.#status === "not_found" || this.#status === "unauthorized";
  }

  async #connect(): Promise<void> {
    const generation = ++this.#generation;
    const controller = new AbortController();
    this.#controller = controller;
    this.#setStatus(this.#status === "idle" || this.#status === "stopped" ? "connecting" : "reconnecting");
    const since = Math.max(this.#options.getSince(), this.#seen);

    let response: Response;
    try {
      response = await this.#fetch(runEventsUrl(this.#options.apiUrl, this.#options.runId, since), {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "text/event-stream" },
        signal: controller.signal,
      });
    } catch {
      if (generation === this.#generation && this.#running) this.#scheduleRetry();
      return;
    }
    if (generation !== this.#generation || !this.#running) {
      void response.body?.cancel().catch(() => {});
      return;
    }

    if (response.status === 401) return this.#halt("unauthorized", response);
    if (response.status === 403) return this.#halt("hidden", response);
    if (response.status === 404) return this.#halt("not_found", response);
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {});
      this.#scheduleRetry();
      return;
    }

    this.#attempt = 0;
    this.#setStatus("live");
    this.#armIdle(generation);
    const parser = new SseParser();
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (generation !== this.#generation || !this.#running) return;
        if (done) break;
        this.#armIdle(generation);
        for (const message of parser.push(decoder.decode(value, { stream: true }))) {
          if (this.#handle(message.event, message.data, message.id)) {
            void reader.cancel().catch(() => {});
            this.#halt("ended");
            return;
          }
          if (generation !== this.#generation || !this.#running) return;
        }
      }
    } catch {
      // A dropped connection, or our own abort for a silent link.
      if (generation !== this.#generation || !this.#running) return;
    }
    // The stream closed before the run's last event: a proxy timeout or a restart.
    this.#clearIdle();
    if (generation === this.#generation && this.#running) this.#scheduleRetry();
  }

  /** Hands one event over; true when it was the run's last. */
  #handle(name: string, data: string, id: string | null): boolean {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return false;
    }
    const seq =
      typeof (parsed as { seq?: unknown } | null)?.seq === "number" ? (parsed as { seq: number }).seq : Number(id ?? Number.NaN);
    if (Number.isInteger(seq) && seq <= Math.max(this.#seen, this.#options.getSince())) return false;
    if (Number.isInteger(seq)) this.#seen = Math.max(this.#seen, seq);
    const parsedEvent = parseRunEvent(name, parsed);
    if (!parsedEvent) return false;
    // When it happened: the server's time when it sends one, else now, as this tab reads it
    // (how long the agent thought counts from these).
    const event: RunEvent = parsedEvent.at === undefined ? { ...parsedEvent, at: this.#now() } : parsedEvent;
    try {
      this.#options.onEvent(event);
    } catch (error) {
      // A failing handler must not take the stream down; surface it asynchronously.
      queueMicrotask(() => {
        throw error;
      });
    }
    return FINAL_EVENT_TYPES.includes(event.type);
  }

  #halt(status: RunStreamStatus, response?: Response): void {
    void response?.body?.cancel().catch(() => {});
    this.#running = false;
    this.#generation++;
    this.#clearRetry();
    this.#clearIdle();
    const controller = this.#controller;
    this.#controller = null;
    controller?.abort();
    this.#setStatus(status);
  }

  #scheduleRetry(): void {
    this.#clearIdle();
    this.#controller?.abort();
    this.#controller = null;
    this.#setStatus("reconnecting");
    const base = Math.min(this.#maxDelay, this.#initialDelay * 2 ** this.#attempt);
    this.#attempt++;
    const delay = Math.round(base * (0.75 + this.#random() * 0.5));
    this.#clearRetry();
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#running) void this.#connect();
    }, delay);
  }

  #armIdle(generation: number): void {
    this.#clearIdle();
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      if (generation !== this.#generation || !this.#running) return;
      // Nothing, not even a ping: drop this connection and read again from the last seq.
      this.#generation++;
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

  #setStatus(status: RunStreamStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#options.onStatusChange?.(status);
  }
}
