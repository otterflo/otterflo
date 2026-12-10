// The agent side of the Agent Client Protocol (version 1) over stdio: one JSON-RPC 2.0 message
// per line each way (contracts/builtin-agent.md, "Messages").
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { IMAGE_TYPES, type PromptImage } from './prompt.js';
import { type RunFile, readRunFile } from './run-file.js';
import type { LoadRouter } from './router-hook.js';
import { ModelCallError, Session, ToolsUnreachableError } from './session.js';
import { errorSummary } from './titles.js';
import type { HttpServer } from './tools.js';

export const PROTOCOL_VERSION = 1;
/** How long a canceled prompt may take to answer `cancelled`. */
const CANCEL_GRACE_MS = 4_000;

export const ERRORS = { invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 } as const;

/** A request that fails with a JSON-RPC error and a plain message. */
export class AcpError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface AcpOptions {
  input: Readable;
  output: Writable;
  runFilePath: string;
  version: string;
  /** Lines for stderr. Never the token, the run file or tool inputs. */
  log(line: string): void;
  /** For tests: the router module (./routing). */
  loadRouter?: LoadRouter;
}

/** The notification that brings a message a person sent while the agent works (contracts/builtin-agent.md, "Steering"). */
export const STEER_METHOD = '_otterflo/steer';

