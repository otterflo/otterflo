// Agent runs end to end, with the test playing the agent worker: it reads otterflo:runs, fetches
// the run's context, writes events to otterflo:run-events and reads otterflo:run-control.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Fields = Record<string, string>;
interface SseEvent {
  id: number;
  event: string;
  data: Record<string, unknown> & { seq: number };
}

const toFields = (flat: string[]): Fields => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

describe('agent runs (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<TestApp['signUp']>>;
  let member: Awaited<ReturnType<TestApp['signUp']>>;
  let workspaceId: string;
  let ownerKey: string;
  let ended: Array<Record<string, unknown>>;

  /** Server-sent events of a run, read with the owner's API key until the stream ends. */
  const readEvents = async (runId: string, since?: number) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events${since !== undefined ? `?since=${since}` : ''}`, {
      headers: { authorization: `Bearer ${ownerKey}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    return parseSse(await res.text());
  };

  const emit = (runId: string, type: string, data: Record<string, unknown> = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));

  const queuedRunIds = async () => (await t.redis.xrange('otterflo:runs', '-', '+')).map(([, fields]) => toFields(fields).runId);
  const controls = async (runId: string) =>
    (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, fields]) => toFields(fields)).filter((f) => f.runId === runId);

  const context = (runId: string, token = AGENTS_TOKEN) =>
    fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${token}` } });
    const contextJson = async (runId: string): Promise<any> => (await context(runId)).json();

  const run = async (runId: string) => (await owner.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const waitForStatus = (runId: string, status: string) =>
    eventually(async () => ((await run(runId)).status === status ? true : undefined));

  const newChat = async () => (await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;

  beforeAll(async () => {
    t = await startTestApp();
    owner = await t.signUp('Priya Shah');
    member = await t.signUp('Marcus Lee');
    workspaceId = (await t.createWorkspace(owner.agent, 'Northwind')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    ownerKey = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key;
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    ended = [];
    t.app.get(RunsService).onRunEnded((event) => {
      ended.push(event as unknown as Record<string, unknown>);
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('adds model providers with encrypted keys that are never returned', async () => {
    const path = `/v1/workspaces/${workspaceId}/model-providers`;
    expect((await owner.agent.get(path).expect(200)).body).toEqual([]);

    const created = await owner.agent.post(path).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      provider: 'anthropic',
      label: 'Anthropic',
      baseUrl: null,
      models: expect.arrayContaining(['claude-sonnet-5-5']),
      isDefault: true,
      hasKey: true,
      addedBy: { userId: owner.userId, name: 'Priya Shah' },
      createdAt: expect.any(String),
    });
    expect(JSON.stringify(created.body)).not.toContain('sk-ant-test');
    const { rows } = await t.db.query('SELECT api_key_sealed FROM model_providers WHERE id = $1', [created.body.id]);
    expect(rows[0].api_key_sealed).toMatch(/^v1\./);
    expect(rows[0].api_key_sealed).not.toContain('sk-ant-test');

    const local = await owner.agent
      .post(path)
      .send({ provider: 'openai-compatible', baseUrl: 'http://localhost:11434/v1/', models: ['llama3.3:70b'], label: 'Ollama' })
      .expect(201);
    expect(local.body).toMatchObject({ baseUrl: 'http://localhost:11434/v1', models: ['llama3.3:70b'], hasKey: false, isDefault: false });

    // Members can see providers, not change them.
    const list = await member.agent.get(path).expect(200);
    expect(list.body.map((p: { provider: string }) => p.provider)).toEqual(['anthropic', 'openai-compatible']);
    await member.agent.post(path).send({ provider: 'openai', apiKey: 'sk-x' }).expect(403);
    await member.agent.delete(`${path}/${local.body.id}`).expect(403);

    // Validation.
    await owner.agent.post(path).send({ provider: 'openai' }).expect(400);
    await owner.agent.post(path).send({ provider: 'anthropic', apiKey: 'k', baseUrl: 'https://proxy.example.com' }).expect(400);
    await owner.agent.post(path).send({ provider: 'openai-compatible' }).expect(400);
    await owner.agent.post(path).send({ provider: 'nope', apiKey: 'k' }).expect(400);

    await owner.agent.delete(`${path}/${local.body.id}`).expect(204);
    await owner.agent.delete(`${path}/${local.body.id}`).expect(404);
  });

  it('reads and changes agent settings (owners and admins)', async () => {
    const path = `/v1/workspaces/${workspaceId}/agent-settings`;
    const initial = await member.agent.get(path).expect(200);
    expect(initial.body).toEqual({
      defaultAgent: null,
      defaultModel: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
      maxRunMode: 'full_access',
      fastModel: null,
      agents: expect.arrayContaining([
        { id: 'otterflo', name: 'Otterflo', harness: 'otterflo', builtIn: true, enabled: true },
        { id: 'codex', name: 'Codex', harness: 'codex', builtIn: false, enabled: false },
      ]),
    });
    // The deprecated list keeps to the agents a run can use: no assistants over MCP.
    expect(initial.body.agents.some((agent: { id: string }) => agent.id === 'chatgpt')).toBe(false);
    await member.agent.patch(path).send({ defaultBudget: { maxCostCents: 100, maxMinutes: 5 } }).expect(403);
    const changed = await owner.agent
      .patch(path)
      .send({ defaultModel: { provider: 'anthropic', id: 'claude-opus-5-5' }, defaultBudget: { maxCostCents: 200, maxMinutes: 10 } })
      .expect(200);
    expect(changed.body).toMatchObject({ defaultAgent: null, defaultModel: { id: 'claude-opus-5-5' }, defaultBudget: { maxCostCents: 200, maxMinutes: 10 } });
    await owner.agent.patch(path).send({ defaultAgent: 'nobody' }).expect(400);
    // Agents are plain ids checked against the registry: a known coding agent without a harness yet is refused.
    const off = await owner.agent.patch(path).send({ defaultAgent: 'codex' }).expect(400);
    expect(off.body.error.message).toMatch(/Codex isn't available/);
    await owner.agent.patch(path).send({ defaultBudget: { maxCostCents: 0, maxMinutes: 10 } }).expect(400);
    // Back to the built-in model, for the runs below.
    await owner.agent.patch(path).send({ defaultModel: null }).expect(200);
  });

  it('saves a message without starting a run when no agent answers in the chat', async () => {
    const before = await queuedRunIds();
    const chatId = await newChat();
    const message = await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Just a note to self.' }).expect(201);
    expect(message.body.runId).toBeNull();
    expect(await queuedRunIds()).toEqual(before);
    // Unknown and not-yet-available agents are refused, and nothing is saved.
    await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'nobody' } }).expect(400);
    await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'claude-code' } }).expect(400);
    await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'Bad Id!' } }).expect(400);
    expect((await owner.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body).toHaveLength(1);
    expect(await queuedRunIds()).toEqual(before);
  });

  it('runs an agent on a chat message: context, events, approval, reply and end', async () => {
    const chatId = await newChat();
    await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is in General?' }).expect(201);
    const posted = await owner.agent
      .post(`/v1/chats/${chatId}/messages`)
      .send({ content: 'Update the launch plan', agent: { id: 'otterflo' } })
      .expect(201);
    const runId = posted.body.runId as string;
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await queuedRunIds()).toContain(runId);

    const queued = await run(runId);
    expect(queued).toMatchObject({
      id: runId,
      workspaceId,
      kind: 'chat',
      chatId,
      taskId: null,
      agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      startedBy: { userId: owner.userId, name: 'Priya Shah' },
      status: 'queued',
      budget: { maxCostCents: 200, maxMinutes: 10 },
      usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
      sandbox: null,
      summary: null,
    });
    expect((await owner.agent.get(`/v1/chats/${chatId}`).expect(200)).body.agentId).toBe('otterflo');
    // Other people can't see the run.
    await member.agent.get(`/v1/runs/${runId}`).expect(404);

    // One run at a time in a chat; the chat keeps its agent for the next message.
    await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'And the budget?' }).expect(409);

    // The worker's context.
    expect((await context(runId, 'wrong-token')).status).toBe(401);
    const ctxRes = await context(runId);
    expect(ctxRes.status).toBe(200);
    const ctx = (await ctxRes.json()) as Record<string, unknown>;
    expect(ctx).toMatchObject({
      run: { id: runId, status: 'queued' },
      instruction: 'Update the launch plan',
      history: [{ role: 'user', content: 'What is in General?', name: 'Priya Shah' }],
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-ant-test-0123456789', baseUrl: null },
      mcp: { url: 'http://api.otterflo.test/mcp', token: expect.stringMatching(/^ofr_/) },
      rules: {},
      budget: { maxCostCents: 200, maxMinutes: 10 },
      person: { userId: owner.userId, name: 'Priya Shah' },
      workspace: { id: workspaceId, name: 'Northwind' },
    });

    // The worker reports progress.
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.delta', { text: 'Reading ' });
    await emit(runId, 'message.delta', { text: 'the plan.' });
    await emit(runId, 'step.started', { stepId: 'call-1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md' });
    await emit(runId, 'step.finished', { stepId: 'call-1', status: 'ok', summary: 'Version 3' });
    await emit(runId, 'message.completed', { text: 'Reading the plan.' });
    await emit(runId, 'step.started', { stepId: 'call-2', tool: { name: 'write_file', server: 'otterflo' }, title: 'Save plan.md' });
    const approvalId = randomUUID();
    await emit(runId, 'approval.requested', {
      approval: {
        id: approvalId,
        tool: 'write_file',
        title: 'Save plan.md',
        details: 'Otterflo wants to save /General/plan.md.',
        input: { path: '/General/plan.md', content: '# Plan' },
      },
    });
    await waitForStatus(runId, 'waiting_approval');

    // The approval card, for the Inbox: only the person the run acts for sees and answers it.
    const inbox = await owner.agent.get(`/v1/workspaces/${workspaceId}/approvals?status=pending`).expect(200);
    expect(inbox.body).toEqual([
      {
        id: approvalId,
        runId,
        tool: 'write_file',
        title: 'Save plan.md',
        details: 'Otterflo wants to save /General/plan.md.',
        input: { path: '/General/plan.md', content: '# Plan' },
        requestedFor: { userId: owner.userId, name: 'Priya Shah' },
        createdAt: expect.any(String),
        status: 'pending',
        decision: null,
        message: null,
        decidedAt: null,
        // The worker waits for this one as long as it takes: no expiry.
        expiresAt: null,
        run: { kind: 'chat', chatId, taskId: null, agent: { id: 'otterflo', name: 'Otterflo' } },
      },
    ]);
    expect((await member.agent.get(`/v1/workspaces/${workspaceId}/approvals`).expect(200)).body).toEqual([]);
    await member.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    await owner.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'maybe' }).expect(400);

    const allowed = await owner.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'always_allow' }).expect(200);
    expect(allowed.body).toMatchObject({ id: approvalId, status: 'allowed', decision: 'always_allow' });
    await owner.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'deny' }).expect(409);
    expect(await controls(runId)).toEqual([
      {
        runId,
        type: 'resume',
        approvalId,
        decision: 'always_allow',
        message: '',
        by: JSON.stringify({ userId: owner.userId, name: 'Priya Shah' }),
      },
    ]);
    await waitForStatus(runId, 'running');

    // Always allow saved a personal rule, which the next context carries.
    const rules = await owner.agent.get(`/v1/workspaces/${workspaceId}/tool-rules`).expect(200);
    expect(rules.body.personal).toEqual([{ tool: 'write_file', rule: 'allowed', personal: true, updatedAt: expect.any(String) }]);
    expect((await contextJson(runId)).rules).toEqual({ write_file: 'allowed' });

    await emit(runId, 'step.finished', { stepId: 'call-2', status: 'ok', summary: 'Saved version 4' });
    await emit(runId, 'message.completed', { text: 'Updated the launch plan.' });
    await emit(runId, 'run.finished', {
      status: 'finished',
      summary: 'Updated the launch plan.',
      usage: { inputTokens: 1200, outputTokens: 340, costCents: 1.47 },
      changedFiles: ['/General/plan.md'],
    });
    await waitForStatus(runId, 'finished');

    const finished = await run(runId);
    expect(finished).toMatchObject({
      status: 'finished',
      summary: 'Updated the launch plan.',
      usage: { inputTokens: 1200, outputTokens: 340, costCents: 1.47 },
      changedFiles: ['/General/plan.md'],
      startedAt: expect.any(String),
      finishedAt: expect.any(String),
    });

    // The whole story, numbered, from the start; the stream ends after run.finished.
    const events = await readEvents(runId);
    expect(events.map((e) => e.event)).toEqual([
      'run.started',
      'message.delta',
      'message.delta',
      'step.started',
      'step.finished',
      'message.completed',
      'step.started',
      'approval.requested',
      'approval.resolved',
      'step.finished',
      'message.completed',
      'run.finished',
    ]);
    expect(events.map((e) => e.data.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.map((e) => e.id)).toEqual(events.map((_, i) => i + 1));
    expect(events[0]!.data).toMatchObject({ run: { id: runId, status: 'running' } });
    expect(events[7]!.data).toMatchObject({ approval: { id: approvalId, status: 'pending' } });
    expect(events[8]!.data).toEqual({ seq: 9, approvalId, status: 'allowed', decision: 'always_allow', by: { userId: owner.userId, name: 'Priya Shah' } });
    expect(events[11]!.data).toMatchObject({ status: 'finished', changedFiles: ['/General/plan.md'] });

    // Replay from a sequence number.
    expect((await readEvents(runId, 9)).map((e) => e.data.seq)).toEqual([10, 11, 12]);
    expect(await readEvents(runId, 12)).toEqual([]);

    // The agent's replies are in the chat, written by the agent for the person.
    const messages = (await owner.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body;
    expect(messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
      ['user', 'What is in General?'],
      ['user', 'Update the launch plan'],
      ['assistant', 'Reading the plan.'],
      ['assistant', 'Updated the launch plan.'],
    ]);
    expect(messages[2]).toMatchObject({ author: { userId: owner.userId, agent: { id: 'otterflo', name: 'Otterflo' }, name: 'Priya Shah' }, runId });
    expect(events[5]!.data).toEqual({ seq: 6, messageId: messages[2].id, text: 'Reading the plan.' });

    // The run-ended hook.
    await eventually(async () => (ended.some((e) => e.runId === runId) ? true : undefined));
    expect(ended.find((e) => e.runId === runId)).toEqual({
      runId,
      workspaceId,
      kind: 'chat',
      chatId,
      status: 'finished',
      summary: 'Updated the launch plan.',
      changedFiles: ['/General/plan.md'],
      startedBy: { userId: owner.userId, name: 'Priya Shah' },
    });

    // Events after the end are ignored, and the chat is free for the next message.
    await emit(runId, 'message.delta', { text: 'late' });
    const next = await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Thanks' }).expect(201);
    expect(next.body.runId).toMatch(/^[0-9a-f-]{36}$/);
    await owner.agent.post(`/v1/runs/${next.body.runId}/stop`).expect(202);
    await waitForStatus(next.body.runId, 'stopped');
    expect((await readEvents(runId)).length).toBe(12);
  });

  it('streams live events to a client that is already listening', async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    const listening = readEvents(runId);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.delta', { text: 'Hi' });
    await emit(runId, 'message.completed', { text: 'Hi Priya.' });
    await emit(runId, 'run.failed', { error: 'The model provider refused the key.' });
    const events = await listening;
    expect(events.map((e) => e.event)).toEqual(['run.started', 'message.delta', 'message.completed', 'run.failed']);
    expect(events[3]!.data).toEqual({ seq: 4, error: 'The model provider refused the key.' });
    expect(await run(runId)).toMatchObject({ status: 'failed', error: 'The model provider refused the key.' });
  });

  it('denies with a reason, and stops runs at any point', async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Tidy the notes', agent: { id: 'otterflo' } }).expect(201))
      .body.runId;
    await emit(runId, 'run.started', {});
    const approvalId = randomUUID();
    await emit(runId, 'approval.requested', {
      approval: { id: approvalId, tool: 'restore_version', title: 'Restore notes.md', details: 'Otterflo wants to restore notes.md to version 1.', input: {} },
    });
    await waitForStatus(runId, 'waiting_approval');
    await owner.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'deny', message: ' Not that one. ' }).expect(200);
    expect((await controls(runId)).at(-1)).toMatchObject({ type: 'resume', approvalId, decision: 'deny', message: 'Not that one.' });

    // A second approval, then a stop while it waits: the card is canceled.
    const second = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id: second, tool: 'write_file', title: 'Save notes.md', details: 'x', input: {} } });
    await waitForStatus(runId, 'waiting_approval');
    await member.agent.post(`/v1/runs/${runId}/stop`).expect(404);
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    expect((await controls(runId)).at(-1)).toEqual({ runId, type: 'stop' });
    await waitForStatus(runId, 'stopped');
    expect((await owner.agent.get(`/v1/workspaces/${workspaceId}/approvals?status=canceled`).expect(200)).body.map((a: { id: string }) => a.id)).toContain(second);
    await owner.agent.post(`/v1/approvals/${second}`).send({ decision: 'allow_once' }).expect(409);
    expect((await run(runId)).finishedAt).toBeNull();

    // The worker winds down and reports the stop.
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped before it finished.', usage: { inputTokens: 10, outputTokens: 2, costCents: null }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
    expect(await run(runId)).toMatchObject({ status: 'stopped', usage: { costCents: null } });
    const events = await readEvents(runId);
    expect(events.map((e) => e.event)).toEqual(['run.started', 'approval.requested', 'approval.resolved', 'approval.requested', 'run.stopped', 'run.finished']);
    expect(events[4]!.data).toEqual({ seq: 5, by: { userId: owner.userId, name: 'Priya Shah' } });
    expect(ended.find((e) => e.runId === runId)).toMatchObject({ status: 'stopped' });

    // Stopping a run that ended does nothing.
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it('lets a run use the MCP server with its run token, as "<agent> for <person>", until it ends', async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write a note', agent: { id: 'otterflo' } }).expect(201)).body
      .runId;
    const { mcp } = await contextJson(runId);
    // The MCP server follows the run's rules (test/coding-agents.e2e-spec.ts): write_file runs without asking here.
    await owner.agent.put(`/v1/workspaces/${workspaceId}/tool-rules`).send({ tool: 'write_file', rule: 'allowed', personal: true }).expect(200);

    const client = new Client({ name: 'otterflo-agent', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    const result = (await client.callTool({ name: 'write_file', arguments: { path: '/General/agent-note.md', content: 'Hello' } })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    expect(result.isError).toBeFalsy();
    expect(t.storage.seenAccess.at(-1)!.author).toEqual({ userId: owner.userId, name: 'Priya Shah', agent: { id: 'otterflo', name: 'Otterflo' } });
    await client.close();
    await owner.agent.delete(`/v1/workspaces/${workspaceId}/tool-rules/write_file?personal=true`).expect(204);

    // Run tokens work only with the MCP server.
    await t.browser().get(`/v1/workspaces/${workspaceId}`).set('authorization', `Bearer ${mcp.token}`).expect(401);
    // A tampered token is refused.
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
    const accept = 'application/json, text/event-stream';
    await t.browser().post('/mcp').set({ accept, authorization: `Bearer ${mcp.token}x` }).send(init).expect(401);

    // Once the run ends, its token stops working.
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await waitForStatus(runId, 'stopped');
    const refused = await t.browser().post('/mcp').set({ accept, authorization: `Bearer ${mcp.token}` }).send(init).expect(401);
    expect(refused.body.error.message).toMatch(/ended/);
  });

  it('sets tool rules: workspace rules by owners and admins, personal rules by anyone', async () => {
    const path = `/v1/workspaces/${workspaceId}/tool-rules`;
    await member.agent.put(path).send({ tool: 'restore_version', rule: 'off' }).expect(403);
    await owner.agent.put(path).send({ tool: 'restore_version', rule: 'off' }).expect(200);
    await owner.agent.put(path).send({ tool: '*', rule: 'ask' }).expect(200);
    await member.agent.put(path).send({ tool: 'write_file', rule: 'allowed', personal: true }).expect(200);
    // A personal rule can't turn on what the workspace turned off.
    await member.agent.put(path).send({ tool: 'restore_version', rule: 'allowed', personal: true }).expect(200);
    await member.agent.put(path).send({ tool: '*', rule: 'allowed', personal: true }).expect(400);
    await owner.agent.put(path).send({ tool: 'bad name!', rule: 'off' }).expect(400);

    const listed = await member.agent.get(path).expect(200);
    expect(listed.body.workspace.map((r: { tool: string; rule: string }) => [r.tool, r.rule])).toEqual([
      ['*', 'ask'],
      ['restore_version', 'off'],
    ]);
    expect(listed.body.personal.map((r: { tool: string; rule: string }) => [r.tool, r.rule])).toEqual([
      ['restore_version', 'allowed'],
      ['write_file', 'allowed'],
    ]);

    const chatId = (await member.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id;
    const runId = (await member.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    expect((await contextJson(runId)).rules).toEqual({ '*': 'ask', restore_version: 'off', write_file: 'allowed' });

    await member.agent.delete(`${path}/write_file?personal=true`).expect(204);
    await member.agent.delete(`${path}/write_file?personal=true`).expect(404);
    await owner.agent.delete(`${path}/restore_version`).expect(204);
    await owner.agent.delete(`${path}/*`).expect(204);
  });

  it('skips events it cannot use without blocking the stream', async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Go', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'not.an.event', 'data', '{}');
    await t.redis.xadd('otterflo:run-events', '*', 'runId', randomUUID(), 'type', 'run.started', 'data', '{}');
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'message.delta', 'data', 'not json');
    await emit(runId, 'step.started', { title: 'no step id' });
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    expect((await t.db.query('SELECT type FROM run_events WHERE run_id = $1', [runId])).rows).toEqual([{ type: 'run.started' }]);
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });
});
