// The worker end to end with mock models: it reads otterflo:runs and otterflo:run-control,
// fetches contexts from a fake API, uses tools on an in-process MCP server, keeps its state in
// Postgres, and writes events to otterflo:run-events. No real model provider is called.
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';
import { type EventWriter, redisEventWriter } from '../src/events.js';
import { silentLogger } from '../src/log.js';
import type { RunContext } from '../src/protocol.js';
import { INTERRUPTED, Worker } from '../src/worker.js';
import { scriptedModel, slowTurn, startFakeApi, startFakeMcp, textTurn, toolTurn, usage } from './fakes.js';
import { SERVICE_TOKEN, TEST_DATABASE_URL, TEST_REDIS_URL } from './test-env.js';

type Event = { type: string; data: Record<string, any> };

describe('agent worker runs (mock models)', () => {
  let api: Awaited<ReturnType<typeof startFakeApi>>;
  let mcp: Awaited<ReturnType<typeof startFakeMcp>>;
  let redis: Redis;
  let db: pg.Pool;
  const models = new Map<string, ReturnType<typeof scriptedModel>>();
  const workers: Worker[] = [];

  const env = () =>
    parseEnv({
      NODE_ENV: 'test',
      API_INTERNAL_URL: api.url,
      AGENTS_SERVICE_TOKEN: SERVICE_TOKEN,
      REDIS_URL: TEST_REDIS_URL,
      DATABASE_URL: TEST_DATABASE_URL,
      AGENTS_CONSUMER: 'agents-test',
    });

  const startWorker = async (options: Partial<ConstructorParameters<typeof Worker>[0]> = {}) => {
    const worker = new Worker({
      env: env(),
      log: silentLogger,
      modelFor: (ctx) => models.get(ctx.run.id) as never,
      ...options,
    });
    await worker.start();
    workers.push(worker);
    return worker;
  };

  const stopWorker = async (worker: Worker) => {
    await worker.stop();
    workers.splice(workers.indexOf(worker), 1);
  };

  /** Queues a run, as the API does, with a context the fake API serves. */
  const queueRun = async (model: ReturnType<typeof scriptedModel> | null, overrides: Partial<RunContext> = {}, agent = { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' }) => {
    const runId = randomUUID();
    const budget = overrides.budget ?? { maxCostCents: 500, maxMinutes: 30 };
    const ctx: RunContext = {
      run: {
        id: runId,
        workspaceId: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
        kind: 'chat',
        chatId: randomUUID(),
        taskId: null,
        agent,
        model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
        startedBy: { userId: 'b7c1a3e0-0000-4000-8000-000000000001', name: 'Priya Shah' },
        status: 'queued',
        budget,
        usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
      },
      instruction: 'Update the launch plan',
      history: [{ role: 'user', content: 'Hi', name: 'Priya Shah' }],
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-test-not-used', baseUrl: null },
      mcp: { url: mcp.url, token: `ofr_test.${runId}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
      rules: {},
      budget,
      person: { userId: 'b7c1a3e0-0000-4000-8000-000000000001', name: 'Priya Shah' },
      workspace: { id: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', name: 'Northwind' },
      ...overrides,
    };
    api.contexts.set(runId, ctx);
    if (model) models.set(runId, model);
    await redis.xadd('otterflo:runs', '*', 'runId', runId);
    return runId;
  };

  const events = async (runId: string): Promise<Event[]> =>
    (await redis.xrange('otterflo:run-events', '-', '+'))
      .map(([, fields]) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])))
      .filter((entry) => entry.runId === runId)
      .map((entry) => ({ type: entry.type!, data: JSON.parse(entry.data!) }));

  const waitFor = async (runId: string, type: string, timeoutMs = 20_000): Promise<Event> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = (await events(runId)).find((event) => event.type === type);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`No ${type} for run ${runId}: ${JSON.stringify((await events(runId)).map((e) => e.type))}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  const resume = (runId: string, approvalId: string, decision: string, message = '') =>
    redis.xadd('otterflo:run-control', '*', 'runId', runId, 'type', 'resume', 'approvalId', approvalId, 'decision', decision, 'message', message, 'by', JSON.stringify({ userId: 'u', name: 'Priya Shah' }));

  const stop = (runId: string) => redis.xadd('otterflo:run-control', '*', 'runId', runId, 'type', 'stop');

  const types = async (runId: string) => (await events(runId)).map((event) => event.type).filter((type) => type !== 'message.delta');
  const text = async (runId: string) => (await events(runId)).filter((e) => e.type === 'message.delta').map((e) => e.data.text).join('');

  beforeAll(async () => {
    api = await startFakeApi(SERVICE_TOKEN);
    mcp = await startFakeMcp();
    redis = new Redis(TEST_REDIS_URL);
    db = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 2 });
  });
  afterEach(async () => {
    for (const worker of [...workers]) await stopWorker(worker);
  });
  afterAll(async () => {
    await api?.close();
    await mcp?.close();
    redis?.disconnect();
    await db?.end();
  });

  it('answers in plain text', async () => {
    await startWorker();
    const model = scriptedModel([textTurn('Hello Priya. The plan is on track.', usage(1000, 200))]);
    const runId = await queueRun(model);
    const finished = await waitFor(runId, 'run.finished');

    expect(await types(runId)).toEqual(['run.started', 'message.completed', 'run.finished']);
    expect(await text(runId)).toBe('Hello Priya. The plan is on track.');
    expect((await events(runId)).find((e) => e.type === 'message.completed')!.data).toEqual({ text: 'Hello Priya. The plan is on track.' });
    // claude-sonnet-5-5: $2 in and $10 out per million tokens → 0.2 + 0.2 cents.
    expect(finished.data).toEqual({
      status: 'finished',
      summary: 'Hello Priya. The plan is on track.',
      usage: { inputTokens: 1000, outputTokens: 200, costCents: 0.4 },
      changedFiles: [],
      conflicts: [],
    });
    // The model got the system prompt, the chat so far and the instruction.
    const prompt = model.doStreamCalls[0]!.prompt;
    expect(prompt[0]).toMatchObject({ role: 'system', content: expect.stringContaining('Priya Shah') });
    expect(prompt.slice(1).map((m) => m.role)).toEqual(['user', 'user']);
  });

  it('runs an allowed tool, and never offers an Off tool', async () => {
    await startWorker();
    const model = scriptedModel([
      toolTurn('call-read-1', 'read_file', { path: '/General/plan.md' }, usage(1000, 40), 'Let me read it. '),
      textTurn('The plan is at version 3.'),
    ]);
    const runId = await queueRun(model, { rules: { restore_version: 'off' } });
    const finished = await waitFor(runId, 'run.finished');

    expect(await types(runId)).toEqual(['run.started', 'step.started', 'step.finished', 'message.completed', 'run.finished']);
    const all = await events(runId);
    // `input` says where the call works, for the API's hidden parts (contracts/chat-sharing.md).
    expect(all.find((e) => e.type === 'step.started')!.data).toEqual({
      stepId: 'call-read-1',
      tool: { name: 'read_file', server: 'otterflo' },
      title: 'Read plan.md',
      input: { path: '/General/plan.md' },
    });
    expect(all.find((e) => e.type === 'step.finished')!.data).toEqual({ stepId: 'call-read-1', status: 'ok', summary: 'Version 3' });
    expect(finished.data).toMatchObject({ status: 'finished', changedFiles: [], usage: { inputTokens: 2000, outputTokens: 240 } });
    // The tool ran on the MCP server with the run's token.
    expect(mcp.calls.find((c) => c.tool === 'read_file')).toMatchObject({ args: { path: '/General/plan.md' }, authorization: `Bearer ofr_test.${runId}` });
    // Off tools are not offered at all; read-only tools are, by default without asking.
    const offered = (model.doStreamCalls[0]!.tools ?? []).map((tool) => tool.name).sort();
    expect(offered).toEqual(['list_files', 'read_file', 'write_file']);
  });

  it('asks before a tool that changes files, and resumes after a restart when it is approved', async () => {
    const first = await startWorker();
    const model = scriptedModel([
      toolTurn('call-write-1', 'write_file', { path: '/General/plan.md', content: '# Plan\nShip on Friday.\n', baseVersion: 3, apiKey: 'sk-secret' }, usage(2000, 100)),
      textTurn('Saved the plan.', usage(3000, 20)),
    ]);
    const runId = await queueRun(model);
    const requested = await waitFor(runId, 'approval.requested');
    const approval = requested.data.approval;
    expect(approval).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      runId,
      tool: 'write_file',
      title: 'Save plan.md',
      details: 'Otterflo wants to save /General/plan.md.',
      input: { path: '/General/plan.md', content: '# Plan\nShip on Friday.\n', baseVersion: 3, apiKey: '[removed]' },
      requestedFor: 'b7c1a3e0-0000-4000-8000-000000000001',
      createdAt: expect.any(String),
      status: 'pending',
    });
    expect(mcp.calls.some((c) => c.tool === 'write_file')).toBe(false);
    // The wait is durable: Mastra's snapshot and the worker's state are in Postgres.
    const { rows } = await db.query(`SELECT status, approval FROM agents.otterflo_run_state WHERE run_id = $1`, [runId]);
    expect(rows[0]).toMatchObject({ status: 'waiting_approval', approval: { id: approval.id, toolCallId: 'call-write-1' } });
    const snapshots = await db.query(`SELECT workflow_name FROM agents.mastra_workflow_snapshot WHERE run_id = $1`, [runId]);
    expect(snapshots.rows.map((row) => row.workflow_name)).toContain('agentic-loop');

    // A restart: a new worker, with a new Mastra instance and connections, picks the run up.
    await stopWorker(first);
    await startWorker();
    await resume(runId, approval.id, 'allow_once');
    const finished = await waitFor(runId, 'run.finished');

    expect(mcp.calls.filter((c) => c.tool === 'write_file')).toHaveLength(1);
    expect(mcp.files.get('/General/plan.md')).toEqual({ content: '# Plan\nShip on Friday.\n', version: 4 });
    expect(await types(runId)).toEqual(['run.started', 'step.started', 'approval.requested', 'step.finished', 'message.completed', 'run.finished']);
    expect((await events(runId)).find((e) => e.type === 'step.finished')!.data).toEqual({ stepId: 'call-write-1', status: 'ok', summary: 'Saved version 4' });
    // The paused model call is counted once.
    expect(finished.data).toEqual({
      status: 'finished',
      summary: 'Saved the plan.',
      usage: { inputTokens: 5000, outputTokens: 120, costCents: 1.12 },
      changedFiles: ['/General/plan.md'],
      conflicts: [],
    });
    // A second answer to the same approval does nothing.
    await resume(runId, approval.id, 'allow_once');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(mcp.calls.filter((c) => c.tool === 'write_file')).toHaveLength(1);
    expect((await events(runId)).filter((e) => e.type === 'run.finished')).toHaveLength(1);
  });

  it('gives the reason to the model when an approval is denied', async () => {
    await startWorker();
    const model = scriptedModel([
      toolTurn('call-restore-1', 'restore_version', { path: '/General/plan.md', version: 1 }, usage(1000, 30)),
      textTurn('All right, I left the plan as it is.'),
    ]);
    const runId = await queueRun(model);
    const { data } = await waitFor(runId, 'approval.requested');
    expect(data.approval).toMatchObject({ title: 'Restore plan.md to version 1', details: 'Otterflo wants to restore /General/plan.md to version 1.' });
    await resume(runId, data.approval.id, 'deny', 'Version 1 is too old.');
    const finished = await waitFor(runId, 'run.finished');

    expect(mcp.calls.some((c) => c.tool === 'restore_version')).toBe(false);
    expect((await events(runId)).find((e) => e.type === 'step.finished')!.data).toEqual({
      stepId: 'call-restore-1',
      status: 'denied',
      summary: 'Denied: Priya Shah denied this: Version 1 is too old.',
    });
    // The model's next call got the reason as the tool's result.
    const lastPrompt = JSON.stringify(model.doStreamCalls.at(-1)!.prompt);
    expect(lastPrompt).toContain('Priya Shah denied this: Version 1 is too old.');
    expect(finished.data).toMatchObject({ status: 'finished', summary: 'All right, I left the plan as it is.', changedFiles: [] });
  });

  it('stops a run while it works, and while it waits for an approval', async () => {
    await startWorker();
    const working = await queueRun(scriptedModel([slowTurn(100, 50)]));
    await waitFor(working, 'message.delta');
    await stop(working);
    const stopped = await waitFor(working, 'run.finished');
    expect(stopped.data).toMatchObject({ status: 'stopped', summary: 'Stopped before it finished.' });
    expect(await types(working)).toEqual(['run.started', 'message.completed', 'run.finished']);

    const waiting = await queueRun(scriptedModel([toolTurn('call-w', 'write_file', { path: '/General/x.md', content: 'x' })]));
    await waitFor(waiting, 'approval.requested');
    await stop(waiting);
    const ended = await waitFor(waiting, 'run.finished');
    expect(ended.data).toMatchObject({ status: 'stopped', summary: 'Stopped while it waited for an approval.' });
    const snapshots = await db.query(`SELECT 1 FROM agents.mastra_workflow_snapshot WHERE run_id = $1`, [waiting]);
    expect(snapshots.rowCount).toBe(0);
  });

  it('stops a run when its budget runs out', async () => {
    await startWorker();
    // A million input tokens on claude-sonnet-5-5 costs 200 cents, over a 50-cent budget.
    const costly = scriptedModel([toolTurn('call-1', 'list_files', {}, usage(1_000_000, 10)), textTurn('never reached')]);
    const overspent = await queueRun(costly, { budget: { maxCostCents: 50, maxMinutes: 30 } });
    const byCost = await waitFor(overspent, 'run.finished');
    expect(byCost.data).toMatchObject({ status: 'stopped', summary: 'Stopped: the run reached its spending limit of $0.50.' });
    expect(byCost.data.usage.costCents).toBeGreaterThanOrEqual(200);
    expect(costly.doStreamCalls).toHaveLength(1);

    // A model with no price: only the time budget applies (0.01 minutes here).
    const slow = scriptedModel([slowTurn(200, 50)]);
    const late = await queueRun(slow, {
      budget: { maxCostCents: 1, maxMinutes: 0.01 },
      model: { provider: 'anthropic', id: 'claude-unpriced', apiKey: 'sk-test-not-used', baseUrl: null },
    });
    const byTime = await waitFor(late, 'run.finished');
    expect(byTime.data).toMatchObject({ status: 'stopped', summary: expect.stringMatching(/time limit/), usage: { costCents: null } });
  });

  it('fails runs it cannot run, and runs it was interrupted in', async () => {
    await startWorker();
    const codex = await queueRun(null, {}, { id: 'codex', name: 'Codex', harness: 'codex' });
    expect((await waitFor(codex, 'run.failed')).data).toMatchObject({ error: "Codex isn't connected to this agent worker yet." });

    // A run this worker was working on when it went away.
    const interrupted = randomUUID();
    await db.query(`INSERT INTO agents.otterflo_run_state (run_id, status, owner, heartbeat_at, usage) VALUES ($1, 'running', 'agents-test', now(), $2)`, [
      interrupted,
      JSON.stringify({ inputTokens: 10, outputTokens: 5, costCents: 0.1 }),
    ]);
    await stopWorker(workers[0]!);
    await startWorker();
    expect((await waitFor(interrupted, 'run.failed')).data).toMatchObject({ error: INTERRUPTED, usage: { inputTokens: 10 } });

    // A run the API doesn't know is skipped.
    const gone = randomUUID();
    await redis.xadd('otterflo:runs', '*', 'runId', gone);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await events(gone)).toEqual([]);
  });

  it('refuses a model endpoint on a private network when ALLOW_PRIVATE_MODEL_ENDPOINTS is false', async () => {
    await startWorker({ env: { ...env(), ALLOW_PRIVATE_MODEL_ENDPOINTS: false } });
    const model = scriptedModel([textTurn('This should never be said.')]);
    const local = { provider: 'openai-compatible', id: 'llama3.3:70b', apiKey: null, baseUrl: 'http://127.0.0.1:11434/v1' };
    const runId = await queueRun(model, { model: local });
    const failed = await waitFor(runId, 'run.failed');
    expect(failed.data.error).toBe("127.0.0.1 is on a private network. This server doesn't allow model endpoints on private networks.");
    expect(model.doStreamCalls).toHaveLength(0);
  });

  /** Waits until the worker group has read and acknowledged the entry `id` on `stream`. */
  const acked = async (stream: string, id: string) => {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const groups = (await redis.xinfo('GROUPS', stream)) as string[][];
      const group = groups.map((fields) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]]))).find((g) => g.name === 'agents');
      const pending = (await redis.xpending(stream, 'agents', id, id, 1)) as unknown[];
      if (group && group['last-delivered-id'] >= id && pending.length === 0) return;
      if (Date.now() > deadline) throw new Error(`The worker did not read ${id} on ${stream}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  it('ends a run whose stop came while it suspended for an approval', async () => {
    // The stop arrives while the segment is being put away: after it read its stop reason, before
    // it left the worker's list. It used to be lost, and the run waited forever.
    const base = redisEventWriter(redis);
    const events: EventWriter = {
      async write(runId, type, data) {
        await base.write(runId, type, data);
        if (type !== 'approval.requested') return;
        const id = (await redis.xadd('otterflo:run-control', '*', 'runId', runId, 'type', 'stop')) as string;
        await acked('otterflo:run-control', id);
      },
    };
    await startWorker({ events });
    const runId = await queueRun(scriptedModel([toolTurn('call-w', 'write_file', { path: '/General/x.md', content: 'x' })]));
    const ended = await waitFor(runId, 'run.finished');
    expect(ended.data).toMatchObject({ status: 'stopped', summary: 'Stopped while it waited for an approval.' });
    expect(await types(runId)).toEqual(['run.started', 'step.started', 'approval.requested', 'run.finished']);
    const { rows } = await db.query(`SELECT status FROM agents.otterflo_run_state WHERE run_id = $1`, [runId]);
    expect(rows[0]).toEqual({ status: 'ended' });
  });

  it('ends a run whose stop came while its resume read the context, without running the approved tool', async () => {
    // Two workers: while one reads the resume's context, the other takes the stop. Neither has the
    // run's segment yet, and the run isn't waiting any more, so the stop used to be lost.
    await startWorker();
    await startWorker({ env: { ...env(), consumer: 'agents-test-b' } });
    const model = scriptedModel([toolTurn('call-w', 'write_file', { path: '/General/stop.md', content: 'x' }), textTurn('Saved.')]);
    const runId = await queueRun(model);
    const { data } = await waitFor(runId, 'approval.requested');
    // The API is slow to answer the resume's context read; Allow and then Stop come meanwhile.
    let release: () => void = () => {};
    api.holds.set(runId, new Promise<void>((resolve) => (release = resolve)));
    await resume(runId, data.approval.id, 'allow_once');
    const deadline = Date.now() + 20_000;
    while (api.requests.filter((id) => id === runId).length < 2) {
      if (Date.now() > deadline) throw new Error('The worker did not read the context again');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const id = (await stop(runId)) as string;
    await acked('otterflo:run-control', id);
    release();
    const ended = await waitFor(runId, 'run.finished');
    expect(ended.data).toMatchObject({ status: 'stopped', summary: 'Stopped before it finished.' });
    expect(mcp.calls.some((call) => call.tool === 'write_file' && call.args.path === '/General/stop.md')).toBe(false);
    // Its snapshot went with it.
    expect((await db.query(`SELECT 1 FROM agents.mastra_workflow_snapshot WHERE run_id = $1`, [runId])).rowCount).toBe(0);
  });

  it('reports its usage and changed files when a run can not resume', async () => {
    await startWorker();
    const model = scriptedModel([toolTurn('call-w', 'write_file', { path: '/General/x.md', content: 'x' }, usage(2000, 100))]);
    const runId = await queueRun(model);
    const { data } = await waitFor(runId, 'approval.requested');
    // The API no longer knows the run.
    api.contexts.delete(runId);
    await resume(runId, data.approval.id, 'allow_once');
    const failed = await waitFor(runId, 'run.failed');
    expect(failed.data).toMatchObject({ error: 'The run could not resume: Run not found.', usage: { inputTokens: 2000, outputTokens: 100 }, changedFiles: [], conflicts: [] });
  });

  it('takes a run from a worker whose heartbeat stopped only once that worker is gone', async () => {
    const worker = await startWorker();
    const runId = randomUUID();
    await db.query(`INSERT INTO agents.otterflo_run_state (run_id, status, owner, heartbeat_at, usage) VALUES ($1, 'running', 'agents-elsewhere', now() - interval '5 minutes', $2)`, [
      runId,
      JSON.stringify({ inputTokens: 1, outputTokens: 1, costCents: 0 }),
    ]);
    // Its worker is alive, only slow to write to Postgres: the run stays with it.
    await redis.set('otterflo:agents:alive:agents-elsewhere', String(Date.now()), 'PX', 60_000);
    await worker.sweep();
    expect(await events(runId)).toEqual([]);
    expect((await db.query(`SELECT status, owner FROM agents.otterflo_run_state WHERE run_id = $1`, [runId])).rows[0]).toEqual({ status: 'running', owner: 'agents-elsewhere' });
    // Gone: its key ran out.
    await redis.del('otterflo:agents:alive:agents-elsewhere');
    await worker.sweep();
    expect((await waitFor(runId, 'run.failed')).data).toMatchObject({ error: INTERRUPTED });
    // A worker keeps its own key while it runs, and takes it back when it stops.
    expect(await redis.exists('otterflo:agents:alive:agents-test')).toBe(1);
    await stopWorker(worker);
    expect(await redis.exists('otterflo:agents:alive:agents-test')).toBe(0);
  });

  it('calls a model at an address the workspace chose through its own proxy, with ALLOW_PRIVATE_MODEL_ENDPOINTS=false', async () => {
    const strict = await startWorker({ env: { ...env(), ALLOW_PRIVATE_MODEL_ENDPOINTS: false }, modelFor: undefined });
    const ctx = { run: { id: randomUUID() }, model: { provider: 'openai-compatible', id: 'llama3.3:70b', apiKey: null, baseUrl: 'http://localhost:11434/v1' } } as unknown as RunContext;
    const builtIn = (worker: Worker) => (worker as unknown as { builtInModel(ctx: RunContext): Record<string, string> }).builtInModel(ctx);
    const config = builtIn(strict);
    expect(config).toMatchObject({ providerId: 'openai-compatible', modelId: 'llama3.3:70b', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/v1$/), apiKey: expect.stringMatching(/^ofp_/) });
    // The proxy checks each address as it connects, so a name can't point somewhere private later.
    const res = await fetch(`${config.url}/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${config.apiKey}` }, body: JSON.stringify({ messages: [] }) });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/^localhost is on a private network/);
    await stopWorker(strict);
    // With private endpoints allowed, the model client calls the address itself.
    const open = await startWorker({ modelFor: undefined });
    expect(builtIn(open)).toMatchObject({ providerId: 'openai-compatible', url: 'http://localhost:11434/v1', apiKey: 'none' });
  });
});