interface AcpSession {
  id: string;
  file: RunFile;
  session: Session;
  /** The prompt going now. */
  prompt: Promise<unknown> | null;
}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Serves ACP on `input` and `output` until `input` ends. */
export async function serveAcp(options: AcpOptions): Promise<void> {
  const { output, log } = options;
  let session: AcpSession | null = null;
  let starting = false;

  const write = (message: Record<string, unknown>) => {
    if (!output.writableEnded) output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  const notify = (method: string, params: Record<string, unknown>) => write({ method, params });
  // Requests to the runner (session/request_permission), by id, until it answers.
  const asked = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let nextId = 1;
  const request = (method: string, params: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (output.writableEnded) return reject(new Error('The connection to the runner is closed.'));
      const id = nextId++;
      asked.set(id, { resolve, reject });
      write({ id, method, params });
    });

  const handlers: Record<string, (params: Record<string, unknown>) => Promise<unknown>> = {
    // A message a person sent while the agent works (contracts/builtin-agent.md, "Steering").
    [STEER_METHOD]: (params) => steer(params),

    async initialize() {
      // Image blocks only for a model that sees them, as the run file says; none while it can't be read.
      const images = await readRunFile(options.runFilePath).then(
        (file) => file.model.images,
        () => false,
      );
      return {
        protocolVersion: PROTOCOL_VERSION,
        agentCapabilities: {
          loadSession: false,
          promptCapabilities: { image: images, audio: false, embeddedContext: false },
          mcpCapabilities: { http: true, sse: false },
          // Messages sent while it works go in as it works (`_otterflo/steer`).
          _meta: { otterflo: { steer: true } },
        },
        authMethods: [],
        agentInfo: { name: 'otterflo-agent', title: 'Otterflo', version: options.version },
      };
    },

    async 'session/new'(params) {
      if (session || starting) throw new AcpError(ERRORS.invalidRequest, 'This agent runs one session, and it has one already.');
      const servers = serversOf(params.mcpServers);
      starting = true;
      try {
        let file: RunFile;
        try {
          file = await readRunFile(options.runFilePath);
        } catch (error) {
          throw new AcpError(ERRORS.internal, `The agent could not read its run file: ${error instanceof Error ? error.message : String(error)}`);
        }
        const id = randomUUID();
        let opened: Session;
        try {
          opened = await Session.open({
            file,
            servers,
            log,
            loadRouter: options.loadRouter,
            update: (update) => notify('session/update', { sessionId: id, update }),
            requestPermission: (params) => request('session/request_permission', { sessionId: id, ...params }),
          });
        } catch (error) {
          if (error instanceof ToolsUnreachableError) throw new AcpError(ERRORS.internal, `The agent could not reach the workspace's tools: ${error.message}`);
          throw new AcpError(ERRORS.internal, `The agent could not start: ${errorSummary(error)}`);
        }
        // Nothing on stderr when all is well: the runner may show it with a run's error.
        session = { id, file, session: opened, prompt: null };
        return { sessionId: session.id };
      } finally {
        starting = false;
      }
    },

    async 'session/prompt'(params) {
      const current = sessionFor(params);
      if (current.prompt) throw new AcpError(ERRORS.invalidRequest, 'A prompt is already running in this session.');
      const blocks = (Array.isArray(params.prompt) ? params.prompt : []).map((block) => object(block));
      const texts = blocks.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block!.text as string);
      if (!texts.join('').trim()) throw new AcpError(ERRORS.invalidParams, 'The prompt has no text.');
      // Images go to a model that sees them; any other is said, never dropped (contracts/builtin-agent.md, "session/prompt").
      const images: PromptImage[] = [];
      let notShown = 0;
      for (const block of blocks) {
        if (block?.type !== 'image') continue;
        const usable = current.file.model.images && typeof block.data === 'string' && block.data && typeof block.mimeType === 'string' && IMAGE_TYPES.has(block.mimeType);
        if (usable) images.push({ data: block.data as string, mimeType: block.mimeType as string });
        else notShown += 1;
      }
      if (notShown) {
        texts.push(
          current.file.model.images
            ? `${notShown === 1 ? 'An attached image' : `${notShown} attached images`} of a type this agent doesn't pass on ${notShown === 1 ? "isn't" : "aren't"} shown to you.`
            : `${notShown === 1 ? "An attached image isn't" : `${notShown} attached images aren't`} shown to you: this model can't see images.`,
        );
      }
      const text = texts.join('\n\n');
      const run = current.session.prompt(text, images);
      current.prompt = run.catch(() => undefined);
      try {
        return { stopReason: await run };
      } catch (error) {
        if (error instanceof ModelCallError) throw new AcpError(ERRORS.internal, error.message);
        throw error;
      } finally {
        current.prompt = null;
      }
    },
  };

  function sessionFor(params: Record<string, unknown>): AcpSession {
    if (!session) throw new AcpError(ERRORS.invalidRequest, 'There is no session yet: send session/new first.');
    if (params.sessionId !== session.id) throw new AcpError(ERRORS.invalidParams, `There is no session ${String(params.sessionId)}.`);
    return session;
  }

  /** Stops the prompt and its calls; the prompt answers `cancelled`, within the grace time at the latest. */
  function cancel(params: Record<string, unknown>) {
    if (!session || params.sessionId !== session.id) return;
    session.session.cancel();
  }

  /**
   * A message a person sent while the agent works: `{ taken }`, true only when it went into the
   * running prompt. One the prompt doesn't take is the runner's next prompt.
   */
  async function steer(params: Record<string, unknown>): Promise<{ taken: boolean }> {
    if (!session || params.sessionId !== session.id) return { taken: false };
    const text = typeof params.text === 'string' ? params.text : '';
    if (!text.trim()) return { taken: false };
    const taken = await session.session.steer({
      messageId: typeof params.messageId === 'string' ? params.messageId : '',
      text,
      name: typeof params.name === 'string' && params.name.trim() ? params.name : null,
      delivery: params.delivery === 'follow_up' ? 'follow_up' : 'steer',
    });
    return { taken };
  }

  async function handle(message: Record<string, unknown>) {
    const method = typeof message.method === 'string' ? message.method : null;
    const params = object(message.params) ?? {};
    const isRequest = message.id !== undefined && message.id !== null;
    if (!method) {
      // The runner's answer to one of the agent's requests.
      const waiting = typeof message.id === 'number' ? asked.get(message.id) : undefined;
      if (!waiting) return;
      asked.delete(message.id as number);
      const error = object(message.error);
      if (error) waiting.reject(new Error(typeof error.message === 'string' ? error.message : 'The runner refused the request.'));
      else waiting.resolve(message.result);
      return;
    }
    if (!isRequest) {
      if (method === 'session/cancel') cancel(params);
      // A runner from before steering was a request: the same, unanswered.
      if (method === STEER_METHOD) void steer(params).catch(() => undefined);
      return;
    }
    const handler = handlers[method];
    try {
      if (!handler) throw new AcpError(ERRORS.methodNotFound, `Otterflo's agent does not offer ${method}.`);
      write({ id: message.id, result: await handler(params) });
    } catch (error) {
      const known = error instanceof AcpError;
      if (!known) log(`${method} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      write({ id: message.id, error: { code: known ? error.code : ERRORS.internal, message: known ? error.message : `The agent failed: ${errorSummary(error)}` } });
    }
  }

  const lines = createInterface({ input: options.input, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: Record<string, unknown> | null;
    try {
      message = object(JSON.parse(line));
    } catch {
      message = null;
    }
    if (!message) {
      write({ id: null, error: { code: -32700, message: 'The agent could not read a message: it is not JSON.' } });
      continue;
    }
    // Requests run side by side: a cancel must reach a prompt that is running.
    const work = handle(message).finally(() => pending.delete(work));
    pending.add(work);
  }
  // stdin closed: stop what is running, then let go of the MCP servers.
  for (const waiting of asked.values()) waiting.reject(new Error('The runner hung up.'));
  asked.clear();
  const ending = session as AcpSession | null;
  ending?.session.cancel();
  await Promise.race([Promise.allSettled([...pending]), new Promise((resolve) => setTimeout(resolve, CANCEL_GRACE_MS))]);
  await ending?.session.close();
}

/** session/new's MCP servers: HTTP only, as ACP gives them. */
function serversOf(value: unknown): HttpServer[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new AcpError(ERRORS.invalidParams, 'mcpServers must be a list.');
  return value.map((item) => {
    const server = object(item);
    if (!server || typeof server.name !== 'string' || !server.name) throw new AcpError(ERRORS.invalidParams, 'Each MCP server needs a name.');
    if (server.type !== 'http' || typeof server.url !== 'string') {
      throw new AcpError(ERRORS.invalidParams, `The MCP server ${server.name} is not an HTTP server; this agent reaches MCP servers over HTTP only.`);
    }
    try {
      new URL(server.url);
    } catch {
      throw new AcpError(ERRORS.invalidParams, `The MCP server ${server.name} has no valid URL.`);
    }
    const headers = Array.isArray(server.headers) ? server.headers : [];
    return {
      type: 'http',
      name: server.name,
      url: server.url,
      headers: headers
        .map((header) => object(header))
        .filter((header): header is Record<string, unknown> => typeof header?.name === 'string' && typeof header.value === 'string')
        .map((header) => ({ name: header.name as string, value: header.value as string })),
    };
  });
}
