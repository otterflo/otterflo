// A scripted stand-in for `opencode serve` (the OpenCode 2 HTTP API), for tests. It speaks
// the same routes and event shapes the spike recorded from OpenCode 2.3.2.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PermissionRequest, TokenUsage } from '../opencode/client.js';

export interface ScriptContext {
  sessionID: string;
  /** Sends an event to every subscriber. */
  emit(type: string, data: Record<string, unknown>): void;
  /** Emits `permission.asked` and waits for the harness's reply. */
  ask(request: Omit<PermissionRequest, 'sessionID' | 'id'> & { id?: string }): Promise<{ decision: string; message?: string } | 'interrupted'>;
  text(messageID: string, text: string): void;
  tool(callID: string, name: string, input: Record<string, unknown>): void;
  usage(cost: number, tokens: TokenUsage): void;
  readonly interrupted: boolean;
}

export type Script = (context: ScriptContext) => Promise<void>;

export class FakeOpencode {
  /** The server password. The harness picks one per run, so tests set it from the start command. */
  password: string;
  readonly sessions: Record<string, unknown>[] = [];
  readonly prompts: string[] = [];
  readonly replies: { requestID: string; decision: string; message?: string }[] = [];
  readonly interrupts: string[] = [];
  readonly cancelledForms: string[] = [];
  unauthorized = 0;
  script: Script = async (context) => {
    context.text('msg_1', 'Done.');
    context.emit('session.execution.succeeded', {});
  };
  /** What `interrupt` answers. */
  interruptAnswer = true;
  outcome: string | undefined;
  cost = 0;
  tokens: TokenUsage = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };

  readonly #server: http.Server;
  readonly #streams = new Set<http.ServerResponse>();
  readonly #pending = new Map<string, { request: PermissionRequest; resolve: (reply: { decision: string; message?: string } | 'interrupted') => void }>();
  #interrupted = false;
  #next = 1;

  constructor(password = 'test-password') {
    this.password = password;
    this.#server = http.createServer((req, res) => void this.#route(req, res));
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    for (const stream of this.#streams) stream.end();
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  /** Ends every open event stream, as a dropped connection would. */
  dropStreams(): void {
    for (const stream of this.#streams) stream.destroy();
    this.#streams.clear();
  }

  get subscribers(): number {
    return this.#streams.size;
  }

  get pending(): PermissionRequest[] {
    return [...this.#pending.values()].map((item) => item.request);
  }

  emit(type: string, data: Record<string, unknown>): void {
    const frame = `data: ${JSON.stringify({ id: `evt_${this.#next++}`, created: Date.now(), type, data })}\n\n`;
    for (const stream of this.#streams) stream.write(frame);
  }

  async #route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const expected = `Basic ${Buffer.from(`opencode:${this.password}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      this.unauthorized++;
      return send(res, 401, { _tag: 'UnauthorizedError', message: 'Unauthorized' });
    }
    const url = new URL(req.url ?? '/', 'http://fake');
    const body = await readJson(req);
    const path = url.pathname;

    if (req.method === 'GET' && path === '/api/info') return send(res, 200, { version: '2.3.2' });
    if (req.method === 'GET' && path === '/api/event') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      this.#streams.add(res);
      res.on('close', () => this.#streams.delete(res));
      res.write(`data: ${JSON.stringify({ id: 'evt_0', type: 'server.connected', data: {} })}\n\n: heartbeat\n\n`);
      return;
    }
    if (req.method === 'POST' && path === '/api/session') {
      const id = `ses_test${this.sessions.length + 1}`;
      this.sessions.push({ id, ...body });
      this.emit('session.created', { sessionID: id });
      return send(res, 200, { data: { id, cost: 0, tokens: this.tokens } });
    }
    const match = /^\/api\/session\/([^/]+)(\/.*)?$/.exec(path);
    if (!match) return send(res, 404, { _tag: 'NotFound', message: 'No route' });
    const sessionID = match[1] as string;
    const rest = match[2] ?? '';

    if (req.method === 'GET' && rest === '') {
      return send(res, 200, { data: { id: sessionID, cost: this.cost, tokens: this.tokens, ...(this.outcome ? { outcome: this.outcome } : {}) } });
    }
    if (req.method === 'POST' && rest === '/prompt') {
      this.prompts.push(String(body.text));
      send(res, 200, { data: { id: 'msg_user', sessionID, type: 'user', payload: { text: body.text } } });
      this.emit('session.execution.started', { sessionID });
      void this.script(this.#context(sessionID)).catch((error: unknown) => {
        this.emit('session.execution.failed', { sessionID, error: { type: 'test', message: String(error) } });
      });
      return;
    }
    if (req.method === 'POST' && rest === '/interrupt') {
      this.interrupts.push(sessionID);
      if (this.interruptAnswer) {
        this.#interrupted = true;
        for (const [id, item] of this.#pending) {
          item.resolve('interrupted');
          this.#pending.delete(id);
        }
        this.outcome = 'interrupted';
        this.emit('session.execution.interrupted', { sessionID, reason: 'user' });
      }
      return send(res, 200, { interrupted: this.interruptAnswer });
    }
    if (req.method === 'GET' && rest === '/permission') return send(res, 200, { data: this.pending });
    const reply = /^\/permission\/([^/]+)\/reply$/.exec(rest);
    if (req.method === 'POST' && reply) {
      const requestID = reply[1] as string;
      const item = this.#pending.get(requestID);
      if (!item) return send(res, 404, { _tag: 'PermissionNotFoundError', message: 'Not pending' });
      this.#pending.delete(requestID);
      this.replies.push({ requestID, decision: String(body.decision), ...(body.message ? { message: String(body.message) } : {}) });
      this.emit('permission.replied', { sessionID, requestID, reply: body.decision });
      res.writeHead(204).end();
      item.resolve({ decision: String(body.decision), ...(body.message ? { message: String(body.message) } : {}) });
      return;
    }
    const form = /^\/form\/([^/]+)$/.exec(rest);
    if (req.method === 'DELETE' && form) {
      this.cancelledForms.push(form[1] as string);
      return void res.writeHead(204).end();
    }
    return send(res, 404, { _tag: 'NotFound', message: 'No route' });
  }

  #context(sessionID: string): ScriptContext {
    const fake = this;
    return {
      sessionID,
      emit: (type, data) => fake.emit(type, { sessionID, ...data }),
      ask: (request) =>
        new Promise((resolve) => {
          const full: PermissionRequest = { id: request.id ?? `per_${fake.#next++}`, sessionID, ...request };
          fake.#pending.set(full.id, { request: full, resolve });
          fake.emit('permission.asked', { ...full });
        }),
      text: (messageID, text) => {
        fake.emit('session.text.started', { sessionID, assistantMessageID: messageID, ordinal: 0 });
        fake.emit('session.text.delta', { sessionID, assistantMessageID: messageID, ordinal: 0, delta: text });
        fake.emit('session.text.ended', { sessionID, assistantMessageID: messageID, ordinal: 0, text });
      },
      tool: (callID, name, input) => {
        fake.emit('session.tool.input.started', { sessionID, assistantMessageID: 'msg_tool', id: callID, name });
        fake.emit('session.tool.called', { sessionID, assistantMessageID: 'msg_tool', id: callID, input, executed: false });
      },
      usage: (cost, tokens) => {
        fake.cost = cost;
        fake.tokens = tokens;
        fake.emit('session.usage.updated', { sessionID, cost, tokens });
      },
      get interrupted() {
        return fake.#interrupted;
      },
    };
  }
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}
