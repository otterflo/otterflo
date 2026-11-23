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

/** One message from the agent may be at most this large. A larger one closes the connection. */
export const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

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
  /** The largest message the agent may send. Default `MAX_MESSAGE_BYTES`. */
  maxMessageBytes?: number;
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
  /** The bytes of the line being read, before its newline arrives. */
  #partial: Buffer[] = [];
  #partialBytes = 0;
  #isClosed = false;
  #markClosed: () => void = () => {};

  constructor(options: AcpConnectionOptions) {
    this.#o = options;
    this.closed = new Promise((resolve) => (this.#markClosed = resolve));
    options.input.on('data', (chunk: Buffer | string) => this.#receive(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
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

  /**
   * Splits the agent's output into lines as bytes: a newline byte is never part of a UTF-8
   * character, so each whole line decodes correctly. Each byte is looked at once.
   */
  #receive(chunk: Buffer): void {
    if (this.#isClosed) return;
    const max = this.#o.maxMessageBytes ?? MAX_MESSAGE_BYTES;
    let start = 0;
    for (let newline = chunk.indexOf(0x0a); newline !== -1; newline = chunk.indexOf(0x0a, start)) {
      const piece = chunk.subarray(start, newline);
      start = newline + 1;
      if (this.#partialBytes + piece.length > max) return this.#tooLarge(max);
      const line = this.#partial.length > 0 ? Buffer.concat([...this.#partial, piece]) : piece;
      this.#partial = [];
      this.#partialBytes = 0;
      this.#line(line.toString('utf8'));
      if (this.#isClosed) return;
    }
    if (start < chunk.length) {
      this.#partialBytes += chunk.length - start;
      if (this.#partialBytes > max) return this.#tooLarge(max);
      this.#partial.push(chunk.subarray(start));
    }
  }

  #line(text: string): void {
    const line = text.trim();
    if (!line) return;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      this.#o.log?.('The agent wrote a line that is not JSON', { line: line.slice(0, 200) });
      return;
    }
    this.#dispatch(message);
  }

  #tooLarge(max: number): void {
    this.#partial = [];
    this.#partialBytes = 0;
    this.#o.log?.('The agent sent a message over the size limit; closing the connection', { maxBytes: max });
    const size = max >= 1024 * 1024 ? `${Math.round(max / 1024 / 1024)} MiB` : `${max} bytes`;
    this.close(`The agent sent a message larger than ${size}, so Otterflo stopped reading it.`);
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
