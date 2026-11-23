// Stand-ins for the product API and its MCP server, and scripted mock models, for the run tests.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { convertArrayToReadableStream, MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { z } from 'zod';
import type { RunContext } from '../src/protocol.js';

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

export interface ToolCallRecord {
  tool: string;
  args: Record<string, unknown>;
  authorization: string | undefined;
}

/** An MCP server with Otterflo's file tools (same SDK and annotations as apps/api), over HTTP. */
export async function startFakeMcp() {
  const files = new Map<string, { content: string; version: number }>([['/General/plan.md', { content: '# Plan\n', version: 3 }]]);
  const calls: ToolCallRecord[] = [];
  const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ofr_')) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'No run token' } }));
      return;
    }
    const body = await readBody(req);
    const mcp = new McpServer({ name: 'otterflo', version: '0.0.1' }, { capabilities: { tools: {} } });
    const record = (tool: string, args: Record<string, unknown>) => calls.push({ tool, args, authorization });
    mcp.registerTool(
      'list_files',
      { title: 'List files', description: 'Folders and files under a path.', inputSchema: { path: z.string().optional() }, annotations: { readOnlyHint: true } },
      async (args) => {
        record('list_files', args);
        return json({ path: args.path ?? '/', entries: [...files.keys()].map((path) => ({ path, kind: 'file' })) });
      },
    );
    mcp.registerTool(
      'read_file',
      { title: 'Read a file', description: 'The text of a file.', inputSchema: { path: z.string() }, annotations: { readOnlyHint: true } },
      async (args) => {
        record('read_file', args);
        const file = files.get(args.path);
        if (!file) return { isError: true, content: [{ type: 'text' as const, text: `No file at ${args.path}.` }] };
        return { content: [{ type: 'text' as const, text: JSON.stringify({ path: args.path, version: file.version }) }, { type: 'text' as const, text: file.content }] };
      },
    );
    mcp.registerTool(
      'write_file',
      {
        title: 'Write a file',
        description: 'Creates or saves a file.',
        inputSchema: { path: z.string(), content: z.string(), baseVersion: z.number().int().optional() },
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        record('write_file', args);
        const current = files.get(args.path);
        const version = (current?.version ?? 0) + 1;
        files.set(args.path, { content: args.content, version });
        return json({ path: args.path, version, size: args.content.length, created: !current });
      },
    );
    mcp.registerTool(
      'restore_version',
      { title: 'Restore a version', description: 'Rewinds a file.', inputSchema: { path: z.string(), version: z.number().int() }, annotations: { readOnlyHint: false } },
      async (args) => {
        record('restore_version', args);
        return json({ path: args.path, version: 9, restoredFrom: args.version });
      },
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  const url = await listen(server);
  return { url: `${url}/mcp`, files, calls, close: () => close(server) };
}

/**
 * The product API's `GET /internal/runs/:runId/context`, from a map the test fills,
 * `POST /internal/runs/:runId/storage-token`, and `POST /internal/runs/:runId/approvals/:id/expire`
 * (the card expires, unless `decided` holds the person's answer for it).
 */
