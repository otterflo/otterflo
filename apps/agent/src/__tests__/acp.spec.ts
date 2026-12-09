import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AcpClient } from '../../test/fixtures/acp-client.js';
import { type FakeMcp, MCP_TOKEN, startFakeMcp } from '../../test/fixtures/fake-mcp.js';
import { PROXY_TOKEN, type ScriptedModel, startScriptedModel } from '../../test/fixtures/scripted-model.js';
import { serveAcp } from '../acp.js';

let mcp: FakeMcp;
let model: ScriptedModel;
const dir = mkdtempSync(join(tmpdir(), 'otterflo-agent-'));
const running: Array<{ input: PassThrough; done: Promise<void> }> = [];
const logs: string[] = [];

beforeAll(async () => {
  mcp = await startFakeMcp();
  model = await startScriptedModel();
});
afterEach(async () => {
  for (const agent of running.splice(0)) {
    agent.input.end();
    await agent.done;
  }
  mcp.calls.length = 0;
  mcp.autoAnswer = null;
  mcp.posting = false;
  model.calls.length = 0;
  model.clear();
});
afterAll(async () => {
  await mcp.close();
  await model.close();
});

function runFile(overrides: Record<string, unknown> = {}, modelOverrides: Record<string, unknown> = {}): string {
  const path = join(dir, `run-${Math.random().toString(36).slice(2)}.json`);
  const file = {
    version: 1,
    run: { id: 'run-1', kind: 'chat', chatId: 'chat-1', taskId: null, agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' } },
    instruction: 'Tidy the launch notes.',
    history: [
      { role: 'user', content: 'Can you look at the launch notes?', name: 'Alex Morgan' },
      { role: 'assistant', content: 'Sure.', name: 'Otterflo' },
      { role: 'user', content: 'And keep them short.', name: 'Sam Taylor' },
    ],
    person: { userId: 'u1', name: 'Alex Morgan' },
    workspace: { id: 'w1', name: 'Acme' },
    folder: null,
    rules: { '*': 'ask' },
    approvalTimeoutSeconds: 300,
    model: { provider: 'openai-compatible', id: 'test-model', api: 'openai', baseUrl: model.baseUrl, apiKey: PROXY_TOKEN, fastId: null, ...modelOverrides },
    mcpToolTimeoutMs: 360_000,
    ...overrides,
  };
  writeFileSync(path, JSON.stringify(file));
  return path;
}

function start(path = runFile()): AcpClient {
  const input = new PassThrough();
  const output = new PassThrough();
  const done = serveAcp({ input, output, runFilePath: path, version: '0.1.0-test', log: (line) => logs.push(line) });
  running.push({ input, done });
  return new AcpClient(input, output);
}

const servers = () => [{ type: 'http', name: 'otterflo', url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${MCP_TOKEN}` }] }];

async function session(client: AcpClient): Promise<string> {
  await client.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'test' } });
  const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/home/agent', mcpServers: servers() });
  return sessionId;
}

const prompt = (client: AcpClient, sessionId: string, text = 'Tidy the launch notes.') =>
  client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });

describe('the built-in agent over ACP', () => {
  it('answers initialize with ACP 1, MCP over HTTP, and nothing to sign in with', async () => {
    const client = start();
    expect(await client.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'test' } })).toEqual({
      protocolVersion: 1,
      agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: false }, mcpCapabilities: { http: true, sse: false } },
      authMethods: [],
      agentInfo: { name: 'otterflo-agent', title: 'Otterflo', version: '0.1.0-test' },
    });
  });

  it('takes image blocks only when its run file says the model sees images', async () => {
    const capability = async (path: string) =>
      (await start(path).request<{ agentCapabilities: { promptCapabilities: { image: boolean } } }>('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'test' } }))
        .agentCapabilities.promptCapabilities.image;
    expect(await capability(runFile({}, { images: true }))).toBe(true);
    expect(await capability(runFile())).toBe(false);
    expect(await capability(join(dir, 'missing.json'))).toBe(false);
  });

  // A 1 × 1 PNG, as an ACP image block carries it.
  const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const withImage = (client: AcpClient, sessionId: string, mimeType = 'image/png') =>
    client.request<{ stopReason: string }>('session/prompt', {
      sessionId,
      prompt: [
        { type: 'text', text: 'What does this screenshot show?' },
        { type: 'image', data: PIXEL, mimeType },
      ],
    });

  it('sends an attached image to a Chat Completions model as an image_url with a data: URL', async () => {
    const client = start(runFile({}, { images: true }));
    const sessionId = await session(client);
    model.queue({ text: 'A single gray pixel.' });
    expect(await withImage(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const last = (model.calls[0]!.body.messages as Array<{ role: string; content: unknown }>).at(-1)!;
    expect(last.role).toBe('user');
    expect(last.content).toEqual([
      { type: 'text', text: 'What does this screenshot show?' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PIXEL}` } },
    ]);
  });

  it('sends an attached image to an Anthropic model as a base64 image block', async () => {
    const client = start(runFile({}, { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', images: true }));
    const sessionId = await session(client);
    model.queue({ text: 'A single gray pixel.' });
    expect(await withImage(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    // Anthropic joins the history's last user message and this one: the image comes right after this one's text.
    const content = model.calls[0]!.body.messages.at(-1).content as Array<Record<string, unknown>>;
    expect(content.at(-2)).toMatchObject({ type: 'text', text: 'What does this screenshot show?' });
    expect(content.at(-1)).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PIXEL } });
  });

  it('says so in the message, never silently, when an image block reaches a model that can\'t see images', async () => {
    const client = start(runFile());
    const sessionId = await session(client);
    model.queue({ text: "I can't see it." });
    expect(await withImage(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const last = (model.calls[0]!.body.messages as Array<{ content: unknown }>).at(-1)!;
    expect(last.content).toBe("What does this screenshot show?\n\nAn attached image isn't shown to you: this model can't see images.");
    expect(JSON.stringify(model.calls[0]!.body)).not.toContain(PIXEL);
  });

  it('answers in text: one message per model call, the system prompt and history from the run file', async () => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ text: 'The notes look fine.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    expect(client.messages()).toEqual(['The notes look fine.']);
    expect(client.updates.every((update) => update.sessionUpdate === 'agent_message_chunk' && update.messageId === 'msg_1')).toBe(true);

    const call = model.calls[0]!;
    expect(call.path).toBe('/v1/chat/completions');
    expect(call.headers.authorization).toBe(`Bearer ${PROXY_TOKEN}`);
    const messages = call.body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]!.role).toBe('system');
    expect(messages[0]!.content).toContain('You are Otterflo, the built-in agent of the Otterflo workspace "Acme". You work for Alex Morgan.');
    expect(messages.slice(1)).toEqual([
      { role: 'user', content: 'Can you look at the launch notes?' },
      { role: 'assistant', content: 'Sure.' },
      // Another person's message carries their name.
      { role: 'user', content: 'Sam Taylor: And keep them short.' },
      { role: 'user', content: 'Tidy the launch notes.' },
    ]);
    // The workspace's tools, from the MCP server, with the run token.
    expect((call.body.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name).sort()).toEqual(['list_files', 'read_file', 'write_file']);
    expect(new Set(mcp.authorizations)).toEqual(new Set([`Bearer ${MCP_TOKEN}`]));
    // Chat Completions providers cache on their own: the call carries no cache breakpoints.
    expect(JSON.stringify(call.body)).not.toContain('cache_control');
  });

  it('goes on from the earlier prompts of its session: a later prompt keeps their turns', async () => {
    // contracts/builtin-agent.md, "session/prompt": a lead prompted again in the same session (a
    // helper's news, a message from its lead) remembers what it said and did.
    const client = start();
    const sessionId = await session(client);
    model.queue({ text: 'Reading first.', tools: [{ name: 'read_file', args: { path: '/Marketing/plan.md' } }] }, { text: 'Started 2 helpers.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    model.queue({ text: 'Combined their work.' });
    expect(await prompt(client, sessionId, 'Your helpers have news.')).toEqual({ stopReason: 'end_turn' });
    const messages = model.calls.at(-1)!.body.messages as Array<{ role: string; content: string }>;
    expect(messages.slice(1)).toEqual([
      { role: 'user', content: 'Can you look at the launch notes?' },
      { role: 'assistant', content: 'Sure.' },
      { role: 'user', content: 'Sam Taylor: And keep them short.' },
      // The session's first prompt, and what it said and did.
      { role: 'user', content: 'Tidy the launch notes.' },
      { role: 'assistant', content: 'Reading first.\n\nStarted 2 helpers.\n\nSteps: Read plan.md' },
      { role: 'user', content: 'Your helpers have news.' },
    ]);
  });

  it("follows the workspace's guide from its run file in a chat run and a task run: the workspace's, the team's and the person's own, before the map", async () => {
    // contracts/builtin-agent.md, "Run file": `guide` is the instruction sections of the run's AGENTS.md.
    const guide = (team: string, rule: string, personal: string) =>
      `## Instructions for every agent\n\nWrite in American English.\n\n## Your teams' instructions\n\n### ${team}\n\n${rule}\n\n## Your own instructions\n\n${personal}\n`;
    const map = '# Workspace map\n\n- /Marketing/ · team Marketing (MKT)\n';
    const runs = [
      { run: { id: 'run-chat', kind: 'chat', chatId: 'chat-1', taskId: null, agent: { name: 'Otterflo' } }, guide: guide('General', 'Be kind.', 'Call me Alex.') },
      { run: { id: 'run-task', kind: 'task', chatId: null, taskId: 'MKT-12', agent: { name: 'Otterflo' } }, guide: guide('Marketing', 'Write for people, not search engines.', 'Call me Alex.') },
    ];
    for (const { run, guide: text } of runs) {
      model.calls.length = 0;
      const client = start(runFile({ run, guide: text, workspaceMap: map }));
      const sessionId = await session(client);
      model.queue({ text: 'Done.' });
      expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
      const system = (model.calls[0]!.body.messages as Array<{ role: string; content: string }>)[0]!.content;
      expect(system).toContain(`Follow it.`);
      expect(system).toContain('# Guide to Acme\n\n## Instructions for every agent\n\nWrite in American English.');
      expect(system).toContain(text.split('### ')[1]!.trim());
      expect(system).toContain('## Your own instructions\n\nCall me Alex.');
      expect(system.indexOf('# Guide to Acme')).toBeLessThan(system.indexOf('# Workspace map'));
      // Nothing of the guide in the messages: it is the system prompt's.
      expect(JSON.stringify((model.calls[0]!.body.messages as unknown[]).slice(1))).not.toContain('Call me Alex.');
    }
    // A run file without a guide (a runner from before it): none, and the map is still there.
    model.calls.length = 0;
    const client = start(runFile({ workspaceMap: map }));
    const sessionId = await session(client);
    model.queue({ text: 'Done.' });
    await prompt(client, sessionId);
    const system = (model.calls[0]!.body.messages as Array<{ role: string; content: string }>)[0]!.content;
    expect(system).not.toContain('Guide to');
    expect(system).toContain('# Workspace map');
  });

  it("tells a lead in its prompt how to start helpers, from its run file's swarm", async () => {
    const client = start(runFile({ swarm: { role: 'lead', depth: 0, canStartHelpers: true } }));
    const sessionId = await session(client);
    model.queue({ text: 'Done.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const system = (model.calls[0]!.body.messages as Array<{ role: string; content: string }>)[0]!.content;
    expect(system).toContain('You can split work into helpers with start_helpers');
  });

  it("streams what the model sends as its reasoning as the agent's thinking, apart from its answer", async () => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ reasoning: 'The notes repeat the launch date twice.', text: 'The notes look fine.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const thoughts = client.updates.filter((update) => update.sessionUpdate === 'agent_thought_chunk');
    expect(thoughts.map((update) => (update.content as { text: string }).text).join('')).toBe('The notes repeat the launch date twice.');
    expect(thoughts.every((update) => update.messageId === 'msg_1')).toBe(true);
    expect(client.messages()).toEqual(['The notes look fine.']);
    // The call itself asks for nothing more: no reasoning settings.
    expect(JSON.stringify(model.calls[0]!.body)).not.toMatch(/reasoning|thinking/);
  });

  it('streams an Anthropic model\'s thinking block as the agent\'s thinking', async () => {
    const client = start(runFile({}, { provider: 'anthropic', id: 'claude-test', api: 'anthropic' }));
    const sessionId = await session(client);
    model.queue({ reasoning: 'Short notes are best.', text: 'Done.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const thoughts = client.updates.filter((update) => update.sessionUpdate === 'agent_thought_chunk');
    expect(thoughts.map((update) => (update.content as { text: string }).text).join('')).toBe('Short notes are best.');
    expect(client.messages()).toEqual(['Done.']);
  });

  it('in a run with posts, tells the model people see only its posts, and posts through the MCP server', async () => {
    mcp.posting = true;
    const client = start(runFile({ run: { id: 'run-2', kind: 'chat', chatId: 'chat-1', taskId: null, posts: true, agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' } } }));
    const sessionId = await session(client);
    model.queue(
      { text: 'Working notes: the plan looks long.', tools: [{ name: 'post_message', args: { text: 'I tidied the launch notes.', attachments: ['/Marketing/launch-notes.md'] } }] },
      { text: 'Posted.' },
    );
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const system = (model.calls[0]!.body.messages as Array<{ role: string; content: string }>)[0]!.content;
    expect(system).toContain('People see only what you post with post_message in the chat.');
    expect(system).not.toContain('Answer in the chat.');
    expect((model.calls[0]!.body.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name)).toContain('post_message');
    // The post went to the MCP server; it is a step like any other, with its own title.
    expect(mcp.calls).toEqual([{ tool: 'post_message', args: { text: 'I tidied the launch notes.', attachments: ['/Marketing/launch-notes.md'] } }]);
    expect(client.toolUpdates()[0]).toMatchObject({ sessionUpdate: 'tool_call', title: 'Post a message', _meta: { otterflo: { tool: 'post_message', server: 'otterflo' } } });
    // Its own text still streams as ACP text: the API keeps it in the session.
    expect(client.messages()).toEqual(['Working notes: the plan looks long.', 'Posted.']);
  });

  it('without posts, says nothing of posting', async () => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ text: 'Done.' });
    await prompt(client, sessionId);
    const system = (model.calls[0]!.body.messages as Array<{ role: string; content: string }>)[0]!.content;
    expect(system).toContain('Answer in the chat.');
    expect(system).not.toContain('post_message');
  });

  it('reports each tool call with its kind, title, redacted input and MCP name, then its result and the paths it changed', async () => {
    const client = start();
    const sessionId = await session(client);
    mcp.autoAnswer = 'allow';
    model.queue(
      { text: 'Reading first.', tools: [{ name: 'read_file', args: { path: '/Marketing/launch-notes.md' } }] },
      { tools: [{ name: 'write_file', args: { path: '/Marketing/launch-notes.md', content: 'Short notes.', baseVersion: 3, apiToken: 'sk-secret' } }] },
      { text: 'I saved the notes.' },
    );
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    expect(client.toolUpdates()).toEqual([
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1_read_file',
        title: 'Read launch-notes.md',
        kind: 'read',
        status: 'in_progress',
        rawInput: { path: '/Marketing/launch-notes.md' },
        _meta: { otterflo: { tool: 'read_file', server: 'otterflo' } },
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1_read_file',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'Version 3' } }],
        // A read-only tool changes nothing.
        _meta: { otterflo: { tool: 'read_file', server: 'otterflo' } },
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1_write_file',
        title: 'Save launch-notes.md',
        kind: 'edit',
        status: 'in_progress',
        // Redacted as approval cards are: a secret never reaches the runner.
        rawInput: { path: '/Marketing/launch-notes.md', content: 'Short notes.', baseVersion: 3, apiToken: '[removed]' },
        _meta: { otterflo: { tool: 'write_file', server: 'otterflo' } },
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1_write_file',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'Saved version 4' } }],
        _meta: { otterflo: { tool: 'write_file', server: 'otterflo', changedPaths: ['/Marketing/launch-notes.md'] } },
      },
    ]);
    // The MCP server got the real arguments; only the update is redacted.
    expect(mcp.calls.at(-1)!.args.apiToken).toBe('sk-secret');
    // Each model call's text is a message of its own; the last is the run's summary.
    expect(client.messages()).toEqual(['Reading first.', 'I saved the notes.']);
    const ids = client.updates.filter((update) => update.sessionUpdate === 'agent_message_chunk').map((update) => update.messageId);
    expect([...new Set(ids)]).toEqual(['msg_1', 'msg_2']);
  });

  it.each([
    ['allow', 'completed', 'Saved version 4', undefined],
    ['deny', 'failed', "The person you work for said no to write_file. Don't try it again; carry on without it, or say what you need in your last message.", 'denied'],
    ['expire', 'failed', 'Nobody answered the approval for write_file within 5 minutes, so it did not run.', 'expired'],
  ] as const)('waits while the MCP server holds a call for an approval, and carries on when it is answered: %s', async (answer, status, text, approval) => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ tools: [{ name: 'write_file', args: { path: '/Marketing/plan.md', content: 'Plan.' } }] }, { text: 'Carried on.' });
    const answered = prompt(client, sessionId);
    const held = await mcp.nextHeld();
    // Nothing more happens while the person decides.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.toolUpdates().map((update) => update.sessionUpdate)).toEqual(['tool_call']);
    expect(model.calls).toHaveLength(1);
    held.answer(answer);
    expect(await answered).toEqual({ stopReason: 'end_turn' });
    const result = client.toolUpdates()[1]!;
    expect(result).toMatchObject({ sessionUpdate: 'tool_call_update', status });
    expect(result.content[0].content.text.startsWith(text.slice(0, 60))).toBe(true);
    expect(result._meta.otterflo.approval).toBe(approval);
    if (status === 'failed') expect(result._meta.otterflo.changedPaths).toBeUndefined();
    // The model heard the answer, and went on.
    const toolMessage = (model.calls[1]!.body.messages as Array<{ role: string; content: string }>).find((message) => message.role === 'tool')!;
    expect(String(toolMessage.content)).toContain(answer === 'allow' ? 'version\\":4' : text.slice(0, 40));
    expect(client.messages()).toEqual(['Carried on.']);
  });

  it('stops at its step limit with max_turn_requests, and at a cut answer with max_tokens', async () => {
    const limited = start(runFile({ maxSteps: 2 }));
    const first = await session(limited);
    model.queue(
      { tools: [{ name: 'list_files', args: { path: '/Marketing' } }] },
      { tools: [{ name: 'list_files', args: { path: '/Sales' } }] },
      { text: 'never asked for' },
    );
    expect(await prompt(limited, first)).toEqual({ stopReason: 'max_turn_requests' });
    expect(model.calls).toHaveLength(2);
    model.clear();
    expect(client(limited).every((update) => update.sessionUpdate !== 'tool_call' || update.status === 'in_progress')).toBe(true);
    model.calls.length = 0;
    model.queue({ text: 'Not enough room to fin', finish: 'length' });
    const cut = start();
    expect(await prompt(cut, await session(cut))).toEqual({ stopReason: 'max_tokens' });
    model.queue({ text: '', finish: 'content_filter' });
    const filtered = start();
    expect(await prompt(filtered, await session(filtered))).toEqual({ stopReason: 'refusal' });
  });

  it('speaks Anthropic Messages to the proxy for an Anthropic model, with the token as x-api-key', async () => {
    const client = start(runFile({}, { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic' }));
    const sessionId = await session(client);
    mcp.autoAnswer = 'allow';
    model.queue({ text: 'Saving.', tools: [{ name: 'write_file', args: { path: '/Marketing/plan.md', content: 'Plan.' } }] }, { text: 'Saved the plan.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    expect(model.calls.map((call) => call.path)).toEqual(['/v1/messages', '/v1/messages']);
    expect(model.calls[0]!.headers['x-api-key']).toBe(PROXY_TOKEN);
    expect(model.calls[0]!.body.model).toBe('claude-sonnet-5-5');
    expect(client.messages()).toEqual(['Saving.', 'Saved the plan.']);
    expect(client.toolUpdates().map((update) => [update.sessionUpdate, update.status, update._meta.otterflo.tool])).toEqual([
      ['tool_call', 'in_progress', 'write_file'],
      ['tool_call_update', 'completed', 'write_file'],
    ]);
    // Every step marks the system prompt, the last tool and the newest message for the cache.
    for (const { body } of model.calls) {
      expect(body.system.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      expect(body.tools.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      expect(body.messages.at(-1).content.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      expect(JSON.stringify(body).match(/"cache_control"/g)).toHaveLength(3);
    }
    expect(model.calls[1]!.body.messages.at(-1).content.at(-1).type).toBe('tool_result');
  });

  it("fails the prompt with the proxy's own words when a model call is refused", async () => {
    const client = start(runFile({}, { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic' }));
    const sessionId = await session(client);
    const message = "This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run.";
    model.queue({ status: 403, message });
    await expect(prompt(client, sessionId)).rejects.toEqual({ code: -32603, message: `The call to Anthropic failed: ${message}` });
    // The session stays: the runner decides what happens to the run.
    model.queue({ text: 'Back.' });
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
  });

  it('cancels a call the MCP server holds: the call hangs up, the step fails as stopped, and the prompt answers canceled', async () => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ tools: [{ name: 'write_file', args: { path: '/Marketing/plan.md', content: 'Plan.' } }] });
    const answered = prompt(client, sessionId);
    const held = await mcp.nextHeld();
    const started = Date.now();
    client.notify('session/cancel', { sessionId });
    expect(await answered).toEqual({ stopReason: 'cancelled' });
    expect(Date.now() - started).toBeLessThan(5_000);
    await held.hungUp;
    expect(client.toolUpdates().at(-1)).toMatchObject({ sessionUpdate: 'tool_call_update', status: 'failed', content: [{ content: { text: 'Stopped' } }] });
    expect(model.calls).toHaveLength(1);
  });

  it('cancels a model call that is still answering', async () => {
    const client = start();
    const sessionId = await session(client);
    model.queue({ hang: true });
    const answered = prompt(client, sessionId);
    await client.until(() => model.calls.length === 1, 'the model call');
    client.notify('session/cancel', { sessionId });
    expect(await answered).toEqual({ stopReason: 'cancelled' });
    // The request to the proxy ends too, so it stops counting.
    await model.hungUp;
  });

  it('says plainly what is wrong with a request', async () => {
    const missing = start(join(dir, 'no-such-run.json'));
    await missing.request('initialize', { protocolVersion: 1 });
    await expect(missing.request('session/new', { cwd: '/home/agent', mcpServers: servers() })).rejects.toEqual({
      code: -32603,
      message: `The agent could not read its run file: there is no ${join(dir, 'no-such-run.json')}.`,
    });
    const old = start(runFile({ version: 2 }));
    await expect(old.request('session/new', { mcpServers: servers() })).rejects.toEqual({ code: -32603, message: 'The agent could not read its run file: it has version 2; this agent reads version 1.' });

    const client = start();
    await expect(client.request('session/prompt', { sessionId: 'x', prompt: [{ type: 'text', text: 'hi' }] })).rejects.toEqual({ code: -32600, message: 'There is no session yet: send session/new first.' });
    await expect(client.request('session/new', { mcpServers: [{ name: 'local', command: 'node', args: [] }] })).rejects.toEqual({
      code: -32602,
      message: 'The MCP server local is not an HTTP server; this agent reaches MCP servers over HTTP only.',
    });
    await expect(client.request('session/new', { mcpServers: [{ type: 'http', name: 'otterflo', url: mcp.url, headers: [{ name: 'Authorization', value: 'Bearer wrong' }] }] })).rejects.toMatchObject({
      code: -32603,
      message: expect.stringMatching(/^The agent could not reach the workspace's tools: /),
    });
    const sessionId = await session(client);
    await expect(client.request('session/new', { mcpServers: servers() })).rejects.toEqual({ code: -32600, message: 'This agent runs one session, and it has one already.' });
    await expect(client.request('session/prompt', { sessionId: 'other', prompt: [{ type: 'text', text: 'hi' }] })).rejects.toEqual({ code: -32602, message: 'There is no session other.' });
    await expect(client.request('session/prompt', { sessionId, prompt: [{ type: 'image', data: 'AAAA' }] })).rejects.toEqual({ code: -32602, message: 'The prompt has no text.' });
    await expect(client.request('session/set_mode', { sessionId, modeId: 'x' })).rejects.toEqual({ code: -32601, message: "Otterflo's agent does not offer session/set_mode." });
  });

  it('writes only protocol messages to its output, and stops when its input closes', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const lines: string[] = [];
    output.on('data', (chunk: Buffer) => lines.push(...chunk.toString('utf8').split('\n').filter(Boolean)));
    const done = serveAcp({ input, output, runFilePath: runFile(), version: 'test', log: () => {} });
    const client = new AcpClient(input, output);
    const sessionId = await session(client);
    model.queue({ text: 'Hello.' });
    await prompt(client, sessionId);
    input.end();
    await done;
    for (const line of lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
  });
});

const client = (agent: AcpClient) => agent.toolUpdates();
