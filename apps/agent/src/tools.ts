// The run's MCP tools: the servers session/new names (the Otterflo MCP server, through the gateway,
// with the run's token), connected by Pi's MCP extension with direct exposure. The server applies
// the run's rules: Off tools are not listed, and a call under Ask waits at the server until the
// person answers.
//
// Each server's connection goes through `RunMcp.createTransport`, which Pi's MCP extension calls:
// - the headers are used as they are, never read as Pi config values (`$NAME`, `!command`);
// - it sees `tools/list`, for each tool's title and read-only hint;
// - it sees a call's answer whole, `_meta` included, which Pi drops from tool results: why a held
//   call did not run (`_meta.otterflo.approval`, contracts/builtin-agent.md, "Approvals");
// - it says when each server is reachable, so session/new fails plainly when one isn't;
// - and it hangs up on every call at once on a cancel.
//
// The agent's own calls (fetch_file's read_file, save_file's write_file: contracts/builtin-agent.md,
// "Files in and out") go through a client of RunMcp's, outside Pi, so a file's bytes never reach
// the model, Pi's results or a step: `callTool`.
import { createHash } from 'node:crypto';
import { createMcpToolName, type JsonRpcMessage, McpClient, type McpTransport, StreamableHttpTransport } from '@earendil-works/pi-mcp';
import type { McpServerEntry, McpTransportFactory } from '@earendil-works/pi-coding-agent';
import { safeText } from '@otterflo/policy';
import { errorSummary } from './titles.js';

/** An MCP server as session/new gives it (ACP's HTTP transport). */
export interface HttpServer {
  type: 'http';
  name: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
}

export interface ToolInfo {
  /** The server's own name for the tool. */
  name: string;
  server: string;
  title?: string;
  readOnly: boolean;
}

/**
 * Otterflo's core tools, declared to the model in every run (contracts/builtin-agent.md, "Tool
 * search"): files, search, documents, tasks, asking the person, skills, posts, the web, plans and
 * the guide. The rest (designs, pull requests, routines, plugins, comments, chats, memory and
 * skills admin, helpers) wait for tool_search or a codemode script's searchTools().
 */
export const CORE_TOOLS: readonly string[] = [
  'list_files',
  'read_file',
  'write_file',
  'search_files',
  'grep_files',
  'list_versions',
  'restore_version',
  'move_file',
  'move',
  'delete_file',
  'delete',
  'search',
  'workspace_map',
  'describe_folder',
  'read_document',
  'convert_document',
  'list_tasks',
  'get_task',
  'create_task',
  'update_task',
  'next_task',
  'ask_person',
  'close_card',
  'use_skill',
  'list_skills',
  'post_message',
  'web_search',
  'web_fetch',
  'propose_plan',
  'get_instructions',
  'update_instructions',
];

/** A lead's helper tools: direct for a run that may start helpers, since its prompt says to use them. */
const HELPER_TOOLS = '*helper*';

/** What the MCP server says about a call it did not run (contracts/builtin-agent.md, "Approvals"). */
const APPROVALS = new Set(['denied', 'expired', 'canceled']);

/** How long session/new waits for the servers to list their tools. */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * The largest MCP message either way: a 25 MB file as base64 (about 33.4 MiB) in a read_file
 * answer or a write_file call, with room around it (contracts/agent-runs.md, "Files as base64").
 */
export const MAX_MESSAGE_BYTES = 48 * 1024 * 1024;

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/**
 * One call's key: its tool and arguments as sent, which are Pi's validated input (the `tool_call`
 * hook's), hashed: a write_file can carry a whole file.
 */
const callKey = (tool: string, args: unknown) => createHash('sha256').update(tool).update('\u0000').update(JSON.stringify(args ?? {})).digest('base64url');

/** The most calls whose approval outcome waits to be taken: older ones go first. */
const MAX_APPROVALS = 100;

interface ServerState {
  server: HttpServer;
  ready: Promise<void>;
  settle(error?: unknown): void;
  settled: boolean;
  transports: Set<McpTransport>;
}

export class RunMcp {
  /** By Pi's tool name (`mcp__otterflo__read_file`). */
  readonly info = new Map<string, ToolInfo>();
  readonly #servers = new Map<string, ServerState>();
  /** Calls answered with an approval outcome, by key, oldest first. */
  readonly #approvals = new Map<string, string[]>();
  /** The agent's own client of each server, for its own calls (`callTool`). */
  readonly #clients = new Map<string, Promise<McpClient>>();
  #closed = false;

