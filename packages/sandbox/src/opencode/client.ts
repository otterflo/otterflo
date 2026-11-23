// The parts of the OpenCode 2 HTTP API the harness uses. The full API is in
// packages/protocol/openapi.json of github.com/anomalyco/opencode (served at /api).
import { parseServerSentEvents } from './sse.js';

export type PermissionEffect = 'allow' | 'deny' | 'ask';

export interface PermissionRule {
  action: string;
  resource: string;
  effect: PermissionEffect;
}

export interface TokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface OpencodeSession {
  id: string;
  cost?: number;
  tokens?: TokenUsage;
  /** Set when the session's last execution ended: `succeeded`, `failed` or `interrupted`. */
  outcome?: string;
  permissions?: PermissionRule[];
}

export interface PermissionRequest {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
  metadata?: Record<string, unknown>;
  source?: { type: 'tool'; messageID: string; id: string };
  message?: string;
}

/** One event from `GET /api/event`. `data` depends on `type`. */
export interface OpencodeEvent {
  id?: string;
  type: string;
  created?: number;
  data: Record<string, unknown>;
}

export interface OpencodeMessage {
  id: string;
  type: string;
  outcome?: string;
  content?: { type: string; text?: string }[];
}

/** The most of one answer from OpenCode's API the harness reads. */
export const MAX_ANSWER_BYTES = 32 * 1024 * 1024;

/** A response body as text, read up to `maxBytes`. A larger one is not read further. */
export async function readText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new OpencodeError(502, `OpenCode sent an answer larger than ${Math.round(maxBytes / 1024 / 1024)} MiB.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class OpencodeError extends Error {
  override name = 'OpencodeError';
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface OpencodeClientOptions {
  baseUrl: string;
  /** The server password. The user name is always `opencode`. */
  password: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class OpencodeClient {
  readonly baseUrl: string;
  readonly #auth: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: OpencodeClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#auth = `Basic ${Buffer.from(`opencode:${options.password}`).toString('base64')}`;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  info(): Promise<{ version: string }> {
    return this.#json('GET', '/api/info');
  }

  async createSession(body: {
    title?: string;
    agent?: string;
    model?: { providerID: string; id: string };
    location: { directory: string };
    permissions?: PermissionRule[];
  }): Promise<OpencodeSession> {
    return (await this.#json<{ data: OpencodeSession }>('POST', '/api/session', body)).data;
  }

  async getSession(sessionID: string): Promise<OpencodeSession> {
    return (await this.#json<{ data: OpencodeSession }>('GET', `/api/session/${sessionID}`)).data;
  }

  async prompt(sessionID: string, text: string): Promise<void> {
    await this.#json('POST', `/api/session/${sessionID}/prompt`, { text });
  }

  /** Stops the session's current execution. */
  async interrupt(sessionID: string): Promise<boolean> {
    return (await this.#json<{ interrupted: boolean }>('POST', `/api/session/${sessionID}/interrupt`)).interrupted;
  }

  async listPermissions(sessionID: string): Promise<PermissionRequest[]> {
    return (await this.#json<{ data: PermissionRequest[] }>('GET', `/api/session/${sessionID}/permission`)).data;
  }

  /**
   * Answers a permission request. A `reject` without a message stops the whole execution;
   * with one, the tool fails with the message and the agent carries on. False when the
   * request is no longer pending.
   */
  async replyPermission(sessionID: string, requestID: string, decision: 'once' | 'always' | 'reject', message?: string): Promise<boolean> {
    try {
      await this.#json('POST', `/api/session/${sessionID}/permission/${requestID}/reply`, { decision, ...(message ? { message } : {}) });
      return true;
    } catch (error) {
      if (error instanceof OpencodeError && error.status === 404) return false;
      throw error;
    }
  }

  async listMessages(sessionID: string, limit = 20): Promise<OpencodeMessage[]> {
    return (await this.#json<{ data: OpencodeMessage[] }>('GET', `/api/session/${sessionID}/message?limit=${limit}&order=desc`)).data;
  }

  /** Cancels a form, such as an MCP server asking for input that no one is there to give. */
  async cancelForm(sessionID: string, formID: string): Promise<void> {
    try {
      await this.#json('DELETE', `/api/session/${sessionID}/form/${formID}`);
    } catch (error) {
      if (!(error instanceof OpencodeError && error.status === 404)) throw error;
    }
  }

  /** Live events for every session. There is no replay: subscribe before prompting. */
  async *events(signal: AbortSignal): AsyncGenerator<OpencodeEvent> {
    const response = await this.#fetch(`${this.baseUrl}/api/event`, {
      headers: { authorization: this.#auth, accept: 'text/event-stream' },
      signal,
    });
    if (!response.ok || !response.body) throw new OpencodeError(response.status, `OpenCode refused the event stream (${response.status}).`);
    for await (const message of parseServerSentEvents(response.body)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message.data);
        if (typeof parsed === 'string') parsed = JSON.parse(parsed);
      } catch {
        continue;
      }
      if (parsed && typeof parsed === 'object' && typeof (parsed as OpencodeEvent).type === 'string') {
        const event = parsed as OpencodeEvent;
        yield { ...event, data: event.data && typeof event.data === 'object' ? event.data : {} };
      }
    }
  }

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: this.#auth,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      const error = new OpencodeError(0, `Can't reach OpenCode at ${this.baseUrl}.`);
      (error as Error).cause = cause;
      throw error;
    }
    const text = await readText(response, MAX_ANSWER_BYTES);
    if (!response.ok) {
      let message = `OpenCode answered ${response.status}.`;
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed.message) message = `OpenCode: ${parsed.message}`;
      } catch {
        // Not JSON.
      }
      throw new OpencodeError(response.status, message);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}
