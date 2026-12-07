// The agent side of the Agent Client Protocol (version 1) over stdio: one JSON-RPC 2.0 message
// per line each way (contracts/builtin-agent.md, "Messages").
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { MastraModelConfig } from '@mastra/core/llm';
import { modelFor } from './model.js';
import { IMAGE_TYPES, type ModelMessage, type PromptImage, turnMessages } from './prompt.js';
import { type RunFile, readRunFile } from './run-file.js';
import { ModelCallError, runPrompt } from './session.js';
import { errorSummary } from './titles.js';
import { connectTools, type HttpServer, type RunTools } from './tools.js';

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
  /** For tests: the MCP connection and the model. */
  connect?: typeof connectTools;
  model?: (file: RunFile) => MastraModelConfig;
}

interface Session {
  id: string;
  file: RunFile;
  tools: RunTools;
  prompt: { controller: AbortController; done: Promise<unknown> } | null;
  messages: number;
  /**
   * The session's earlier prompts and answers: a later prompt in the same session goes on from
   * them (contracts/builtin-agent.md, "session/prompt"), as a lead's next turn does.
   */
  turns: ModelMessage[];
}

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** Serves ACP on `input` and `output` until `input` ends. */
export async function serveAcp(options: AcpOptions): Promise<void> {
  const { output, log } = options;
  const connect = options.connect ?? connectTools;
  const makeModel = options.model ?? ((file: RunFile) => modelFor(file.model) as unknown as MastraModelConfig);
  let session: Session | null = null;
  let starting = false;

  const write = (message: Record<string, unknown>) => {
    if (!output.writableEnded) output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  const notify = (method: string, params: Record<string, unknown>) => write({ method, params });

  const handlers: Record<string, (params: Record<string, unknown>) => Promise<unknown>> = {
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
        let tools: RunTools;
        try {
          tools = await connect(servers, file.mcpToolTimeoutMs, log);
        } catch (error) {
          throw new AcpError(ERRORS.internal, `The agent could not reach the workspace's tools: ${errorSummary(error)}`);
        }
        // Nothing on stderr when all is well: the runner may show it with a run's error.
        session = { id: randomUUID(), file, tools, prompt: null, messages: 0, turns: [] };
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
      const controller = new AbortController();
      const run = runPrompt({
        file: current.file,
        model: makeModel(current.file),
        tools: current.tools,
        text,
        images,
        turns: current.turns,
        signal: controller.signal,
        update: (update) => notify('session/update', { sessionId: current.id, update }),
        nextMessageId: () => `msg_${++current.messages}`,
      });
      current.prompt = { controller, done: run.catch(() => undefined) };
      try {
        const { stopReason, said, steps } = await run;
        // The next prompt in this session goes on from this one, a canceled one too.
        current.turns.push(...turnMessages(text, said, steps));
        return { stopReason };
      } catch (error) {
        if (error instanceof ModelCallError) throw new AcpError(ERRORS.internal, error.message);
        throw error;
      } finally {
        current.prompt = null;
      }
    },
  };

  function sessionFor(params: Record<string, unknown>): Session {
    if (!session) throw new AcpError(ERRORS.invalidRequest, 'There is no session yet: send session/new first.');
    if (params.sessionId !== session.id) throw new AcpError(ERRORS.invalidParams, `There is no session ${String(params.sessionId)}.`);
    return session;
  }

  /** Aborts the prompt and its MCP calls; the prompt answers `cancelled`, within the grace time at the latest. */
  function cancel(params: Record<string, unknown>) {
    if (!session || params.sessionId !== session.id || !session.prompt) return;
    session.prompt.controller.abort();
    // The MCP calls end with the connection: one the MCP server holds for an approval cancels its card.
    void session.tools.close();
  }

  async function handle(message: Record<string, unknown>) {
    const method = typeof message.method === 'string' ? message.method : null;
    const params = object(message.params) ?? {};
    const isRequest = message.id !== undefined && message.id !== null;
    if (!method) return; // A response: the agent sends no requests.
    if (!isRequest) {
      if (method === 'session/cancel') cancel(params);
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
  const ending = session as Session | null;
  ending?.prompt?.controller.abort();
  await Promise.race([Promise.allSettled([...pending]), new Promise((resolve) => setTimeout(resolve, CANCEL_GRACE_MS))]);
  await ending?.tools.close();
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
