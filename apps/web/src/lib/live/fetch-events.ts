import { SseParser } from "@/features/chats/sse";

/*
 * A stream of server-sent events read over `fetch`, with the parts of EventSource that ./me-events.ts
 * uses. The Mac app signs its requests in `fetch` (features/desktop/auth-fetch.ts), which EventSource
 * never calls. A dropped connection is opened again by itself; a refused one closes for good.
 */

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

/** From a drop to the next try: doubling up to the last. */
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 15_000;
/** The API sends a comment every 25 s; nothing for this long means the link is dead. */
const SILENT_MS = 60_000;

export class FetchEvents {
  readyState: number = CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  #controller: AbortController | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #silent: ReturnType<typeof setTimeout> | null = null;
  #drops = 0;

  constructor(url: string, read: typeof fetch = (input, init) => globalThis.fetch(input, init)) {
    this.#url = url;
    this.#fetch = read;
    void this.#connect();
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = CLOSED;
    if (this.#retry) clearTimeout(this.#retry);
    if (this.#silent) clearTimeout(this.#silent);
    this.#retry = this.#silent = null;
    this.#controller?.abort();
    this.#controller = null;
  }

  async #connect(): Promise<void> {
    const controller = new AbortController();
    this.#controller = controller;
    const mine = () => this.#controller === controller;
    try {
      const response = await this.#fetch(this.#url, { credentials: "include", cache: "no-store", headers: { Accept: "text/event-stream" }, signal: controller.signal });
      if (!mine()) return;
      if (!response.ok || !response.body) {
        this.close();
        this.onerror?.(new Event("error"));
        return;
      }
      this.#drops = 0;
      this.readyState = OPEN;
      this.onopen?.(new Event("open"));
      const parser = new SseParser();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      while (mine()) {
        this.#heard(controller);
        const { done, value } = await reader.read();
        if (done) break;
        for (const { event, data } of parser.push(decoder.decode(value, { stream: true }))) {
          if (!mine()) return;
          for (const listener of this.#listeners.get(event) ?? []) listener(new MessageEvent(event, { data }));
        }
      }
    } catch {
      // No connection, a dropped one, or our own end of a silent one: tried again below.
    }
    if (mine()) this.#again();
  }

  #again(): void {
    if (this.#silent) clearTimeout(this.#silent);
    this.#silent = null;
    this.readyState = CONNECTING;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      void this.#connect();
    }, Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.#drops++));
    this.onerror?.(new Event("error"));
  }

  #heard(controller: AbortController): void {
    if (this.#silent) clearTimeout(this.#silent);
    this.#silent = setTimeout(() => controller.abort(), SILENT_MS);
  }
}
