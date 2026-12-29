// Agent runs end to end, with the test playing the runner: it reads otterflo:runs, fetches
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
    owner = await t.signUp('Alex Morgan');
    member = await t.signUp('Casey Carter');
    workspaceId = (await t.createWorkspace(owner.agent, 'Acme')).id;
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
      addedBy: { userId: owner.userId, name: 'Alex Morgan' },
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
      // Medium until an owner or admin picks one (contracts/model-routing.md, "Effort").
      defaultEffort: null,
      defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
      maxRunMode: 'full_access',
      // The permission modes runs take here: Auto (sent as none) and Ask (contracts/agent-runs.md, "Ask").
      permissionModes: ['auto', 'ask'],
      // What a message may say here besides its words, files and agent (contracts/product-api.md, "Chats").
      messageFields: ['about', 'answer'],
      fastModel: null,
      runBudgetCaps: { member: 500, admin: 5_000, owner: 100_000 },
      // Posts and the session (contracts/agent-runs.md): off until an owner or admin turns it on.
      agentPosts: false,
      // Runs that start runs (contracts/agent-swarms.md, "Limits"): the decided defaults.
      helpers: { enabled: true, maxPerLead: 8, maxAtOnce: 4, maxDepth: 1, retries: 2, routines: { maxPerLead: 4, maxAtOnce: 2 }, plans: 'allowed' },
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
    // Runs that start runs: a value left out stays, values above a column's most answer 400, null goes back to the defaults.
    const limited = await owner.agent.patch(path).send({ helpers: { maxPerLead: 20, routines: { maxAtOnce: 3 }, plans: 'off' } }).expect(200);
    expect(limited.body.helpers).toEqual({ enabled: true, maxPerLead: 20, maxAtOnce: 4, maxDepth: 1, retries: 2, routines: { maxPerLead: 4, maxAtOnce: 3 }, plans: 'off' });
    const over = await owner.agent.patch(path).send({ helpers: { maxAtOnce: 17 } }).expect(400);
    expect(over.body.error.message).toBe('helpers.maxAtOnce can be at most 16.');
    await member.agent.patch(path).send({ helpers: { enabled: false } }).expect(403);
    expect((await member.agent.get(path).expect(200)).body.helpers.maxPerLead).toBe(20);
    expect((await owner.agent.patch(path).send({ helpers: null }).expect(200)).body.helpers).toMatchObject({ maxPerLead: 8, plans: 'allowed', routines: { maxAtOnce: 2 } });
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
      startedBy: { userId: owner.userId, name: 'Alex Morgan' },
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

    // The runner's context.
    expect((await context(runId, 'wrong-token')).status).toBe(401);
    const ctxRes = await context(runId);
    expect(ctxRes.status).toBe(200);
    const ctx = (await ctxRes.json()) as Record<string, unknown>;
    expect(ctx).toMatchObject({
      run: { id: runId, status: 'queued' },
      instruction: 'Update the launch plan',
      history: [{ role: 'user', content: 'What is in General?', name: 'Alex Morgan' }],
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-ant-test-0123456789', baseUrl: null },
      mcp: { url: 'http://api.otterflo.test/internal/mcp', token: expect.stringMatching(/^ofr_/) },
      rules: {},
      budget: { maxCostCents: 200, maxMinutes: 10 },
      person: { userId: owner.userId, name: 'Alex Morgan' },
      workspace: { id: workspaceId, name: 'Acme' },
    });

    // The runner reports progress.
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
        requestedFor: { userId: owner.userId, name: 'Alex Morgan' },
        createdAt: expect.any(String),
        status: 'pending',
        decision: null,
        message: null,
        decidedAt: null,
        // The runner waits for this one as long as it takes: no expiry.
        expiresAt: null,
        // Not a write to an app account (contracts/plugins.md, "Approval cards for writes").
        plugin: null,
        // Its run's permission mode: null without Ask (contracts/agent-runs.md, "Ask"). Its chat has no title yet (contracts/product-api.md, "Inbox").
        run: { kind: 'chat', chatId, taskId: null, agent: { id: 'otterflo', name: 'Otterflo' }, permissionMode: null, title: null },
        // A local session's card names its agent here instead (contracts/agents-anywhere.md, "Attribution").
        agent: null,
        // Not a card of an agent another run started (contracts/agent-swarms.md, "Approvals").
        lead: null,
        // Neither a start card nor a merge card (contracts/agent-swarms.md, "Approvals", "Asking the person").
        start: null,
        pullRequest: null,
        // Nor a plan card (contracts/agent-runs.md, "Plan first").
        plan: null,
        // Nor one that would give a routine more (contracts/routines.md, "A routine's own rules").
        routine: null,
        // Nothing of it goes out to an app (contracts/plugins.md, "What became of it").
        outcome: null,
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
        by: JSON.stringify({ userId: owner.userId, name: 'Alex Morgan' }),
      },
    ]);
    await waitForStatus(runId, 'running');

    // Always allow saved a personal rule, which the next context carries.
    const rules = await owner.agent.get(`/v1/workspaces/${workspaceId}/tool-rules`).expect(200);
    expect(rules.body.personal).toEqual([{ tool: 'write_file', rule: 'allowed', personal: true, updatedAt: expect.any(String) }]);
    // webfetch is settled: Off unless something allows it. Every sandbox tool's rule is written out.
    expect((await contextJson(runId)).rules).toEqual({ write_file: 'allowed', webfetch: 'off', shell: 'allowed', edit: 'allowed', read: 'allowed', git_push: 'allowed', git_force_push: 'ask' });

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
    // `message`: what the person said with the answer (a denial's reason); none here.
    expect(events[8]!.data).toEqual({ seq: 9, approvalId, status: 'allowed', decision: 'always_allow', by: { userId: owner.userId, name: 'Alex Morgan' }, message: null });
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
    expect(messages[2]).toMatchObject({ author: { userId: owner.userId, agent: { id: 'otterflo', name: 'Otterflo' }, name: 'Alex Morgan' }, runId });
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
      startedBy: { userId: owner.userId, name: 'Alex Morgan' },
    });

    // Events after the end are ignored, and the chat is free for the next message.
    await emit(runId, 'message.delta', { text: 'late' });
    const next = await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Thanks' }).expect(201);
    expect(next.body.runId).toMatch(/^[0-9a-f-]{36}$/);
    await owner.agent.post(`/v1/runs/${next.body.runId}/stop`).expect(202);
    await waitForStatus(next.body.runId, 'stopped');
    expect((await readEvents(runId)).length).toBe(12);
  });

  // Security review 2026-12-08: on a person's Mac, Always allow lasts the run; it never saves a rule
  // that would let every later run there run commands on the real machine with no card.
  it("saves no rule for Always allow on a Mac run's card", async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Run the tests on my Mac', agent: { id: 'otterflo' } }).expect(201))
      .body.runId as string;
    await t.db.query(`UPDATE runs SET sandbox = '{"kind":"mac"}'::jsonb WHERE id = $1`, [runId]);
    await emit(runId, 'run.started', {});
    const approvalId = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id: approvalId, tool: 'shell', title: 'Run npm test', details: 'Otterflo wants to run npm test.', input: { command: 'npm test' } } });
    await waitForStatus(runId, 'waiting_approval');
    await owner.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'always_allow' }).expect(200);
    expect((await controls(runId)).at(-1)).toMatchObject({ type: 'resume', approvalId, decision: 'always_allow' });
    const rules = (await owner.agent.get(`/v1/workspaces/${workspaceId}/tool-rules`).expect(200)).body as { personal: Array<{ tool: string }> };
    expect(rules.personal.map((rule) => rule.tool)).not.toContain('shell');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  });

  it('streams live events to a client that is already listening', async () => {
    const chatId = await newChat();
    const runId = (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    const listening = readEvents(runId);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.delta', { text: 'Hi' });
    await emit(runId, 'message.completed', { text: 'Hi Alex.' });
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

    // The runner winds down and reports the stop.
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped before it finished.', usage: { inputTokens: 10, outputTokens: 2, costCents: null }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
    expect(await run(runId)).toMatchObject({ status: 'stopped', usage: { costCents: null } });
    const events = await readEvents(runId);
    expect(events.map((e) => e.event)).toEqual(['run.started', 'approval.requested', 'approval.resolved', 'approval.requested', 'run.stopped', 'run.finished']);
    expect(events[4]!.data).toEqual({ seq: 5, by: { userId: owner.userId, name: 'Alex Morgan' } });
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
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    const result = (await client.callTool({ name: 'write_file', arguments: { path: '/General/agent-note.md', content: 'Hello' } })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    expect(result.isError).toBeFalsy();
    // The run's token names its run, so the storage service records it on the change.
    expect(t.storage.seenAccess.at(-1)!.author).toEqual({ userId: owner.userId, name: 'Alex Morgan', agent: { id: 'otterflo', name: 'Otterflo' }, runId, device: null });
    await client.close();
    await owner.agent.delete(`/v1/workspaces/${workspaceId}/tool-rules/write_file?personal=true`).expect(204);

    // Run tokens work only with the MCP server.
    await t.browser().get(`/v1/workspaces/${workspaceId}`).set('authorization', `Bearer ${mcp.token}`).expect(401);
    // A tampered token is refused.
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
    const accept = 'application/json, text/event-stream';
    await t.browser().post('/internal/mcp').set({ accept, authorization: `Bearer ${mcp.token}x` }).send(init).expect(401);

    // Once the run ends, its token stops working.
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await waitForStatus(runId, 'stopped');
    const refused = await t.browser().post('/internal/mcp').set({ accept, authorization: `Bearer ${mcp.token}` }).send(init).expect(401);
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
    expect((await contextJson(runId)).rules).toEqual({
      '*': 'ask',
      restore_version: 'off',
      write_file: 'allowed',
      webfetch: 'off',
      shell: 'ask',
      edit: 'ask',
      read: 'ask',
      git_push: 'ask',
      git_force_push: 'ask',
    });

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

  // --- review fixes ------------------------------------------------------------------------------

  const AVAILABLE = 'otterflo:agents:available';
  /** The runner's messages (apps/runner/src/records.rs) when it stops in the middle of a run. */
  const INTERRUPTED = "The runner stopped while Otterflo was working on this run. It can't pick up where it left off yet, so start the run again.";
  const CODING_INTERRUPTED =
    "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again.";
  const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
  /** A runner that can run OpenCode in sandboxes, as far as the API can tell. */
  const reportOpencode = async () => {
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset(AVAILABLE, field, String(Date.now() + 120_000));
  };
  const chatRun = async (agent = 'otterflo') => {
    const chatId = await newChat();
    return (await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Go', agent: { id: agent } }).expect(201)).body.runId as string;
  };
  const sweep = async () => {
    const { RunEventsConsumer } = await import('../src/runs/services/run-events.consumer.js');
    t.app.get(RunEventsConsumer).sweepSoon();
  };
  const storedEvents = async (runId: string) =>
    (await t.db.query('SELECT type, data FROM run_events WHERE run_id = $1 ORDER BY seq', [runId])).rows as Array<{ type: string; data: Record<string, unknown> }>;

  it("stores and streams the agent's thinking, its whole plan and the paths its steps work on", async () => {
    const runId = await chatRun();
    await emit(runId, 'run.started', {});
    await emit(runId, 'thought.delta', { text: 'The date test ' });
    await emit(runId, 'thought.delta', { text: 'fails.' });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Run the tests', priority: 'high', status: 'in_progress' }, { content: 'Fix the dates', status: 'pending' }] });
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'edit', server: 'sandbox' }, title: 'Edit dates.ts', paths: ['/General/app/dates.ts', '/tmp/x', 'rel.md'] });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'ok', summary: 'Done', paths: ['/General/app/dates.ts'] });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Run the tests', status: 'completed' }, { content: 'Fix the dates', status: 'completed' }] });
    // Not a plan: skipped, as any event whose data isn't valid.
    await emit(runId, 'plan.updated', { entries: 'Fix the dates' });
    await emit(runId, 'message.completed', { text: 'Fixed the dates.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Fixed the dates.', usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
    const events = await readEvents(runId);
    expect(events.map((e) => e.event)).toEqual([
      'run.started',
      'thought.delta',
      'thought.delta',
      'plan.updated',
      'step.started',
      'step.finished',
      'plan.updated',
      'message.completed',
      'run.finished',
    ]);
    expect(events[1]!.data).toEqual({ seq: 2, text: 'The date test ' });
    expect(events[3]!.data).toEqual({
      seq: 4,
      entries: [
        { content: 'Run the tests', status: 'in_progress' },
        { content: 'Fix the dates', status: 'pending' },
      ],
    });
    // A relative path isn't stored; `/tmp/x` is, but names no team folder, so no reader opens it.
    const stored = await storedEvents(runId);
    expect(stored[4]!.data).toMatchObject({ paths: ['/General/app/dates.ts', '/tmp/x'] });
    expect(events[4]!.data).toEqual({ seq: 5, stepId: 's1', tool: { name: 'edit', server: 'sandbox' }, title: 'Edit dates.ts', paths: ['/General/app/dates.ts'] });
    expect(events[5]!.data).toMatchObject({ stepId: 's1', status: 'ok', paths: ['/General/app/dates.ts'] });
    expect(events[6]!.data).toMatchObject({ entries: [{ status: 'completed' }, { status: 'completed' }] });
    // Thinking is never the run's message or summary.
    expect(await run(runId)).toMatchObject({ summary: 'Fixed the dates.' });
    const { rows } = await t.db.query(`SELECT content FROM chat_messages WHERE run_id = $1 AND role = 'assistant'`, [runId]);
    expect(rows.map((row: { content: string }) => row.content)).toEqual(['Fixed the dates.']);
  });

  it('stores an event with NUL and half an emoji, cleaned, and every event after it', async () => {
    const runId = await chatRun();
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.delta', { text: 'a\u0000b\uD83D' });
    await emit(runId, 'message.completed', { text: 'Done\u0000 \uD83D' });
    await emit(runId, 'step.started', { stepId: 's\u0000', tool: { name: 'read_file\uDE00', server: 'otterflo' }, title: 'Read \u0000x' });
    await emit(runId, 'approval.requested', {
      approval: { id: randomUUID(), tool: 'write_file', title: 'Save\u0000', details: 'x\uD83D', input: { ['pa\u0000th']: 'a\u0000b', content: '\uD83D' } },
    });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Sum\u0000mary \uD83D', usage: ZERO, changedFiles: ['/General/a\u0000.md'] });
    await waitForStatus(runId, 'finished');
    expect((await storedEvents(runId)).map((event) => event.type)).toEqual([
      'run.started',
      'message.delta',
      'message.completed',
      'step.started',
      'approval.requested',
      'run.finished',
    ]);
    const [, delta, , step, approval, finished] = await storedEvents(runId);
    expect(delta!.data).toEqual({ text: 'ab\uFFFD' });
    expect(step!.data).toMatchObject({ stepId: 's', tool: { name: 'read_file\uFFFD' }, title: 'Read x' });
    expect(approval!.data).toMatchObject({ approval: { title: 'Save', details: 'x\uFFFD', input: { path: 'ab', content: '\uFFFD' } } });
    expect(finished!.data).toMatchObject({ summary: 'Summary \uFFFD', changedFiles: ['/General/a.md'] });
    expect(await run(runId)).toMatchObject({ summary: 'Summary \uFFFD', changedFiles: ['/General/a.md'] });
    // Nothing was set aside, and the next run's events store as usual.
    expect((await t.db.query('SELECT count(*)::int AS n FROM run_event_failures')).rows[0].n).toBe(0);
    const next = await chatRun();
    await emit(next, 'run.started', {});
    await waitForStatus(next, 'running');
    await owner.agent.post(`/v1/runs/${next}/stop`).expect(202);
  });

  it('keeps the usage, changed files and conflicts a failed run reports', async () => {
    const runId = await chatRun();
    await emit(runId, 'run.started', {});
    const usage = { inputTokens: 40, outputTokens: 7, costCents: 0.25 };
    await emit(runId, 'run.failed', { error: 'The model provider refused the key.', usage, changedFiles: ['/General/a.md'], conflicts: ['/General/b.md'] });
    await waitForStatus(runId, 'failed');
    expect(await run(runId)).toMatchObject({ error: 'The model provider refused the key.', usage, changedFiles: ['/General/a.md'], conflicts: ['/General/b.md'] });
    expect((await storedEvents(runId)).at(-1)).toEqual({
      type: 'run.failed',
      data: { error: 'The model provider refused the key.', usage, changedFiles: ['/General/a.md'], conflicts: ['/General/b.md'] },
    });
  });

  it('fails chat runs no runner picks up within 10 minutes, built-in and coding agents alike', async () => {
    await reportOpencode();
    try {
      const builtIn = await chatRun();
      const coding = await chatRun('opencode');
      expect((await run(coding)).agent).toMatchObject({ id: 'opencode' });
      await t.db.query(`UPDATE runs SET created_at = now() - interval '11 minutes' WHERE id = ANY($1::uuid[])`, [[builtIn, coding]]);
      await sweep();
      for (const runId of [builtIn, coding]) {
        await waitForStatus(runId, 'failed');
        expect(await run(runId)).toMatchObject({ error: expect.stringMatching(/^No runner picked up this run within 10 minutes/), finishedAt: expect.any(String) });
      }
    } finally {
      await t.redis.del(AVAILABLE);
    }
  });

  it('fails chat runs whose runner stopped, and cancels their open cards', async () => {
    await reportOpencode();
    try {
      const builtIn = await chatRun();
      await emit(builtIn, 'run.started', {});
      await emit(builtIn, 'run.failed', { error: INTERRUPTED, usage: { inputTokens: 3, outputTokens: 1, costCents: 0 } });
      await waitForStatus(builtIn, 'failed');
      expect(await run(builtIn)).toMatchObject({ error: INTERRUPTED, usage: { inputTokens: 3 }, finishedAt: expect.any(String) });

      const coding = await chatRun('opencode');
      await emit(coding, 'run.started', {});
      const card = randomUUID();
      await emit(coding, 'approval.requested', {
        approval: { id: card, tool: 'shell', title: 'Run npm test', details: 'x', input: {}, expiresAt: new Date(Date.now() + 60_000).toISOString() },
      });
      await waitForStatus(coding, 'waiting_approval');
      await emit(coding, 'run.failed', { error: CODING_INTERRUPTED });
      await waitForStatus(coding, 'failed');
      expect((await t.db.query('SELECT status FROM approvals WHERE id = $1', [card])).rows[0].status).toBe('canceled');
      expect((await run(coding)).error).toBe(CODING_INTERRUPTED);
    } finally {
      await t.redis.del(AVAILABLE);
    }
  });

  it('keeps a stopped run stopped when the runner finishes or fails it anyway', async () => {
    const finishing = await chatRun();
    await emit(finishing, 'run.started', {});
    await waitForStatus(finishing, 'running');
    await owner.agent.post(`/v1/runs/${finishing}/stop`).expect(202);
    await waitForStatus(finishing, 'stopped');
    // The agent finished as the stop came.
    await emit(finishing, 'run.finished', { status: 'finished', summary: 'Done anyway.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(finishing)).finishedAt ? true : undefined));
    expect(await run(finishing)).toMatchObject({ status: 'stopped', summary: 'Done anyway.' });
    expect((await storedEvents(finishing)).at(-1)).toMatchObject({ type: 'run.finished', data: { status: 'stopped' } });
    await eventually(async () => (ended.find((e) => e.runId === finishing)?.status === 'stopped' ? true : undefined));

    const failing = await chatRun();
    await emit(failing, 'run.started', {});
    await waitForStatus(failing, 'running');
    await owner.agent.post(`/v1/runs/${failing}/stop`).expect(202);
    await waitForStatus(failing, 'stopped');
    await emit(failing, 'run.failed', { error: 'The sandbox went away.' });
    await eventually(async () => ((await run(failing)).finishedAt ? true : undefined));
    expect(await run(failing)).toMatchObject({ status: 'stopped', error: 'The sandbox went away.' });
  });

  it('runs run-ended hooks beside the event loop, and calls a failing one again until it succeeds', async () => {
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    const slow = await chatRun();
    const failing = await chatRun();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let tries = 0;
    const remove = t.app.get(RunsService).onRunEnded(async (event) => {
      if (event.runId === slow) await gate;
      if (event.runId === failing && tries++ === 0) throw new Error('The storage service is not reachable.');
    });
    const hookState = async (runId: string) =>
      (await t.db.query('SELECT ended_hook_at, ended_hook_attempts, ended_hook_next_at FROM runs WHERE id = $1', [runId])).rows[0];
    try {
      await emit(slow, 'run.failed', { error: 'x' });
      await waitForStatus(slow, 'failed');
      // The slow hook holds up no events: the next run's are stored, and its hook runs.
      await emit(failing, 'run.started', {});
      await emit(failing, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
      await waitForStatus(failing, 'finished');
      const failed = await eventually(async () => {
        const state = await hookState(failing);
        return state.ended_hook_attempts === 1 ? state : undefined;
      });
      expect(failed.ended_hook_at).toBeNull();
      expect(new Date(failed.ended_hook_next_at).getTime()).toBeGreaterThan(Date.now());
      expect((await hookState(slow)).ended_hook_at).toBeNull();

      // When it is due, the leader calls it again, and this time it succeeds.
      await t.db.query(`UPDATE runs SET ended_hook_next_at = now() WHERE id = $1`, [failing]);
      await sweep();
      await eventually(async () => ((await hookState(failing)).ended_hook_at ? true : undefined));
      expect(tries).toBe(2);
    } finally {
      release();
      remove();
    }
    await eventually(async () => ((await hookState(slow)).ended_hook_at ? true : undefined));
  });

  it("ends a stopped run the runner never ends, and sends a claimed run's stop to the runner", async () => {
    // A runner read the run's context: it has the run, so the stop goes to the runner.
    const claimed = await chatRun();
    expect((await context(claimed)).status).toBe(200);
    await owner.agent.post(`/v1/runs/${claimed}/stop`).expect(202);
    await waitForStatus(claimed, 'stopped');
    expect((await controls(claimed)).at(-1)).toEqual({ runId: claimed, type: 'stop' });
    expect((await run(claimed)).finishedAt).toBeNull();

    // No word from the runner for 10 minutes: the API ends the run.
    await t.db.query(`UPDATE runs SET updated_at = now() - interval '11 minutes' WHERE id = $1`, [claimed]);
    await sweep();
    await eventually(async () => ((await run(claimed)).finishedAt ? true : undefined));
    expect(await run(claimed)).toMatchObject({
      status: 'stopped',
      summary: "Stopped by Alex Morgan. The runner didn't confirm the stop, so the run ended here.",
    });
    await eventually(async () => (ended.some((e) => e.runId === claimed) ? true : undefined));

    // A run no runner read ends at once, and a runner that reads it later sees it stopped.
    const unclaimed = await chatRun();
    await owner.agent.post(`/v1/runs/${unclaimed}/stop`).expect(202);
    expect((await contextJson(unclaimed)).run.status).toBe('stopped');
    await eventually(async () => ((await run(unclaimed)).finishedAt ? true : undefined));
    expect(await run(unclaimed)).toMatchObject({ status: 'stopped', summary: 'Stopped by Alex Morgan before it started.' });
    expect((await controls(unclaimed)).some((control) => control.type === 'stop')).toBe(false);
  });

  it('answers 503 unavailable when the agent queue is down, and fails the run', async () => {
    const { RunStreamsService } = await import('../src/runs/services/run-streams.service.js');
    const streams = t.app.get(RunStreamsService);
    const enqueue = streams.enqueue;
    streams.enqueue = async () => {
      throw new Error('Redis is down');
    };
    try {
      const chatId = await newChat();
      const refused = await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(503);
      expect(refused.body.error).toEqual({ code: 'unavailable', message: 'The agent queue is unavailable. Try again in a moment.' });
      const [message] = (await owner.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body;
      expect(await run(message.runId)).toMatchObject({ status: 'failed', error: 'The run could not be queued. Try again in a moment.' });
    } finally {
      streams.enqueue = enqueue;
    }
  });

  it("tells the runner which provider serves a run, and when that provider's key can't be read", async () => {
    const path = `/v1/workspaces/${workspaceId}/model-providers`;
    const anthropic = (await owner.agent.get(path).expect(200)).body.find((p: { provider: string }) => p.provider === 'anthropic');
    const readable = await chatRun();
    expect((await contextJson(readable)).model).toMatchObject({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789', providerId: anthropic.id, keyUnreadable: false });

    const mistral = (await owner.agent.post(path).send({ provider: 'mistral', apiKey: 'mk-test-0123456789' }).expect(201)).body;
    // As when BETTER_AUTH_SECRET changed: the sealed key no longer opens.
    await t.db.query(`UPDATE model_providers SET api_key_sealed = 'v1.AAAA.BBBB.CCCC' WHERE id = $1`, [mistral.id]);
    const chatId = await newChat();
    const runId = (
      await owner.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo', model: { provider: 'mistral', id: 'mistral-small-2603' } } }).expect(201)
    ).body.runId;
    const model = (await contextJson(runId)).model;
    expect(model).toMatchObject({ provider: 'mistral', apiKey: null, providerId: mistral.id, keyUnreadable: true });
    await owner.agent.delete(`${path}/${mistral.id}`).expect(204);
    // Without a provider for the model, there is no provider and nothing unreadable.
    expect((await contextJson(runId)).model).toMatchObject({ apiKey: null, providerId: null, keyUnreadable: false });
    for (const id of [readable, runId]) await owner.agent.post(`/v1/runs/${id}/stop`).expect(202);
  });

  it("has the indexes the leader's sweeps use", async () => {
    const { rows } = await t.db.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'runs' AND indexname = ANY($1::text[]) ORDER BY indexname`, [
      ['idx_runs_ended_hook_next_at', 'idx_runs_queued_created_at', 'idx_runs_stopped_updated_at'],
    ]);
    expect(rows.map((row: { indexname: string }) => row.indexname)).toEqual(['idx_runs_ended_hook_next_at', 'idx_runs_queued_created_at', 'idx_runs_stopped_updated_at']);
  });

  it('expires an MCP card that the API instance holding its call left behind', async () => {
    const runId = await chatRun();
    await emit(runId, 'run.started', {});
    const card = randomUUID();
    await emit(runId, 'approval.requested', {
      approval: { id: card, tool: 'write_file', title: 'Save a.md', details: 'x', input: {}, source: 'mcp', expiresAt: new Date(Date.now() - 2 * 60_000).toISOString() },
    });
    await waitForStatus(runId, 'waiting_approval');
    await sweep();
    await waitForStatus(runId, 'running');
    expect((await t.db.query('SELECT status FROM approvals WHERE id = $1', [card])).rows[0].status).toBe('expired');
    expect((await storedEvents(runId)).at(-1)).toEqual({ type: 'approval.resolved', data: { approvalId: card, status: 'expired', decision: null, by: null, message: null } });
    const inbox = (await owner.agent.get(`/v1/workspaces/${workspaceId}/approvals?status=pending`).expect(200)).body as Array<{ id: string }>;
    expect(inbox.some((approval) => approval.id === card)).toBe(false);
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it('sends an answer again, once, when its resume never reached the runner', async () => {
    const runId = await chatRun();
    await emit(runId, 'run.started', {});
    const card = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id: card, tool: 'write_file', title: 'Save a.md', details: 'x', input: {} } });
    await waitForStatus(runId, 'waiting_approval');
    const { RunStreamsService } = await import('../src/runs/services/run-streams.service.js');
    const streams = t.app.get(RunStreamsService);
    const resume = streams.resume;
    streams.resume = async () => {
      throw new Error('Redis is down');
    };
    try {
      const saved = await owner.agent.post(`/v1/approvals/${card}`).send({ decision: 'deny', message: 'Not now.' }).expect(503);
      expect(saved.body.error.message).toMatch(/^Your answer is saved/);
    } finally {
      streams.resume = resume;
    }
    await waitForStatus(runId, 'running');
    const resumes = async () => (await controls(runId)).filter((control) => control.type === 'resume');
    expect(await resumes()).toEqual([]);
    // A minute on, the run has done nothing since: the leader sends the answer again.
    await t.db.query(`UPDATE approvals SET decided_at = now() - interval '2 minutes' WHERE id = $1`, [card]);
    await sweep();
    await eventually(async () => ((await resumes()).length ? true : undefined));
    // Not again at the next sweep.
    await sweep();
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(await resumes()).toEqual([
      { runId, type: 'resume', approvalId: card, decision: 'deny', message: 'Not now.', by: JSON.stringify({ userId: owner.userId, name: 'Alex Morgan' }) },
    ]);
    await owner.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });
});
