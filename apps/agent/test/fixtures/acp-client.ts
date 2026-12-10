// The client side of ACP, the way the runner speaks it, for the agent's tests: requests with
// answers, and the session updates the agent sends.
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export interface RpcError {
  code: number;
  message: string;
}

export type Update = Record<string, any> & { sessionUpdate: string };

export class AcpClient {
  readonly updates: Update[] = [];
  /** Every message the agent wrote, as it wrote it. */
  readonly received: Array<Record<string, any>> = [];
  readonly #pending = new Map<number, { resolve: (value: any) => void; reject: (error: RpcError) => void }>();
  readonly #waiters = new Set<() => void>();
  #next = 1;
  closed = false;
  /** The agent's own requests (session/request_permission), as it sent them. */
  readonly requests: Array<{ method: string; params: Record<string, any> }> = [];
  /**
   * How the runner answers the agent's requests. By default it allows every permission request
   * once, as the runner does under an Allowed rule.
   */
  answer: (method: string, params: Record<string, any>) => unknown | Promise<unknown> = (method) =>
    method === 'session/request_permission' ? { outcome: { outcome: 'selected', optionId: 'allow_once' } } : undefined;

  constructor(
    private readonly toAgent: Writable,
    fromAgent: Readable,
  ) {
    const lines = createInterface({ input: fromAgent, crlfDelay: Infinity });
    lines.on('line', (line) => {
      const message = JSON.parse(line) as Record<string, any>;
      this.received.push(message);
      if (message.method === 'session/update') this.updates.push(message.params.update);
      if (message.method && message.id !== undefined && message.id !== null) {
        this.requests.push({ method: message.method, params: message.params });
        void Promise.resolve(this.answer(message.method, message.params)).then((result) =>
          this.toAgent.write(`${JSON.stringify(result === undefined ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `No ${message.method}.` } } : { jsonrpc: '2.0', id: message.id, result })}\n`),
        );
      }
      const pending = typeof message.id === 'number' && !message.method ? this.#pending.get(message.id) : undefined;
      if (pending && !message.method) {
        this.#pending.delete(message.id);
        if (message.error) pending.reject(message.error);
        else pending.resolve(message.result);
      }
      for (const wake of this.#waiters) wake();
    });
    lines.on('close', () => {
      this.closed = true;
      for (const wake of this.#waiters) wake();
    });
  }

  request<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.#next++;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.toAgent.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.toAgent.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  /** Resolves once `check` holds: checked after each message the agent writes, and every 20 ms. */
  async until(check: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
    if (check()) return;
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        clearInterval(poll);
        this.#waiters.delete(wake);
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`Timed out waiting for ${what}`));
      }, timeoutMs);
      const wake = () => {
        if (!check()) return;
        done();
        resolve();
      };
      const poll = setInterval(wake, 20);
      this.#waiters.add(wake);
    });
  }

  /** The text of each message, by messageId, in order. */
  messages(): string[] {
    const texts = new Map<string, string>();
    for (const update of this.updates) {
      if (update.sessionUpdate !== 'agent_message_chunk') continue;
      texts.set(update.messageId, (texts.get(update.messageId) ?? '') + update.content.text);
    }
    return [...texts.values()];
  }

  toolUpdates(): Update[] {
    return this.updates.filter((update) => update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update');
  }
}
