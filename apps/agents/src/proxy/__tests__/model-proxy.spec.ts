import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../../log.js';
import type { StepUsage } from '../../models/cost.js';
import { ModelProxy, type ProxyBudget, type ProxyRoute } from '../model-proxy.js';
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

  const open = (route: Partial<ProxyRoute> & Pick<ProxyRoute, 'api'>, extra: { budget?: ProxyBudget; web?: boolean } = {}) =>
    proxy.open({
      runId: 'run-1',
      route: { provider: 'openai-compatible', baseUrl: route.api === 'anthropic' ? upstream.url : `${upstream.url}/v1`, apiKey: 'sk-real-key', model: 'run-model', ...route },
      onUsage: (usage, model) => {
        usages.push(usage);
        usedModels.push(model);
      },
      refusal: () => refusal,
      ...extra,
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
    // Cache reads and writes count as input; writes are priced above it, at the hour's rate without the split.
    expect(usages).toEqual([{ inputTokens: 160, outputTokens: 20, cachedInputTokens: 50, cacheWriteTokens: 10, cacheWrite1hTokens: 10 }]);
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
      const route = { api: 'openai' as const, provider: 'openai-compatible', apiKey: null, model: 'm' };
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

  const post = (token: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${proxy.localUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-api-key': token, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const refusedWith = async (response: Response) => {
    expect(response.status).toBe(400);
    return ((await response.json()) as { error: { message: string } }).error.message;
  };

  it("refuses what would have the provider reach the internet for the sandbox, and says why", async () => {
    const anthropic = open({ api: 'anthropic' });
    const openai = open({ api: 'openai' });
    const messages = [{ role: 'user', content: 'hi' }];
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, mcp_servers: [{ type: 'url', url: 'https://mcp.example.com/sse', name: 'x' }] }))).toMatch(
      /^MCP servers on the model provider's side would reach the internet/,
    );
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, tools: [{ type: 'web_search_20250305', name: 'web_search' }] }))).toMatch(
      /web search would reach the internet for the agent, and this run may not use the web/,
    );
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, tools: [{ type: 'web_fetch_20250910', name: 'web_fetch' }] }))).toMatch(/web fetch would reach/);
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, tools: [{ type: 'code_execution_20250825', name: 'code' }] }))).toMatch(/^Code execution/);
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, tools: [{ type: 'mcp_toolset', mcp_server_name: 'x' }] }))).toMatch(/^MCP servers/);
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages, tools: [{ type: 'bash_20250124', name: 'bash' }] }))).toBe(
      'bash_20250124 tools are not let through: in a run, an agent uses its own tools only.',
    );
    // Tool search's references: Claude Code runs with tool search off, as the Rust runner does.
    const reference = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'tool_reference', tool_name: 'mcp__otterflo__write_file' }] }] };
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages: [reference] }))).toBe("Otterflo doesn't let tool_reference content through to the model provider.");
    const image = { role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png?data=secret' } }] };
    expect(await refusedWith(await post(anthropic.token, '/v1/messages', { messages: [image] }))).toMatch(/^Content the model provider fetches from a URL/);
    expect(await refusedWith(await post(openai.token, '/v1/responses', { input: 'hi', tools: [{ type: 'mcp', server_url: 'https://mcp.example.com' }] }))).toMatch(/^MCP servers/);
    expect(await refusedWith(await post(openai.token, '/v1/responses', { input: 'hi', tools: [{ type: 'web_search' }] }))).toMatch(/web search would reach/);
    expect(await refusedWith(await post(openai.token, '/v1/chat/completions', { messages, web_search_options: {} }))).toMatch(/^Web search would reach/);
    expect(await refusedWith(await post(openai.token, '/v1/chat/completions', { messages, tools: [{ type: 'retrieval' }] }))).toMatch(/^retrieval tools are not let through/);
    expect(upstream.seen).toEqual([]);
  });

  const answerOk = () =>
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { input_tokens: 10, output_tokens: 1 } })));

  it('finds a URL the provider would fetch in every form it can take, and refuses other shapes', async () => {
    answerOk();
    const { token } = open({ api: 'openai' });
    const chat = (part: unknown, extra: Record<string, unknown> = {}) =>
      post(token, '/v1/chat/completions', { messages: [{ role: 'user', content: [part] }], ...extra });
    const responses = (input: unknown) => post(token, '/v1/responses', { input });
    const url = 'https://example.com/a.png?data=secret';
    const fetched = /^Content the model provider fetches from a URL would reach the internet/;
    // Mistral takes image_url as a plain string, and fetches it.
    expect(await refusedWith(await chat({ type: 'image_url', image_url: url }))).toMatch(fetched);
    expect(await refusedWith(await chat({ type: 'image_url', image_url: { url } }))).toMatch(fetched);
    expect(await refusedWith(await chat({ type: 'input_audio', input_audio: { data: url, format: 'wav' } }))).toMatch(fetched);
    expect(await refusedWith(await chat({ type: 'input_audio', input_audio: url }))).toMatch(fetched);
    expect(await refusedWith(await chat({ type: 'file', file: { filename: 'a.pdf', file_data: url } }))).toMatch(fetched);
    expect(await refusedWith(await chat({ type: 'text', text: 'hi' }, { prediction: { type: 'content', content: [{ type: 'image_url', image_url: url }] } }))).toMatch(fetched);
    expect(await refusedWith(await responses([{ role: 'user', content: [{ type: 'input_image', image_url: url }] }]))).toMatch(fetched);
    expect(await refusedWith(await responses([{ role: 'user', content: [{ type: 'input_image', image_url: { url } }] }]))).toMatch(fetched);
    expect(await refusedWith(await responses([{ role: 'user', content: [{ type: 'input_file', file_url: url }] }]))).toMatch(fetched);
    expect(await refusedWith(await responses([{ role: 'user', content: [{ type: 'input_file', filename: 'a.pdf', file_data: url }] }]))).toMatch(fetched);
    expect(await refusedWith(await responses([{ type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: url }] }]))).toMatch(fetched);
    expect(await refusedWith(await responses([{ type: 'custom_tool_call_output', call_id: 'c2', output: [{ type: 'input_image', image_url: url }] }]))).toMatch(fetched);
    // Shapes with somewhere else to put a URL.
    expect(await refusedWith(await chat({ type: 'image_url', image_url: { href: url } }))).toBe('image_url may hold url and detail only, not href.');
    expect(await refusedWith(await chat({ type: 'image_url', image_url: 42 }))).toBe('image_url must be a URL, or an object with a url.');
    expect(await refusedWith(await chat({ type: 'file', file: { file_url: url } }))).toBe('file may hold file_data and filename only, not file_url.');
    expect(await refusedWith(await chat({ type: 'input_audio', input_audio: { data: 'AAAA', url } }))).toBe('input_audio may hold data and format only, not url.');
    expect(await refusedWith(await chat({ type: 'file', file: { file_data: { url } } }))).toBe('Inline data must be text: base64, or a data: URL.');
    expect(upstream.seen).toEqual([]);

    // Inline content passes.
    for (const part of [
      { type: 'image_url', image_url: 'data:image/png;base64,AAAA' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA', detail: 'low' } },
      { type: 'input_audio', input_audio: { data: 'AAAA', format: 'wav' } },
      { type: 'file', file: { filename: 'a.pdf', file_data: 'data:application/pdf;base64,AAAA' } },
    ]) {
      expect((await chat(part)).status).toBe(200);
    }
    expect((await responses([{ role: 'user', content: [{ type: 'input_file', filename: 'a.pdf', file_data: 'JVBERi0x' }] }])).status).toBe(200);
    // And a URL, when the run may use the web.
    const web = open({ api: 'openai' }, { web: true });
    const allowed = await post(web.token, '/v1/chat/completions', { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: url }] }] });
    expect(allowed.status).toBe(200);
    expect(upstream.seen).toHaveLength(6);
  });

  it("passes the agent's own tools and the known fields, and leaves out the rest", async () => {
    const { token } = open({ api: 'anthropic' });
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } })));
    const call = {
      model: 'x',
      max_tokens: 100,
      system: [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }] }] },
      ],
      tools: [{ name: 'Bash', input_schema: { type: 'object' } }, { type: 'custom', name: 'Read', input_schema: {} }],
      speed: 'fast',
      inference_geo: 'us',
      service_tier: 'priority',
    };
    expect((await post(token, '/v1/messages', call)).status).toBe(200);
    const sent = upstream.seen.at(-1)!.body!;
    expect(Object.keys(sent).sort()).toEqual(['max_tokens', 'messages', 'model', 'system', 'tools']);
    expect(sent.tools).toEqual(call.tools);
  });

  it('lets web search and fetch through only when the run may use the web, with limits', async () => {
    const { token } = open({ api: 'anthropic', provider: 'anthropic', model: 'claude-sonnet-5-5' }, { web: true });
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } })));
    const tools = [{ type: 'web_search_20250305', name: 'web_search' }, { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 2 }];
    expect((await post(token, '/v1/messages', { max_tokens: 10, messages: [], tools }, { 'anthropic-beta': 'web-fetch-2025-09-10' })).status).toBe(200);
    const seen = upstream.seen.at(-1)!;
    expect(seen.body!.tools).toEqual([
      { type: 'web_search_20250305', name: 'web_search', max_uses: 5 },
      { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 2, max_content_tokens: 20_000 },
    ]);
    expect(seen.headers['anthropic-beta']).toBe('web-fetch-2025-09-10');
    // OpenAI's web search has no price here, so it can't be counted.
    const openai = open({ api: 'openai', provider: 'openai', model: 'gpt-6.2-sol' }, { web: true });
    expect(await refusedWith(await post(openai.token, '/v1/responses', { input: 'hi', tools: [{ type: 'web_search' }] }))).toMatch(/has no price in Otterflo yet/);
  });

  it('sends only the betas it needs, and no openai-beta', async () => {
    const anthropic = open({ api: 'anthropic' });
    await post(anthropic.token, '/v1/messages', { messages: [] }, { 'anthropic-beta': 'prompt-caching-2024-07-31, oauth-2025-04-20,context-1m-2025-08-07, web-search-2025-03-05', 'anthropic-version': 'latest; x=y' });
    const sent = upstream.seen.at(-1)!.headers;
    expect(sent['anthropic-beta']).toBe('prompt-caching-2024-07-31,context-1m-2025-08-07');
    expect(sent['anthropic-version']).toBe('2023-06-01');
    await post(anthropic.token, '/v1/messages', { messages: [] }, { 'anthropic-beta': 'files-api-2025-04-14' });
    expect(upstream.seen.at(-1)!.headers['anthropic-beta']).toBeUndefined();
    const openai = open({ api: 'openai' });
    await post(openai.token, '/v1/responses', { input: 'hi' }, { 'openai-beta': 'assistants=v2' });
    expect(upstream.seen.at(-1)!.headers['openai-beta']).toBeUndefined();
  });

  it('refuses background responses, which could not be counted', async () => {
    const { token } = open({ api: 'openai' });
    expect(await refusedWith(await post(token, '/v1/responses', { input: 'hi', background: true }))).toBe(
      "Background responses can't be counted while they run, so Otterflo refuses them.",
    );
    expect(upstream.seen).toEqual([]);
  });

  /** An upstream that holds each answer until the test releases it. */
  const held = () => {
    const waiting: Array<(usage: Record<string, number>) => void> = [];
    upstream.answer((_call, res) => {
      waiting.push((usage) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ usage })));
    });
    return waiting;
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(check()).toBe(true);
  };

  it('lets a run have four calls going at once; the next waits for a place', async () => {
    const waiting = held();
    const { token } = open({ api: 'anthropic' });
    const calls = Array.from({ length: 6 }, () => post(token, '/v1/messages', { max_tokens: 10, messages: [] }));
    await until(() => upstream.seen.length === 4);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(upstream.seen).toHaveLength(4);
    waiting.shift()!({ input_tokens: 1, output_tokens: 1 });
    await until(() => upstream.seen.length === 5);
    while (waiting.length || upstream.seen.length < 6) {
      waiting.shift()?.({ input_tokens: 1, output_tokens: 1 });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect((await Promise.all(calls)).map((response) => response.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(usages).toHaveLength(6);
  });

  it("reserves each call's worst case, so calls at once can't pass the budget, and stops a run whose next call could", async () => {
    const waiting = held();
    let spent = 0;
    let stopped = false;
    // claude-sonnet-5-5: $10 per million output tokens, so 1,000 output tokens can cost 1 cent.
    const budget: ProxyBudget = { spentCents: () => spent, maxCents: 2.5, stop: () => (stopped = true) };
    const { token } = proxy.open({
      runId: 'run-2',
      route: { api: 'anthropic', provider: 'anthropic', baseUrl: upstream.url, apiKey: 'k', model: 'claude-sonnet-5-5' },
      onUsage: (usage) => {
        usages.push(usage);
        spent += ((usage.inputTokens ?? 0) * 2 + (usage.outputTokens ?? 0) * 10) / 10_000;
      },
      refusal: () => null,
      budget,
    });
    const call = () => post(token, '/v1/messages', { max_tokens: 1_000, messages: [] });
    const calls = [call(), call(), call()];
    // Two fit in 2.5 cents; the third waits for one of them to settle.
    await until(() => upstream.seen.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(upstream.seen).toHaveLength(2);
    waiting.shift()!({ input_tokens: 10, output_tokens: 10 });
    await until(() => upstream.seen.length === 3);
    for (const release of waiting.splice(0)) release({ input_tokens: 10, output_tokens: 10 });
    expect((await Promise.all(calls)).map((response) => response.status)).toEqual([200, 200, 200]);
    // A call that could cost more than is left, with nothing else going: refused, and the run stops.
    const huge = await post(token, '/v1/messages', { max_tokens: 1_000_000, messages: [] });
    expect(huge.status).toBe(403);
    expect(((await huge.json()) as { error: { message: string } }).error.message).toMatch(
      /^This model call could cost up to \$10\.00, more than the \$0\.0\d left of the run's spending limit of \$0\.0\d, so Otterflo stopped the run\.$/,
    );
    expect(stopped).toBe(true);
    expect(upstream.seen).toHaveLength(3);
  });

  /** A run of gpt-6.2-sol (at most $4 per million tokens in and $15 out) with a spending limit. */
  const pricedRun = (runId: string, maxCents: number) => {
    answerOk();
    const run = { stopped: false, token: '' };
    run.token = proxy.open({
      runId,
      route: { api: 'openai', provider: 'openai', baseUrl: `${upstream.url}/v1`, apiKey: 'k', model: 'gpt-6.2-sol' },
      onUsage: (usage) => usages.push(usage),
      refusal: () => null,
      budget: { spentCents: () => 0, maxCents, stop: () => (run.stopped = true) },
    }).token;
    return run;
  };
  const costMessage = async (response: Response) => {
    expect(response.status).toBe(403);
    return ((await response.json()) as { error: { message: string } }).error.message;
  };

  it('reserves the output of every choice a call asks for', async () => {
    const run = pricedRun('run-choices', 500);
    const messages = [{ role: 'user', content: 'hi' }];
    // Without max_tokens, one choice may write 128,000 tokens: up to $1.92.
    expect((await post(run.token, '/v1/chat/completions', { messages })).status).toBe(200);
    // Three may write three times that, more than the $5.00 limit.
    expect(await costMessage(await post(run.token, '/v1/chat/completions', { messages, n: 3 }))).toMatch(/^This model call could cost up to \$5\.76, /);
    expect(run.stopped).toBe(true);
    expect(upstream.seen).toHaveLength(1);
  });

  it('counts what a call continues on the provider\'s side, and refuses what it cannot count', async () => {
    const run = pricedRun('run-stored', 100);
    // Nothing this run streamed: the proxy can't know what the provider bills for it.
    expect(await refusedWith(await post(run.token, '/v1/responses', { previous_response_id: 'resp_elsewhere', input: 'go on', max_output_tokens: 100 }))).toBe(
      "This call refers to the stored response resp_elsewhere the run didn't stream through Otterflo's model proxy, so what it costs can't be counted. Send the conversation in the call instead.",
    );
    expect(await refusedWith(await post(run.token, '/v1/responses', { input: [{ type: 'item_reference', id: 'msg_elsewhere' }], max_output_tokens: 100 }))).toMatch(
      /^This call refers to the stored item msg_elsewhere the run didn't stream/,
    );
    expect(await refusedWith(await post(run.token, '/v1/responses', { input: [{ type: 'item_reference' }] }))).toBe('An item_reference needs the id of an item.');
    expect(await refusedWith(await post(run.token, '/v1/responses', { previous_response_id: { id: 'resp_a' }, input: 'go on' }))).toBe('previous_response_id must be the id of a response.');
    expect(upstream.seen).toEqual([]);

    // A streamed response that read 300,000 tokens and wrote 1,000.
    upstream.answer((_call, res) => {
      sse(res, [
        ['response.created', { type: 'response.created', response: { id: 'resp_a', output: [], usage: null } }],
        [
          'response.completed',
          { type: 'response.completed', response: { id: 'resp_a', output: [{ id: 'msg_a', type: 'message' }], usage: { input_tokens: 300_000, output_tokens: 1_000 } } },
        ],
      ]);
      res.end();
    });
    await (await post(run.token, '/v1/responses', { input: 'hi', stream: true, max_output_tokens: 1_000 })).text();
    answerOk();
    // Its items can be referred to now.
    expect((await post(run.token, '/v1/responses', { input: [{ type: 'item_reference', id: 'msg_a' }], max_output_tokens: 100 })).status).toBe(200);
    // Continuing it bills its 301,000 tokens again as input: up to $1.22 with this call's output.
    const more = await post(run.token, '/v1/responses', { previous_response_id: 'resp_a', input: 'go on', max_output_tokens: 1_000 });
    expect(await costMessage(more)).toMatch(/^This model call could cost up to \$1\.22, more than the \$1\.00 left/);
    expect(run.stopped).toBe(true);
    expect(upstream.seen).toHaveLength(2);
  });

  it('counts an answer whose usage it could not read at its worst case', async () => {
    const { token } = open({ api: 'anthropic', provider: 'anthropic', model: 'claude-sonnet-5-5' });
    // An answer without usage, and a stream cut off after message_start.
    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_1', content: [] })));
    await (await post(token, '/v1/messages', { max_tokens: 500, messages: [] })).text();
    expect(usages.at(-1)).toMatchObject({ outputTokens: 500 });
    expect(usages.at(-1)!.inputTokens).toBeGreaterThan(0);

    upstream.answer((_call, res) => {
      sse(res, [['message_start', { type: 'message_start', message: { usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }]]);
      setTimeout(() => res.destroy(), 20);
    });
    await (await post(token, '/v1/messages', { max_tokens: 700, stream: true, messages: [] })).text().catch(() => '');
    await until(() => usages.length === 2);
    expect(usages.at(-1)).toMatchObject({ inputTokens: 1000, outputTokens: 700 });
  });

  it('counts a call the agent hung up on at its worst case', async () => {
    const { token } = open({ api: 'anthropic', provider: 'anthropic', model: 'claude-sonnet-5-5' });
    upstream.answer((_call, res) => {
      sse(res, [['message_start', { type: 'message_start', message: { usage: { input_tokens: 300, output_tokens: 1 } } }]]);
    });
    const controller = new AbortController();
    const response = await fetch(`${proxy.localUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': token },
      body: JSON.stringify({ max_tokens: 900, stream: true, messages: [] }),
      signal: controller.signal,
    });
    await response.body!.getReader().read();
    controller.abort();
    await until(() => usages.length === 1);
    expect(usages[0]).toMatchObject({ inputTokens: 300, outputTokens: 900 });
  });

  it('never follows a redirect, and never counts a stored response it reads back', async () => {
    const { token } = open({ api: 'openai' });
    upstream.answer((_call, res) => res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end());
    const redirected = await fetch(`${proxy.localUrl}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}', redirect: 'manual' });
    expect(redirected.status).toBe(302);
    expect(upstream.seen).toHaveLength(1);

    upstream.answer((_call, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'resp_1', usage: { input_tokens: 50, output_tokens: 5 } })));
    expect((await fetch(`${proxy.localUrl}/v1/responses/resp_1`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect(usages).toEqual([]);
  });
});

describe('usage in responses', () => {
  it('reads plain JSON bodies and ignores bodies without usage', () => {
    const json = new UsageReader('application/json');
    json.push(Buffer.from('{"usage":{"input_tokens":5,'));
    json.push(Buffer.from('"output_tokens":6}}'));
    expect(json.end()).toEqual({ usage: { inputTokens: 5, outputTokens: 6, cachedInputTokens: 0 }, complete: true });
    const none = new UsageReader('application/json');
    none.push(Buffer.from('{"id":"x"}'));
    expect(none.end()).toEqual({ complete: false });
    const broken = new UsageReader('text/event-stream');
    broken.push(Buffer.from('data: {not json}\n\ndata: [DONE]\n\n'));
    expect(broken.end()).toEqual({ complete: false });
  });

  it('reads events split across chunks', () => {
    const reader = new UsageReader('text/event-stream; charset=utf-8');
    const event = `data: ${JSON.stringify({ usage: { prompt_tokens: 9, completion_tokens: 4 } })}\n\n`;
    for (let i = 0; i < event.length; i += 7) reader.push(Buffer.from(event.slice(i, i + 7)));
    expect(reader.end()).toEqual({ usage: { inputTokens: 9, outputTokens: 4, cachedInputTokens: 0 }, complete: true });
  });

  it('finds the usage in a JSON answer of any size, and only the top-level one', () => {
    const reader = new UsageReader('application/json');
    // A usage key inside the content, and in a string, must not count.
    const body = JSON.stringify({
      id: 'msg_1',
      content: [{ type: 'text', text: `"usage": {"input_tokens": 1} ${'x'.repeat(10 * 1024 * 1024)}`, usage: { input_tokens: 999_999 } }],
      usage: { input_tokens: 5, output_tokens: 7, server_tool_use: { web_search_requests: 3 }, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    });
    const bytes = Buffer.from(body);
    for (let i = 0; i < bytes.length; i += 64 * 1024) reader.push(bytes.subarray(i, i + 64 * 1024));
    expect(reader.end()).toEqual({ usage: { inputTokens: 5, outputTokens: 7, cachedInputTokens: 0, webSearches: 3 }, complete: true });
    // A Responses answer keeps it under `response` when it is an event's payload.
    const nested = new UsageReader('application/json');
    nested.push(Buffer.from(JSON.stringify({ type: 'response.completed', response: { id: 'r', usage: { input_tokens: 11, output_tokens: 2, input_tokens_details: { cached_tokens: 4 } } } })));
    expect(nested.end()).toEqual({ usage: { inputTokens: 11, outputTokens: 2, cachedInputTokens: 4 }, complete: true });
  });

  it('keeps the id and the output items of a streamed response, which later calls may continue', () => {
    const reader = new UsageReader('text/event-stream');
    const response = { id: 'resp_1', output: [{ id: 'rs_1', type: 'reasoning' }, { id: 'msg_1', type: 'message' }, { type: 'other' }], usage: { input_tokens: 7, output_tokens: 3 } };
    reader.push(Buffer.from(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`));
    expect(reader.end()).toEqual({ usage: { inputTokens: 7, outputTokens: 3, cachedInputTokens: 0 }, complete: true, stored: { id: 'resp_1', items: ['rs_1', 'msg_1'] } });
  });

  it('says a stream without its final counts is not complete, and splits cache writes', () => {
    const reader = new UsageReader('text/event-stream');
    reader.push(
      Buffer.from(
        `data: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 40, cache_creation: { ephemeral_5m_input_tokens: 30, ephemeral_1h_input_tokens: 10 }, output_tokens: 1 } } })}\n\n`,
      ),
    );
    expect(reader.end()).toEqual({ usage: { inputTokens: 140, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 40, cacheWrite1hTokens: 10 }, complete: false });
  });
});
