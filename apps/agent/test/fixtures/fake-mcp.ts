// A stand-in for the API's MCP server (through the gateway), for the agent's tests: Streamable
// HTTP with JSON answers, the run token checked, and write_file held for an approval the test
// answers, the way the API's MCP server holds a call under Ask (contracts/builtin-agent.md,
// "Approvals").
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export const MCP_TOKEN = 'ofr_test-run-token';

export type Answer = 'allow' | 'deny' | 'expire';

export interface HeldCall {
  path: string;
  /** Answers the person's approval: the call runs, or comes back as an error saying why it didn't. */
  answer(answer: Answer): void;
  /** Resolves when the agent hung up on the call (it was canceled). */
  hungUp: Promise<void>;
}

/** A file the fake keeps: what read_file with `as: "base64"` gives and write_file with `contentBase64` saves. */
export interface FakeFile {
  bytes: Buffer;
  version: number;
  mediaType: string;
}

export interface FakeMcp {
  url: string;
  /** Calls by tool, with their arguments. */
  calls: Array<{ tool: string; args: Record<string, unknown> }>;
  /** Files by workspace path, for read_file as base64 and write_file with contentBase64. */
  files: Map<string, FakeFile>;
  /** How many connections initialized (each client's `initialize`). */
  initializes: number;
  /** Waits for the next write_file the agent makes, held until the test answers it. */
  nextHeld(): Promise<HeldCall>;
  /** Answer every write_file at once, without holding it. */
  autoAnswer: Answer | null;
  /** Offer post_message, as the API's MCP server does for a run with posts. */
  posting: boolean;
  /** Authorization headers it saw. */
  authorizations: string[];
  close(): Promise<void>;
}

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const failure = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });

