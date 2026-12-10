// A scripted stand-in for the model proxy, for the agent's tests: it answers OpenAI-style Chat
// Completions (`POST /v1/chat/completions`) and Anthropic Messages (`POST /v1/messages`), both
// streaming, with the next turn the test queued. No real model is called.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const PROXY_TOKEN = 'ofp_test-proxy-token';

export type Turn =
  /** `reasoning`: what the model streams as its reasoning first (`reasoning_content`, or a thinking block). */
  | { text: string; finish?: 'stop' | 'length' | 'content_filter'; reasoning?: string }
  | { tools: Array<{ name: string; args: Record<string, unknown> }>; text?: string }
  | { status: number; message: string }
  /** Holds the answer until the agent hangs up. */
  | { hang: true };

export interface SeenCall {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, any>;
}

export interface ScriptedModel {
  /** The proxy root plus /v1, as the run file's `model.baseUrl`. */
  baseUrl: string;
  calls: SeenCall[];
  queue(...turns: Turn[]): void;
  /** Drops the turns nobody used. */
  clear(): void;
  /** Resolves when a held (`hang`) answer was hung up on. */
  hungUp: Promise<void>;
  close(): Promise<void>;
}

const sse = (res: import('node:http').ServerResponse, data: unknown, event?: string) =>
  res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);

function chat(res: import('node:http').ServerResponse, turn: Exclude<Turn, { status: number } | { hang: true }>) {
  const chunk = (delta: Record<string, unknown> | null, finish: string | null = null, usage?: Record<string, number>) => {
    const body: Record<string, unknown> = { id: 'chatcmpl-test', object: 'chat.completion.chunk', created: 0, model: 'test-model', choices: delta ? [{ index: 0, delta, finish_reason: finish }] : [] };
    if (usage) body.usage = usage;
    sse(res, body);
  };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  chunk({ role: 'assistant', content: '' });
  if ('reasoning' in turn && turn.reasoning) for (const piece of turn.reasoning.match(/.{1,12}/gs) ?? []) chunk({ reasoning_content: piece });
  if (turn.text) for (const piece of turn.text.match(/.{1,12}/gs) ?? []) chunk({ content: piece });
  if ('tools' in turn) {
    turn.tools.forEach((tool, index) =>
      chunk({ tool_calls: [{ index, id: `call_${index + 1}_${tool.name}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] }),
    );
    chunk({}, 'tool_calls');
  } else {
    chunk({}, turn.finish ?? 'stop');
  }
  chunk(null, null, { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 });
  res.end('data: [DONE]\n\n');
}

function messages(res: import('node:http').ServerResponse, turn: Exclude<Turn, { status: number } | { hang: true }>) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  sse(res, { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'test-model', content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } }, 'message_start');
  let index = 0;
  if ('reasoning' in turn && turn.reasoning) {
    sse(res, { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } }, 'content_block_start');
    sse(res, { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: turn.reasoning } }, 'content_block_delta');
    sse(res, { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'sig-test' } }, 'content_block_delta');
    sse(res, { type: 'content_block_stop', index }, 'content_block_stop');
    index++;
  }
  if (turn.text) {
    sse(res, { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, 'content_block_start');
    sse(res, { type: 'content_block_delta', index, delta: { type: 'text_delta', text: turn.text } }, 'content_block_delta');
    sse(res, { type: 'content_block_stop', index }, 'content_block_stop');
    index++;
  }
  if ('tools' in turn) {
    for (const tool of turn.tools) {
      sse(res, { type: 'content_block_start', index, content_block: { type: 'tool_use', id: `toolu_${index}_${tool.name}`, name: tool.name, input: {} } }, 'content_block_start');
      sse(res, { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.args) } }, 'content_block_delta');
      sse(res, { type: 'content_block_stop', index }, 'content_block_stop');
      index++;
    }
  }
  const stop = 'tools' in turn ? 'tool_use' : turn.finish === 'length' ? 'max_tokens' : turn.finish === 'content_filter' ? 'refusal' : 'end_turn';
  sse(res, { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } }, 'message_delta');
  sse(res, { type: 'message_stop' }, 'message_stop');
  res.end();
}

export async function startScriptedModel(host = '127.0.0.1'): Promise<ScriptedModel> {
  const calls: SeenCall[] = [];
  const turns: Turn[] = [];
  let hangUp: () => void = () => {};
  const hungUp = new Promise<void>((resolve) => (hangUp = resolve));
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, any>;
    // The path without its query (Anthropic's client asks for `?beta=true`), as the proxy routes it.
    const path = (req.url ?? '').split('?')[0]!;
    calls.push({ path, headers: req.headers, body });
    const token = req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const anthropic = path === '/v1/messages';
    const error = (status: number, message: string) =>
      res
        .writeHead(status, { 'content-type': 'application/json' })
        .end(JSON.stringify(anthropic ? { type: 'error', error: { type: 'permission_error', message } } : { error: { type: 'invalid_request_error', message } }));
    if (token !== PROXY_TOKEN) return error(401, 'The token is not a run token.');
    if (path !== '/v1/chat/completions' && !anthropic) return error(404, `No route for ${path}.`);
    const turn = turns.shift() ?? { text: 'Done.' };
    if ('status' in turn) return error(turn.status, turn.message);
    if ('hang' in turn) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.on('close', () => hangUp());
      return;
    }
    if (anthropic) messages(res, turn);
    else chat(res, turn);
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://${host}:${port}/v1`,
    calls,
    queue: (...next) => turns.push(...next),
    clear: () => {
      turns.length = 0;
    },
    hungUp,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
