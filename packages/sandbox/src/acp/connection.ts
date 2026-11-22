// JSON-RPC 2.0 over an agent's standard streams, one message per line, as the Agent Client
// Protocol defines its stdio transport (agentclientprotocol.com/protocol/v1/transports).

export class AcpError extends Error {
  override name = 'AcpError';
  readonly code: number;
  readonly data: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** JSON-RPC and ACP error codes this package uses. */
export const ACP_ERRORS = {
  methodNotFound: -32601,
  internal: -32603,
  authRequired: -32000,
} as const;

export interface AcpConnectionOptions {
  /** What the agent writes: its stdout. */
  input: NodeJS.ReadableStream;
  /** What the agent reads: its stdin. */
  output: NodeJS.WritableStream;
  /** Requests from the agent. Throw `AcpError` to answer with an error. */
  onRequest: (method: string, params: unknown) => Promise<unknown>;
  /** Notifications from the agent, such as `session/update`. */
  onNotification: (method: string, params: unknown) => void;
  log?: (message: string, details?: Record<string, unknown>) => void;
}

interface Message {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class AcpConnection {
  readonly #o: AcpConnectionOptions;
  readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void; method: string }>();
  readonly closed: Promise<void>;
  #next = 1;
  #buffer = '';
  #isClosed = false;
  #markClosed: () => void = () => {};

  constructor(options: AcpConnectionOptions) {
    this.#o = options;
    this.closed = new Promise((resolve) => (this.#markClosed = resolve));
    options.input.on('data', (chunk: Buffer | string) => this.#receive(String(chunk)));
    options.input.on('end', () => this.close('The agent closed the connection.'));
    options.input.on('close', () => this.close('The agent closed the connection.'));
    options.input.on('error', () => this.close('The connection to the agent failed.'));
  }

  get isClosed(): boolean {
    return this.#isClosed;
  }

  request<T>(method: string, params: unknown): Promise<T> {
    if (this.#isClosed) return Promise.reject(new AcpError(ACP_ERRORS.internal, 'The agent is not running.'));
    const id = this.#next++;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: (value) => resolve(value as T), reject, method });
      this.#write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.#isClosed) this.#write({ jsonrpc: '2.0', method, params });
  }

  /** Fails every request still waiting, and stops reading. */
  close(reason = 'The connection to the agent closed.'): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    for (const [id, pending] of this.#pending) {
      pending.reject(new AcpError(ACP_ERRORS.internal, reason));
      this.#pending.delete(id);
    }
    this.#markClosed();
  }

  #write(message: Message): void {
    this.#o.output.write(`${JSON.stringify(message)}\n`);
  }

  #receive(text: string): void {
    this.#buffer += text;
    let newline: number;
    while ((newline = this.#buffer.indexOf('\n')) !== -1) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (!line) continue;
      let message: Message;
      try {
        message = JSON.parse(line) as Message;
      } catch {
        this.#o.log?.('The agent wrote a line that is not JSON', { line: line.slice(0, 200) });
        continue;
      }
      this.#dispatch(message);
    }
  }

  #dispatch(message: Message): void {
    if (message.method && message.id !== undefined && message.id !== null) {
      void this.#answer(message.id, message.method, message.params);
      return;
    }
    if (message.method) {
      try {
        this.#o.onNotification(message.method, message.params);
      } catch (error) {
        this.#o.log?.('Handling a notification failed', { method: message.method, error: String(error) });
      }
      return;
    }
    if (typeof message.id === 'number') {
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      if (message.error) pending.reject(new AcpError(message.error.code, message.error.message, message.error.data));
      else pending.resolve(message.result);
    }
  }

  async #answer(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.#o.onRequest(method, params);
      if (!this.#isClosed) this.#write({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      const code = error instanceof AcpError ? error.code : ACP_ERRORS.internal;
      const message = error instanceof Error ? error.message : 'Internal error';
      if (!this.#isClosed) this.#write({ jsonrpc: '2.0', id, error: { code, message } });
    }
  }
}