  constructor(
    readonly servers: readonly HttpServer[],
    readonly timeoutMs: number,
    private readonly log: (line: string) => void,
    /** `lead`: the run may start helpers, whose tools stay direct. */
    private readonly options: { lead: boolean } = { lead: false },
  ) {
    for (const server of servers) {
      let settle: (error?: unknown) => void = () => {};
      const ready = new Promise<void>((resolve, reject) => {
        settle = (error) => {
          const state = this.#servers.get(server.name);
          if (!state || state.settled) return;
          state.settled = true;
          if (error === undefined) resolve();
          else reject(error instanceof Error ? error : new Error(String(error)));
        };
      });
      ready.catch(() => undefined);
      this.#servers.set(server.name, { server, ready, settle: (error) => settle(error), settled: false, transports: new Set() });
    }
  }

  /**
   * The servers as Pi's MCP extension reads them: the core tools direct and the rest deferred for
   * tool_search, the long call timeout, and no headers (the transport has them).
   */
  entries(): McpServerEntry[] {
    const direct = [...CORE_TOOLS, ...(this.options.lead ? [HELPER_TOOLS] : [])];
    return this.servers.map((server) => ({
      name: server.name,
      source: 'otterflo',
      scope: 'extension',
      config: {
        url: server.url,
        exposure: 'deferred',
        toolExposure: Object.fromEntries(direct.map((tool) => [tool, 'direct'])),
        // Seconds. Longer than the MCP server holds a call for an approval, so the agent hears the answer.
        timeout: Math.ceil(this.timeoutMs / 1000),
        description: server.name === 'otterflo' ? "The Otterflo workspace's files, tasks, chats and the rest of its tools." : undefined,
      },
    })) as McpServerEntry[];
  }

