import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../../log.js';
import type { StepUsage } from '../../models/cost.js';
import { ModelProxy, type ProxyRoute } from '../model-proxy.js';
import { UsageReader } from '../usage.js';

interface Seen {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, any> | null;
}

/** A stand-in for a model provider: it records each call and answers with a script. */
async function startUpstream() {
  const seen: Seen[] = [];
  let answer: (call: Seen, res: import('node:http').ServerResponse) => void = (_call, res) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }));
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const call = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: text ? JSON.parse(text) : null };
    seen.push(call);
    answer(call, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    seen,
    answer: (next: typeof answer) => (answer = next),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const sse = (res: import('node:http').ServerResponse, events: Array<[string | null, Record<string, unknown>]>) => {
  if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [event, data] of events) res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
};

describe('the model proxy', () => {
  let upstream: Awaited<ReturnType<typeof startUpstream>>;
  let proxy: ModelProxy;
  const usages: StepUsage[] = [];
  const usedModels: string[] = [];
  let refusal: string | null = null;

  const open = (route: Partial<ProxyRoute> & Pick<ProxyRoute, 'api'>) =>
    proxy.open({
      runId: 'run-1',
      route: { baseUrl: route.api === 'anthropic' ? upstream.url : `${upstream.url}/v1`, apiKey: 'sk-real-key', model: 'run-model', ...route },
      onUsage: (usage, model) => {
        usages.push(usage);
        usedModels.push(model);
      },
      refusal: () => refusal,
    });

  beforeAll(async () => {
    upstream = await startUpstream();
    proxy = new ModelProxy({ host: '127.0.0.1', port: 0, publicUrl: 'http://models.otterflo.internal:4310', allowPrivateEndpoints: true, log: silentLogger });
    await proxy.start();
  });
  afterEach(() => {
    usages.length = 0;
    usedModels.length = 0;
    upstream.seen.length = 0;
    refusal = null;
  });
  afterAll(async () => {
    await proxy.stop();
    await upstream.close();
  });

  it('hands out a token and the base URL each API expects', () => {
    const anthropic = open({ api: 'anthropic' });
    const openai = open({ api: 'openai' });
    expect(anthropic.token).toMatch(/^ofp_[A-Za-z0-9_-]{43}$/);
    expect(anthropic.token).not.toBe(openai.token);
    // Claude Code adds /v1/messages to its base; OpenAI-style clients add /chat/completions.
    expect(anthropic.baseUrl).toBe('http://models.otterflo.internal:4310');
    expect(openai.baseUrl).toBe('http://models.otterflo.internal:4310/v1');
  });

  it('injects the real key, puts in the run model, and never passes the proxy token on (Anthropic)', async () => {
    const { token } = open({ api: 'anthropic' });
    upstream.answer((_call, res) =>
      res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_1', 'set-cookie': 'a=b' }).end(
        JSON.stringify({ id: 'msg_1', usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 } }),
      ),
    );
    const res = await fetch(`${proxy.localUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': token, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', cookie: 'session=1' },
      body: JSON.stringify({ model: 'claude-fable-5-2', max_tokens: 10, messages: [] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('request-id')).toBe('req_1');
    expect(res.headers.get('set-cookie')).toBeNull();
    const [call] = upstream.seen;
    expect(call!.path).toBe('/v1/messages');
    expect(call!.headers['x-api-key']).toBe('sk-real-key');
    expect(call!.headers.authorization).toBeUndefined();
    expect(call!.headers.cookie).toBeUndefined();
    expect(call!.headers['anthropic-version']).toBe('2023-06-01');
    // Whatever the agent asked for, the call uses the run's model.
    expect(call!.body).toMatchObject({ model: 'run-model', max_tokens: 10 });
    expect(JSON.stringify(call)).not.toContain(token);
    // Cache reads and writes count as input.
    expect(usages).toEqual([{ inputTokens: 160, outputTokens: 20, cachedInputTokens: 50 }]);
  });

  it("sends calls for the fast model to it, and every other call to the run's model", async () => {
    const { token } = open({ api: 'anthropic', model: 'claude-sonnet-5-5', fastModel: 'claude-haiku-5-5' });
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { input_tokens: 5, output_tokens: 1 } })));
    const call = (model: string) =>
      fetch(`${proxy.localUrl}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token, 'content-type': 'application/json' }, body: JSON.stringify({ model, messages: [] }) });
    await call('claude-haiku-5-5');
    await call('claude-opus-5-5');
    expect(upstream.seen.map((seen) => seen.body?.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    // Each call is counted with the model that made it, so it is priced right.
    expect(usedModels).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
  });

  it('accepts Anthropic calls with or without /v1, and OpenAI-style calls with a bearer token', async () => {
    const anthropic = open({ api: 'anthropic' });
    await fetch(`${proxy.localUrl}/messages`, { method: 'POST', headers: { 'x-api-key': anthropic.token }, body: '{}' });
    expect(upstream.seen.at(-1)!.path).toBe('/v1/messages');

    const openai = open({ api: 'openai' });
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { prompt_tokens: 7, completion_tokens: 3 } })));
    const res = await fetch(`${proxy.localUrl}/v1/chat/completions?x=1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${openai.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-anything', messages: [] }),
    });
    expect(res.status).toBe(200);
    const call = upstream.seen.at(-1)!;
    expect(call.path).toBe('/v1/chat/completions?x=1');
    expect(call.headers.authorization).toBe('Bearer sk-real-key');
    expect(call.headers['x-api-key']).toBeUndefined();
    expect(call.body).toEqual({ model: 'run-model', messages: [] });
    expect(usages.at(-1)).toEqual({ inputTokens: 7, outputTokens: 3, cachedInputTokens: 0 });
  });

  it('sends no key to an OpenAI-compatible endpoint that takes none', async () => {
    const { token } = open({ api: 'openai', apiKey: null });
    await fetch(`${proxy.localUrl}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
    expect(upstream.seen.at(-1)!.headers.authorization).toBeUndefined();
  });

  it('refuses a wrong token, a closed one, and calls it does not forward', async () => {
    const wrong = await fetch(`${proxy.localUrl}/v1/messages`, { method: 'POST', headers: { 'x-api-key': 'ofp_not-a-token' }, body: '{}' });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ type: 'error', error: { type: 'authentication_error', message: expect.stringMatching(/not valid/) } });
    const realKey = await fetch(`${proxy.localUrl}/v1/messages`, { method: 'POST', headers: { 'x-api-key': 'sk-real-key' }, body: '{}' });
    expect(realKey.status).toBe(401);

    const { token } = open({ api: 'openai' });
    proxy.close(token);
    const closed = await fetch(`${proxy.localUrl}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
    expect(closed.status).toBe(401);

    const live = open({ api: 'openai' });
    for (const [method, path] of [
      ['POST', '/v1/files'],
      ['POST', '/v1/embeddings'],
      ['GET', '/v1/chat/completions'],
      ['POST', '/v1/chat/completions/../../files'],
    ] as const) {
      const res = await fetch(`${proxy.localUrl}${path}`, { method, headers: { authorization: `Bearer ${live.token}` }, ...(method === 'POST' ? { body: '{}' } : {}) });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect(upstream.seen).toEqual([]);
  });

  it('refuses calls once the budget is spent, without calling the provider', async () => {
    const { token } = open({ api: 'openai' });
    refusal = 'This run reached its spending limit of $0.50, so Otterflo stopped its model calls.';
    const res = await fetch(`${proxy.localUrl}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { type: 'permission_error', message: refusal } });
    expect(upstream.seen).toEqual([]);
  });

  it('streams Anthropic events through as they come, and counts their tokens', async () => {
    const { token } = open({ api: 'anthropic' });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    upstream.answer((_call, res) => {
      sse(res, [
        ['message_start', { type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 } } }],
        ['content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } }],
      ]);
      void gate.then(() => {
        sse(res, [['message_delta', { type: 'message_delta', usage: { output_tokens: 40 } }]]);
        res.end();
      });
    });
    const res = await fetch(`${proxy.localUrl}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token }, body: JSON.stringify({ stream: true }) });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = res.body!.getReader();
    // The first events arrive before the provider has finished.
    let text = '';
    while (!text.includes('Hello')) text += new TextDecoder().decode((await reader.read()).value);
    expect(usages).toEqual([]);
    release();
    while (!(await reader.read()).done);
    expect(usages).toEqual([{ inputTokens: 1200, outputTokens: 40, cachedInputTokens: 200 }]);
  });

  it('asks OpenAI-style streams for their usage, and counts Chat Completions and Responses streams', async () => {
    const { token } = open({ api: 'openai' });
    upstream.answer((_call, res) => {
      sse(res, [
        [null, { choices: [{ delta: { content: 'Hi' } }] }],
        [null, { choices: [], usage: { prompt_tokens: 1200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 200 } } }],
      ]);
      res.end('data: [DONE]\n\n');
    });
    const chat = await fetch(`${proxy.localUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ stream: true, stream_options: { other: 1 }, messages: [] }),
    });
    expect(await chat.text()).toContain('data: [DONE]');
    expect(upstream.seen.at(-1)!.body!.stream_options).toEqual({ other: 1, include_usage: true });
    expect(usages.at(-1)).toEqual({ inputTokens: 1200, outputTokens: 40, cachedInputTokens: 200 });

    upstream.answer((_call, res) => {
      sse(res, [
        ['response.output_text.delta', { type: 'response.output_text.delta', delta: 'Hi' }],
        ['response.completed', { type: 'response.completed', response: { usage: { input_tokens: 500, output_tokens: 60, input_tokens_details: { cached_tokens: 100 } } } }],
      ]);
      res.end();
    });
    await (await fetch(`${proxy.localUrl}/v1/responses`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ stream: true }) })).text();
    // Responses calls carry no stream_options.
    expect(upstream.seen.at(-1)!.body!.stream_options).toBeUndefined();
    expect(usages.at(-1)).toEqual({ inputTokens: 500, outputTokens: 60, cachedInputTokens: 100 });
  });

  it('passes provider errors on as they are', async () => {
    const { token } = open({ api: 'anthropic' });
    upstream.answer((_call, res) =>
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })),
    );
    const res = await fetch(`${proxy.localUrl}/v1/messages`, { method: 'POST', headers: { 'x-api-key': token }, body: '{}' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { message: 'invalid x-api-key' } });
    expect(usages).toEqual([]);
  });

  it('refuses model endpoints on private networks when ALLOW_PRIVATE_MODEL_ENDPOINTS is off', async () => {
    const strict = new ModelProxy({ host: '127.0.0.1', port: 0, allowPrivateEndpoints: false, log: silentLogger });
    await strict.start();
    try {
      const route = { api: 'openai' as const, apiKey: null, model: 'm' };
      const literal = strict.open({ runId: 'r', route: { ...route, baseUrl: `${upstream.url}/v1` }, onUsage: () => {}, refusal: () => null });
      const byName = strict.open({
        runId: 'r',
        route: { ...route, baseUrl: `${upstream.url.replace('127.0.0.1', 'localhost')}/v1` },
        onUsage: () => {},
        refusal: () => null,
      });
      for (const token of [literal.token, byName.token]) {
        const res = await fetch(`${strict.localUrl}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
        expect(res.status).toBe(403);
        expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/is on a private network/);
      }
      expect(upstream.seen).toEqual([]);
      // Its own base URL is where it listens, when no public one is set.
      expect(literal.baseUrl).toBe(`${strict.localUrl}/v1`);
    } finally {
      await strict.stop();
    }
  });
});

describe('usage in responses', () => {
  it('reads plain JSON bodies and ignores bodies without usage', () => {
    const json = new UsageReader('application/json');
    json.push(Buffer.from('{"usage":{"input_tokens":5,'));
    json.push(Buffer.from('"output_tokens":6}}'));
    expect(json.end()).toEqual({ inputTokens: 5, outputTokens: 6, cachedInputTokens: 0 });
    const none = new UsageReader('application/json');
    none.push(Buffer.from('{"id":"x"}'));
    expect(none.end()).toBeUndefined();
    const broken = new UsageReader('text/event-stream');
    broken.push(Buffer.from('data: {not json}\n\ndata: [DONE]\n\n'));
    expect(broken.end()).toBeUndefined();
  });

  it('reads events split across chunks', () => {
    const reader = new UsageReader('text/event-stream; charset=utf-8');
    const event = `data: ${JSON.stringify({ usage: { prompt_tokens: 9, completion_tokens: 4 } })}\n\n`;
    for (let i = 0; i < event.length; i += 7) reader.push(Buffer.from(event.slice(i, i + 7)));
    expect(reader.end()).toEqual({ inputTokens: 9, outputTokens: 4, cachedInputTokens: 0 });
  });
});