/** A file's type by its name, as the API's would be. */
const TYPES: Record<string, string> = {
  png: 'image/png',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  md: 'text/markdown',
};
const typeOf = (path: string) => TYPES[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
const refused = (approval: 'denied' | 'expired', text: string) => ({ isError: true, content: [{ type: 'text' as const, text }], _meta: { otterflo: { approval } } });

export async function startFakeMcp(host = '127.0.0.1'): Promise<FakeMcp> {
  const calls: FakeMcp['calls'] = [];
  const files: FakeMcp['files'] = new Map();
  let initializes = 0;
  const authorizations: string[] = [];
  const held: HeldCall[] = [];
  const waiting: Array<(call: HeldCall) => void> = [];
  const fake = { autoAnswer: null as Answer | null, posting: false };

  const hold = (path: string, signal: AbortSignal): Promise<Answer> =>
    new Promise((resolve) => {
      if (fake.autoAnswer) return resolve(fake.autoAnswer);
      let hangUp: () => void = () => {};
      const hungUp = new Promise<void>((done) => (hangUp = done));
      signal.addEventListener('abort', () => hangUp(), { once: true });
      const call: HeldCall = { path, answer: resolve, hungUp };
      const next = waiting.shift();
      if (next) next(call);
      else held.push(call);
    });

  const build = (request: IncomingMessage) => {
    const server = new McpServer({ name: 'otterflo', version: '0.0.1' });
    server.registerTool(
      'read_file',
      {
        title: 'Read file',
        description: 'Reads a workspace file.',
        inputSchema: { path: z.string(), as: z.enum(['base64']).optional() },
        annotations: { readOnlyHint: true },
      },
      async ({ path, as }) => {
        calls.push({ tool: 'read_file', args: { path, ...(as ? { as } : {}) } });
        if (as !== 'base64') return json({ path, version: 3, content: '# Launch notes\n' });
        // The whole file, as the API's read_file gives it (contracts/agent-runs.md, "Files as base64").
        const file = files.get(path);
        if (!file) return failure(`There is no file at ${path}.`);
        return json({ path, version: file.version, size: file.bytes.length, mediaType: file.mediaType, url: `https://otterflo.example/files${path}`, contentBase64: file.bytes.toString('base64') });
      },
    );
    server.registerTool(
      'write_file',
      {
        title: 'Write file',
        description: 'Saves a workspace file.',
        inputSchema: {
          path: z.string(),
          content: z.string().optional(),
          contentBase64: z.string().optional(),
          baseVersion: z.number().optional(),
          apiToken: z.string().optional(),
        },
        annotations: { readOnlyHint: false },
      },
      async (args, extra) => {
        calls.push({ tool: 'write_file', args });
        const answer = await hold(args.path, extra.signal);
        if (answer === 'deny') return refused('denied', "The person you work for said no to write_file. Don't try it again; carry on without it, or say what you need in your last message.");
        if (answer === 'expire') return refused('expired', "Nobody answered the approval for write_file within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.");
        if (typeof args.contentBase64 !== 'string') return json({ path: args.path, version: 4 });
        // A binary file: kept, with versions and baseVersion as the API has them.
        const known = files.get(args.path);
        if (known && args.baseVersion !== undefined && args.baseVersion !== known.version) {
          return failure(`Not saved: ${args.path} changed after version ${args.baseVersion}. It is now at version ${known.version}.`);
        }
        const bytes = Buffer.from(args.contentBase64, 'base64');
        const version = (known?.version ?? 0) + 1;
        files.set(args.path, { bytes, version, mediaType: typeOf(args.path) });
        return json({ path: args.path, version, size: bytes.length, created: !known, url: `https://otterflo.example/files${args.path}` });
      },
    );
    server.registerTool(
      'list_files',
      { title: 'List files', description: 'Lists a folder.', inputSchema: { path: z.string().optional() }, annotations: { readOnlyHint: true } },
      async (args) => {
        calls.push({ tool: 'list_files', args });
        return json({ entries: [{ path: '/Marketing/launch-notes.md' }, { path: '/Marketing/plan.md' }] });
      },
    );
    // A tool past the core ones: declared only once tool_search finds it (contracts/builtin-agent.md, "Tool search").
    server.registerTool(
      'design_get_info',
      { title: 'Design info', description: 'Describes a design: its artboards and size.', inputSchema: { path: z.string() }, annotations: { readOnlyHint: true } },
      async (args) => {
        calls.push({ tool: 'design_get_info', args });
        return json({ path: args.path, artboards: 2 });
      },
    );
    if (fake.posting) {
      server.registerTool(
        'post_message',
        {
          title: 'Post a message',
          description: 'Posts to the people you work for.',
          inputSchema: { text: z.string(), attachments: z.array(z.string()).optional() },
          annotations: { readOnlyHint: false },
        },
        async (args) => {
          calls.push({ tool: 'post_message', args });
          return json({ posted: true, count: calls.filter((call) => call.tool === 'post_message').length, left: 19 });
        },
      );
    }
    void request;
    return server;
  };

  const http: Server = createServer(async (req, res) => {
    authorizations.push(String(req.headers.authorization ?? ''));
    if (req.headers.authorization !== `Bearer ${MCP_TOKEN}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown;
    if ((body as { method?: unknown } | null)?.method === 'initialize') initializes++;
    // Stateless: a server and a transport for each request.
    const server = build(req);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => http.listen(0, host, resolve));
  const { port } = http.address() as AddressInfo;

  return {
    url: `http://${host}:${port}/mcp`,
    calls,
    files,
    get initializes() {
      return initializes;
    },
    authorizations,
    get autoAnswer() {
      return fake.autoAnswer;
    },
    set autoAnswer(value) {
      fake.autoAnswer = value;
    },
    get posting() {
      return fake.posting;
    },
    set posting(value) {
      fake.posting = value;
    },
    nextHeld: () => {
      const call = held.shift();
      return call ? Promise.resolve(call) : new Promise((resolve) => waiting.push(resolve));
    },
    close: () =>
      new Promise((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