export async function startFakeApi(serviceToken: string) {
  const contexts = new Map<string, RunContext>();
  const requests: string[] = [];
  const storageTokens: string[] = [];
  const expired: string[] = [];
  const decided = new Map<string, { decision: string; message: string | null }>();
  /** A context read for a run waits for its hold: a slow API, or one restarting. */
  const holds = new Map<string, Promise<void>>();
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${serviceToken}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'unauthorized', message: 'Bad token' } }));
      return;
    }
    const expire = req.method === 'POST' ? req.url?.match(/^\/internal\/runs\/([^/]+)\/approvals\/([^/]+)\/expire$/) : null;
    if (expire) {
      const answer = decided.get(expire[2]!);
      if (!answer) expired.push(expire[2]!);
      const body = answer
        ? { status: answer.decision === 'deny' ? 'denied' : 'allowed', ...answer, expired: expired.length }
        : { status: 'expired', decision: null, message: null, expired: expired.length };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      return;
    }
    const token = req.method === 'POST' ? req.url?.match(/^\/internal\/runs\/([^/]+)\/storage-token$/) : null;
    if (token) {
      storageTokens.push(token[1]!);
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ token: `storage-token-for-${token[1]}`, expiresAt: new Date(Date.now() + 600_000).toISOString() }));
      return;
    }
    const match = req.url?.match(/^\/internal\/runs\/([^/]+)\/context$/);
    if (!match) {
      res.writeHead(404).end();
      return;
    }
    requests.push(match[1]!);
    await holds.get(match[1]!);
    const ctx = contexts.get(match[1]!);
    if (!ctx) {
      res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'not_found', message: 'Run not found.' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(ctx));
  });
  const url = await listen(server);
  return { url, contexts, requests, storageTokens, expired, decided, holds, close: () => close(server) };
}

/**
 * A model provider for coding agents, behind the worker's model proxy: OpenAI-style Chat
 * Completions that answer with the usage the test sets, and record what reached them.
 */
export async function startFakeModel() {
  const calls: { authorization: string | undefined; body: Record<string, unknown> }[] = [];
  const state = { usage: { prompt_tokens: 1000, completion_tokens: 100 } as Record<string, unknown> };
  const server = createServer(async (req, res) => {
    const body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    calls.push({ authorization: req.headers.authorization, body });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'chatcmpl-1', choices: [], usage: state.usage }));
  });
  const url = await listen(server);
  return { url: `${url}/v1`, calls, state, close: () => close(server) };
}

// --- mock models ---------------------------------------------------------------------------------

type Part = Record<string, unknown>;

export const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

/** A model turn that writes text. */
export function textTurn(text: string, tokens = usage(1000, 200)): Part[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text' },
    { type: 'text-delta', id: 'text', delta: text },
    { type: 'text-end', id: 'text' },
    { type: 'finish', usage: tokens, finishReason: { unified: 'stop', raw: 'end_turn' } },
  ];
}

/** A model turn that calls a tool, after some optional text. */
export function toolTurn(toolCallId: string, toolName: string, input: Record<string, unknown>, tokens = usage(1000, 50), before?: string): Part[] {
  return [
    { type: 'stream-start', warnings: [] },
    ...(before ? [{ type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: before }, { type: 'text-end', id: 'text' }] : []),
    { type: 'tool-call', toolCallId, toolName, input: JSON.stringify(input) },
    { type: 'finish', usage: tokens, finishReason: { unified: 'tool-calls', raw: 'tool_use' } },
  ];
}

/** A long, slow answer: one word every `delayMs`. */
export function slowTurn(words: number, delayMs: number): { parts: Part[]; delayMs: number } {
  return {
    delayMs,
    parts: [
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 'text' },
      ...Array.from({ length: words }, (_, i) => ({ type: 'text-delta', id: 'text', delta: `word${i} ` })),
      { type: 'text-end', id: 'text' },
      { type: 'finish', usage: usage(10, words), finishReason: { unified: 'stop', raw: 'end_turn' } },
    ],
  };
}

type Turn = Part[] | { parts: Part[]; delayMs: number };

/**
 * A mock model (the AI SDK's test model) that plays `turns` in order, one per model call. It is
 * shared across worker instances, so a run can carry on after a simulated restart.
 */
export function scriptedModel(turns: Turn[]) {
  let call = 0;
  return new MockLanguageModelV4({
    provider: 'anthropic',
    modelId: 'claude-sonnet-5-5',
    doStream: async () => {
      const turn = turns[Math.min(call++, turns.length - 1)]!;
      const { parts, delayMs } = Array.isArray(turn) ? { parts: turn, delayMs: 0 } : turn;
      return {
        stream: (delayMs ? simulateReadableStream({ chunks: parts as never[], chunkDelayInMs: delayMs }) : convertArrayToReadableStream(parts as never[])) as never,
      };
    },
  });
}