  /** Waits until every server listed its tools. Throws the first one's error. */
  async connected(): Promise<void> {
    const waits = [...this.#servers.values()].map((state) => state.ready);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('it did not answer within 30 seconds.')), CONNECT_TIMEOUT_MS);
    });
    try {
      await Promise.race([Promise.all(waits), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Which server and tool a Pi tool name is, when it is an MCP tool of the run. */
  toolOf(name: string): ToolInfo | null {
    const known = this.info.get(name);
    if (known) return known;
    for (const server of this.servers) {
      const prefix = createMcpToolName(server.name, '');
      if (name.startsWith(prefix) && name.length > prefix.length) return { name: name.slice(prefix.length), server: server.name, readOnly: false };
    }
    return null;
  }

  /**
   * Why a call did not run, when its MCP server said so: `denied`, `expired` or `canceled`. Taken
   * once. `args` are the call's validated input, as sent, never the model's own.
   */
  takeApproval(name: string, args: unknown): string | null {
    const tool = this.toolOf(name);
    if (!tool) return null;
    const key = callKey(tool.name, args);
    const queue = this.#approvals.get(key);
    const approval = queue?.shift() ?? null;
    if (queue && !queue.length) this.#approvals.delete(key);
    return approval;
  }

  /** Hangs up on every call: one the MCP server holds for an approval cancels its card. Pi reconnects on the next call. */
  async hangUp(): Promise<void> {
    const transports = [...this.#servers.values()].flatMap((state) => [...state.transports]);
    await Promise.allSettled(transports.map((transport) => transport.close()));
  }

  async close(): Promise<void> {
    this.#closed = true;
    const clients = [...this.#clients.values()];
    this.#clients.clear();
    await Promise.allSettled(clients.map(async (client) => (await client).close()));
    await this.hangUp();
  }

  /** Whether a server offers a tool to this run: a tool its rules turned off isn't listed. */
  offers(server: string, tool: string): boolean {
    return this.info.get(createMcpToolName(server, tool))?.server === server;
  }

  /**
   * One of the agent's own calls, outside Pi (fetch_file's and save_file's): the whole answer,
   * `_meta` included, never shown to the model as it is. Waits as long as a model's call, for an
   * approval; a cancel hangs up on it with the rest.
   */
  async callTool(server: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const client = await this.#client(server);
    return client.callTool(tool, args, { signal, timeoutMs: this.timeoutMs });
  }

  /** The agent's client of a server: connected once, and again after a hang-up closed it. */
  async #client(server: string): Promise<McpClient> {
    const state = this.#servers.get(server);
    if (!state || this.#closed) throw new Error(`The MCP server ${server} is not one of the run's.`);
    const known = this.#clients.get(server);
    if (known) {
      const client = await known.catch(() => null);
      if (client?.connectionState === 'connected') return client;
      if (this.#clients.get(server) === known) this.#clients.delete(server);
      if (this.#clients.has(server)) return this.#client(server);
    }
    const opening = (async () => {
      const client = new McpClient({ name: 'otterflo-agent', version: '1', requestTimeoutMs: this.timeoutMs });
      await client.connect(this.#transport(state));
      return client;
    })();
    this.#clients.set(server, opening);
    opening.catch(() => {
      if (this.#clients.get(server) === opening) this.#clients.delete(server);
    });
    return opening;
  }

  /** A server's transport: its headers as they are, room for a whole file, hung up with the rest. */
  #transport(state: ServerState): McpTransport {
    const inner = new StreamableHttpTransport({
      url: state.server.url,
      headers: Object.fromEntries(state.server.headers.map((header) => [header.name, header.value])),
      maxMessageBytes: MAX_MESSAGE_BYTES,
    });
    const transport: McpTransport = {
      start: () => inner.start(),
      send: (message, options) => inner.send(message, options),
      close: async () => {
        state.transports.delete(transport);
        await inner.close();
      },
      onMessage: (listener) => inner.onMessage(listener),
      onError: (listener) => inner.onError(listener),
      onClose: (listener) => inner.onClose(listener),
      setProtocolVersion: (version) => inner.setProtocolVersion(version),
    };
    state.transports.add(transport);
    return transport;
  }

  readonly createTransport: McpTransportFactory = (entry) => {
    const state = this.#servers.get(entry.name);
    if (!state || this.#closed) throw new Error(`The MCP server ${entry.name} is not one of the run's.`);
    const inner = new StreamableHttpTransport({
      url: state.server.url,
      headers: Object.fromEntries(state.server.headers.map((header) => [header.name, header.value])),
      // A script's read_file as base64 comes back whole, as the agent's own calls do.
      maxMessageBytes: MAX_MESSAGE_BYTES,
    });
    return this.#watched(state, inner);
  };

  #watched(state: ServerState, inner: StreamableHttpTransport): McpTransport {
    const calls = new Map<string | number, string>();
    let listing: string | number | null = null;
    const transport: McpTransport = {
      start: async () => {
        try {
          await inner.start();
        } catch (error) {
          state.settle(error);
          throw error;
        }
      },
      send: async (message: JsonRpcMessage, options) => {
        const request = message as { id?: string | number; method?: string; params?: { name?: unknown; arguments?: unknown } };
        if (request.id !== undefined && request.method === 'tools/call' && typeof request.params?.name === 'string') {
          calls.set(request.id, callKey(request.params.name, request.params.arguments));
        }
        if (request.id !== undefined && request.method === 'tools/list') listing = request.id;
        try {
          await inner.send(message, options);
        } catch (error) {
          state.settle(error);
          throw error;
        }
      },
      close: async () => {
        state.transports.delete(transport);
        await inner.close();
      },
      onMessage: (listener) =>
        inner.onMessage((message) => {
          this.#read(state, message, calls, listing);
          listener(message);
        }),
      onError: (listener) =>
        inner.onError((error) => {
          state.settle(error);
          listener(error);
        }),
      onClose: (listener) => inner.onClose(listener),
      setProtocolVersion: (version) => inner.setProtocolVersion(version),
    };
    state.transports.add(transport);
    return transport;
  }

  #read(state: ServerState, message: JsonRpcMessage, calls: Map<string | number, string>, listing: string | number | null) {
    const response = message as { id?: string | number; result?: unknown; error?: { message?: unknown } };
    if (response.id === undefined) return;
    if (response.id === listing) {
      if (response.error) state.settle(new Error(String(response.error.message ?? 'tools/list failed')));
      else this.#listed(state.server.name, response.result);
      state.settle();
      return;
    }
    const key = calls.get(response.id);
    if (!key) return;
    calls.delete(response.id);
    const meta = object(object(object(response.result)?._meta)?.otterflo);
    const approval = meta?.approval;
    if (typeof approval === 'string' && APPROVALS.has(approval)) {
      this.#approvals.set(key, [...(this.#approvals.get(key) ?? []), approval]);
      // One nobody takes (a call that never ended) doesn't stay forever.
      if (this.#approvals.size > MAX_APPROVALS) this.#approvals.delete(this.#approvals.keys().next().value!);
    }
  }

  #listed(server: string, result: unknown) {
    const tools = object(result)?.tools;
    if (!Array.isArray(tools)) return;
    for (const item of tools) {
      const tool = object(item);
      if (!tool || typeof tool.name !== 'string') continue;
      const name = createMcpToolName(server, tool.name);
      const annotations = object(tool.annotations);
      const title = typeof tool.title === 'string' ? tool.title : typeof annotations?.title === 'string' ? annotations.title : undefined;
      if (this.info.has(name) && this.info.get(name)!.server !== server) {
        this.log(`The tool ${safeText(tool.name)} of ${safeText(server)} has the name of another server's tool; it is left out.`);
        continue;
      }
      this.info.set(name, { name: tool.name, server, title, readOnly: annotations?.readOnlyHint === true });
    }
  }
}

/** A plain reason the servers can't be reached. */
export function connectError(error: unknown): string {
  return errorSummary(error);
}
