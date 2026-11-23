// Coding agents in the worker, with a fake harness instead of a sandbox: what the harness gets
// (the model proxy's token, the MCP server, its rules, the run's files), its events and
// approvals, the budget the worker enforces, stops, calls the MCP server holds, conflicts, and
// what a worker restart does. The model behind the proxy is fake too: nothing calls a provider.
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';
import type { Harness, HarnessCallbacks, HarnessResult, HarnessRun } from '../src/harness.js';
import { harnessRules } from '../src/kinds/harness-kind.js';
import { silentLogger } from '../src/log.js';
import type { RunContext } from '../src/protocol.js';
import { Worker } from '../src/worker.js';
import { startFakeApi, startFakeModel } from './fakes.js';
import { SERVICE_TOKEN, TEST_DATABASE_URL, TEST_REDIS_URL } from './test-env.js';

type Event = { type: string; data: Record<string, any> };
type Script = (run: HarnessRun, callbacks: HarnessCallbacks) => Promise<HarnessResult>;

const OPENCODE = { id: 'opencode', name: 'OpenCode', harness: 'opencode' };
const EMPTY = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A model call the way an agent in a sandbox makes one: to the proxy, with the proxy token as its key. */
async function callModel(run: HarnessRun, body: Record<string, unknown> = { model: 'whatever-the-agent-likes', messages: [] }) {
  return fetch(`${run.model.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${run.model.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Resolves when `signal` aborts: a fake agent that works until it is stopped. */
const aborted = (signal: AbortSignal) => new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));

describe('coding agents in the worker (fake harness)', () => {
  let api: Awaited<ReturnType<typeof startFakeApi>>;
  let model: Awaited<ReturnType<typeof startFakeModel>>;
  let redis: Redis;
  const workers: Worker[] = [];
  const scripts = new Map<string, Script>();
  const seen = new Map<string, HarnessRun>();

  /** One harness for every run; each run plays the script the test set for it. */
  const harness: Harness = {
    id: 'opencode',
    run: (run, callbacks) => {
      seen.set(run.runId, run);
      const script = scripts.get(run.runId);
      if (!script) throw new Error(`No script for run ${run.runId}`);
      return script(run, callbacks);
    },
  };

  const env = (extra: Record<string, string> = {}) =>
    parseEnv({
      NODE_ENV: 'test',
      API_INTERNAL_URL: api.url,
      AGENTS_SERVICE_TOKEN: SERVICE_TOKEN,
      REDIS_URL: TEST_REDIS_URL,
      DATABASE_URL: TEST_DATABASE_URL,
      AGENTS_CONSUMER: 'agents-coding-test',
      MODEL_PROXY_PORT: '0',
      ...extra,
    });

  const startWorker = async (extra: Record<string, string> = {}) => {
    const worker = new Worker({ env: env(extra), log: silentLogger, harnesses: [harness] });
    await worker.start();
    workers.push(worker);
    return worker;
  };
  const stopWorker = async (worker: Worker) => {
    await worker.stop();
    workers.splice(workers.indexOf(worker), 1);
  };

  /** Queues an OpenCode task run with a priced model (gpt-6.2-sol: $2 in, $10 out per million tokens). */
  const queueRun = async (script: Script, overrides: Partial<RunContext> = {}) => {
    const runId = randomUUID();
    const budget = overrides.budget ?? { maxCostCents: 500, maxMinutes: 30 };
    const person = { userId: 'b7c1a3e0-0000-4000-8000-000000000001', name: 'Priya Shah' };
    const ctx: RunContext = {
      run: {
        id: runId,
        workspaceId: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
        kind: 'task',
        chatId: null,
        taskId: 'MKT-1',
        agent: OPENCODE,
        model: { provider: 'openai', id: 'gpt-6.2-sol' },
        startedBy: person,
        status: 'queued',
        budget,
        usage: EMPTY,
      },
      instruction: 'Work on the task MKT-1: Draft launch emails',
      history: [],
      model: { provider: 'openai', id: 'gpt-6.2-sol', apiKey: 'sk-workspace-real-key', baseUrl: model.url },
      mcp: { url: 'http://api:4302/mcp', token: `ofr_test.${runId}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
      rules: { write_file: 'allowed', restore_version: 'off', shell: 'ask', '*': 'ask' },
      budget,
      person,
      workspace: { id: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', name: 'Northwind' },
      folder: '/Marketing/Spring launch',
      storageUrl: 'http://storage.test',
      ...overrides,
    };
    api.contexts.set(runId, ctx);
    scripts.set(runId, script);
    await redis.xadd('otterflo:runs', '*', 'runId', runId);
    return runId;
  };

  const events = async (runId: string): Promise<Event[]> =>
    (await redis.xrange('otterflo:run-events', '-', '+'))
      .map(([, fields]) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]])))
      .filter((entry) => entry.runId === runId)
      .map((entry) => ({ type: entry.type!, data: JSON.parse(entry.data!) }));
  const types = async (runId: string) => (await events(runId)).map((event) => event.type).filter((type) => type !== 'message.delta');
  const waitFor = async (runId: string, type: string, timeoutMs = 20_000): Promise<Event> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = (await events(runId)).find((event) => event.type === type);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`No ${type} for run ${runId}: ${JSON.stringify(await types(runId))}`);
      await sleep(50);
    }
  };
  const control = (runId: string, ...fields: string[]) => redis.xadd('otterflo:run-control', '*', 'runId', runId, ...fields);
  const resume = (runId: string, approvalId: string, decision: string) =>
    control(runId, 'type', 'resume', 'approvalId', approvalId, 'decision', decision, 'message', '', 'by', JSON.stringify({ userId: 'u', name: 'Priya Shah' }));

  beforeAll(async () => {
    api = await startFakeApi(SERVICE_TOKEN);
    model = await startFakeModel();
    redis = new Redis(TEST_REDIS_URL);
  });
  afterEach(async () => {
    for (const worker of [...workers]) await stopWorker(worker);
    model.calls.length = 0;
    model.state.usage = { prompt_tokens: 1000, completion_tokens: 100 };
  });
  afterAll(async () => {
    await api?.close();
    await model?.close();
    redis?.disconnect();
  });

  it('runs a coding agent: model calls through the proxy, an approval, the files, usage and conflicts', async () => {
    await startWorker({ SANDBOX_MCP_URL: 'http://mcp.otterflo.internal/mcp' });
    let storageToken = '';
    let afterRun: HarnessRun | undefined;
    const runId = await queueRun(async (run, callbacks) => {
      afterRun = run;
      storageToken = await run.files!.token();
      callbacks.onEvent({ type: 'message.delta', text: 'Let me check the tests. ' });
      expect((await callModel(run)).status).toBe(200);
      callbacks.onEvent({ type: 'step.started', stepId: 's1', tool: { name: 'shell', server: 'sandbox' }, title: 'Run npm test' });
      const answer = await callbacks.requestApproval({ tool: 'shell', title: 'Run npm test', details: 'It runs in the sandbox.', input: { command: 'npm test', apiKey: 'sk-oops' } });
      callbacks.onEvent({ type: 'step.finished', stepId: 's1', status: answer.decision === 'deny' ? 'denied' : 'ok', summary: 'Done' });
      callbacks.onEvent({ type: 'message.delta', text: 'Drafted the three emails.' });
      return {
        status: 'finished',
        summary: 'Drafted the three emails.',
        // What the agent says it spent doesn't count: the proxy saw every call.
        usage: { inputTokens: 9, outputTokens: 9, costCents: 99 },
        changedFiles: ['/Marketing/Spring launch/emails.md'],
        conflicts: ['/Marketing/Spring launch/plan.md'],
      };
    });
    const { data } = await waitFor(runId, 'approval.requested');
    expect(data.approval).toMatchObject({ tool: 'shell', title: 'Run npm test', input: { command: 'npm test', apiKey: '[removed]' }, requestedFor: 'b7c1a3e0-0000-4000-8000-000000000001' });
    await resume(runId, data.approval.id, 'allow_once');
    const finished = await waitFor(runId, 'run.finished');

    // The text before an approval makes one message, the text after it another.
    expect(await types(runId)).toEqual(['run.started', 'step.started', 'message.completed', 'approval.requested', 'step.finished', 'message.completed', 'run.finished']);
    const texts = (await events(runId)).filter((event) => event.type === 'message.completed').map((event) => event.data.text);
    expect(texts).toEqual(['Let me check the tests. ', 'Drafted the three emails.']);
    // 1,000 input and 100 output tokens of gpt-6.2-sol: 0.2 + 0.1 cents.
    expect(finished.data).toEqual({
      status: 'finished',
      summary: 'Drafted the three emails. Not saved, because someone else changed it during the run: /Marketing/Spring launch/plan.md.',
      usage: { inputTokens: 1000, outputTokens: 100, costCents: 0.3 },
      changedFiles: ['/Marketing/Spring launch/emails.md'],
      conflicts: ['/Marketing/Spring launch/plan.md'],
    });

    // The provider got the workspace's key and the run's model; the sandbox only had the proxy token.
    const run = seen.get(runId)!;
    expect(run.model).toEqual({ provider: 'openai', id: 'gpt-6.2-sol', apiKey: expect.stringMatching(/^ofp_/), baseUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/v1$/) });
    expect(model.calls).toEqual([{ authorization: 'Bearer sk-workspace-real-key', body: { model: 'gpt-6.2-sol', messages: [] } }]);
    expect(JSON.stringify(run)).not.toContain('sk-workspace-real-key');
    // The MCP server with the run's token, as sandboxes reach it; the rules it enforces itself.
    expect(run.mcpServers).toEqual([{ name: 'otterflo', url: 'http://mcp.otterflo.internal/mcp', headers: { Authorization: `Bearer ofr_test.${runId}` } }]);
    expect(run.rules).toEqual({ shell: 'ask', '*': 'ask', 'otterflo:restore_version': 'off', 'otterflo:*': 'allowed' });
    expect(run).toMatchObject({ workdir: '/workspace', budget: { maxCostCents: 0, maxMinutes: 0 }, files: { storageUrl: 'http://storage.test', folder: '/Marketing/Spring launch' } });
    expect(storageToken).toBe(`storage-token-for-${runId}`);
    // Once the run ends, its proxy token stops working.
    expect((await callModel(afterRun!)).status).toBe(401);
    expect(model.calls).toHaveLength(1);
  });

  it('stops a coding agent at its spending limit, and the proxy refuses its next call', async () => {
    await startWorker();
    let refused = 0;
    // 260,000 input tokens of gpt-6.2-sol cost 52 cents, over a 50-cent budget.
    model.state.usage = { prompt_tokens: 260_000, completion_tokens: 0 };
    const runId = await queueRun(
      async (run, callbacks) => {
        // A call names how much it may write, so its worst case fits in the budget.
        await callModel(run, { model: 'x', max_tokens: 1_000, messages: [] });
        await aborted(callbacks.signal);
        refused = (await callModel(run, { model: 'x', max_tokens: 1_000, messages: [] })).status;
        return { status: 'stopped', summary: 'Stopped.', usage: EMPTY, changedFiles: [] };
      },
      { budget: { maxCostCents: 50, maxMinutes: 30 } },
    );
    const finished = await waitFor(runId, 'run.finished');
    expect(finished.data).toMatchObject({ status: 'stopped', summary: 'Stopped: the run reached its spending limit of $0.50.', usage: { inputTokens: 260_000, costCents: 52 } });
    expect(refused).toBe(403);
    expect(model.calls).toHaveLength(1);
  });

  it("refuses a call whose worst case could pass the budget before it goes out, and stops the run", async () => {
    await startWorker();
    let answer: { status: number; message: string } | undefined;
    const runId = await queueRun(
      async (run, callbacks) => {
        // No max_tokens: it could write 128,000 tokens of gpt-6.2-sol, up to $1.92, over a 50-cent budget.
        const res = await callModel(run);
        answer = { status: res.status, message: ((await res.json()) as { error: { message: string } }).error.message };
        await aborted(callbacks.signal);
        return { status: 'stopped', summary: 'Stopped.', usage: EMPTY, changedFiles: [] };
      },
      { budget: { maxCostCents: 50, maxMinutes: 30 } },
    );
    const finished = await waitFor(runId, 'run.finished');
    expect(answer).toEqual({
      status: 403,
      message: "This model call could cost up to $1.92, more than the $0.50 left of the run's spending limit of $0.50, so Otterflo stopped the run.",
    });
    expect(finished.data).toMatchObject({ status: 'stopped', summary: 'Stopped: the run reached its spending limit of $0.50.', usage: { costCents: 0 } });
    expect(model.calls).toEqual([]);
  });

  it("says in the run's summary what it did not save, and why", async () => {
    await startWorker();
    const saved = await queueRun(async () => ({
      status: 'finished',
      summary: 'Drafted the emails.',
      usage: EMPTY,
      changedFiles: ['/Marketing/Spring launch/emails.md'],
      skipped: [{ path: '/Marketing/Spring launch/video.mp4', reason: 'Larger than 100 MiB.' }],
      deleted: ['/Marketing/Spring launch/old-draft.md'],
    }));
    expect((await waitFor(saved, 'run.finished')).data).toMatchObject({
      status: 'finished',
      summary:
        'Drafted the emails. Not saved: /Marketing/Spring launch/video.mp4 (Larger than 100 MiB). Deleted in the sandbox but kept in the workspace: /Marketing/Spring launch/old-draft.md.',
      changedFiles: ['/Marketing/Spring launch/emails.md'],
    });
    const failed = await queueRun(async () => ({
      status: 'failed',
      summary: 'Drafted the emails.',
      usage: EMPTY,
      changedFiles: [],
      saveError: "The storage service is not reachable. The run's sandbox is kept for an hour, so they can be recovered.",
    }));
    expect((await waitFor(failed, 'run.failed')).data.error).toBe(
      "Drafted the emails. The changed files could not be saved: The storage service is not reachable. The run's sandbox is kept for an hour, so they can be recovered.",
    );
  });

  it('says after the summary that the agent stopped at its limit for one turn, however the run ends', async () => {
    await startWorker();
    const limit = 'The agent stopped at its limit for one turn, so the work may be unfinished.';
    const notSaved = ' Not saved: /Marketing/Spring launch/export.csv (Larger than 100 MiB).';
    const ending = (status: HarnessResult['status']) => async (): Promise<HarnessResult> => ({
      status,
      summary: 'Exported half the data.\n\nThen it ran out of room.',
      usage: EMPTY,
      changedFiles: [],
      skipped: [{ path: '/Marketing/Spring launch/export.csv', reason: 'Larger than 100 MiB.' }],
      notes: [limit],
    });
    const finished = await queueRun(ending('finished'));
    const failed = await queueRun(ending('failed'));
    const stopped = await queueRun(ending('stopped'));
    // A finished run's summary keeps the first paragraph only; the note comes after it.
    expect((await waitFor(finished, 'run.finished')).data).toMatchObject({ status: 'finished', summary: `Exported half the data. ${limit}${notSaved}` });
    expect((await waitFor(failed, 'run.failed')).data.error).toBe(`Exported half the data.\n\nThen it ran out of room. ${limit}${notSaved}`);
    expect((await waitFor(stopped, 'run.finished')).data).toMatchObject({ status: 'stopped', summary: `Stopped before it finished. ${limit}${notSaved}` });
  });

  it("expires an approval nobody answered in time, and tells the agent to carry on", async () => {
    await startWorker();
    let answer: Awaited<ReturnType<HarnessCallbacks['requestApproval']>> | undefined;
    const runId = await queueRun(
      async (_run, callbacks) => {
        answer = await callbacks.requestApproval({ tool: 'shell', title: 'Run npm test', details: 'It runs in the sandbox.', input: { command: 'npm test' } });
        return { status: 'finished', summary: 'Went on without the tests.', usage: EMPTY, changedFiles: [] };
      },
      { approvalTimeoutSeconds: 1 },
    );
    const { data } = await waitFor(runId, 'approval.requested');
    // The card says when it expires.
    expect(Date.parse(data.approval.expiresAt) - Date.parse(data.approval.createdAt)).toBeGreaterThanOrEqual(999);
    await waitFor(runId, 'run.finished');
    expect(answer).toEqual({
      decision: 'deny',
      expired: true,
      message: "Nobody answered the approval for shell within 1 second, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.",
    });
    expect(api.expired).toContain(data.approval.id);
  });

  it("gives each run's sandbox the internet only when its webfetch rule is Allowed and the server allows it", async () => {
    const quick = async () => ({ status: 'finished' as const, summary: 'Done.', usage: EMPTY, changedFiles: [] });
    await startWorker({ SANDBOX_EGRESS: 'true' });
    const open = await queueRun(quick, { rules: { webfetch: 'allowed', '*': 'ask' } });
    const closed = await queueRun(quick, { rules: { webfetch: 'ask', '*': 'ask' } });
    await waitFor(open, 'run.finished');
    await waitFor(closed, 'run.finished');
    expect(seen.get(open)!.network).toBe('egress');
    expect(seen.get(closed)!.network).toBe('internal');
    await stopWorker(workers[0]!);
    // Without SANDBOX_EGRESS, no sandbox gets the internet.
    await startWorker();
    const ceiling = await queueRun(quick, { rules: { webfetch: 'allowed', '*': 'ask' } });
    await waitFor(ceiling, 'run.finished');
    expect(seen.get(ceiling)!.network).toBe('internal');
  });

  it("sends the agent's small-model calls to the fast model, and prices each call by its model", async () => {
    await startWorker();
    const runId = await queueRun(
      async (run) => {
        expect((await callModel(run, { model: run.model.fastId, messages: [] })).status).toBe(200);
        expect((await callModel(run, { model: 'something-else', messages: [] })).status).toBe(200);
        return { status: 'finished', summary: 'Done.', usage: EMPTY, changedFiles: [] };
      },
      { fastModel: { provider: 'openai', id: 'gpt-6-luna' } },
    );
    const finished = await waitFor(runId, 'run.finished');
    expect(seen.get(runId)!.model.fastId).toBe('gpt-6-luna');
    expect(model.calls.map((call) => call.body.model)).toEqual(['gpt-6-luna', 'gpt-6.2-sol']);
    // 0.015 cents for gpt-6-luna and 0.3 for gpt-6.2-sol; both at sol's price would be 0.6.
    expect(finished.data.usage.costCents).toBeGreaterThan(0.3);
    expect(finished.data.usage.costCents).toBeLessThan(0.33);
  });

  it('stops a coding agent when asked, also while it waits for an approval', async () => {
    await startWorker();
    const runId = await queueRun(async (_run, callbacks) => {
      try {
        await callbacks.requestApproval({ tool: 'edit', title: 'Edit emails.md', details: 'It changes the sandbox copy.', input: {} });
      } catch {
        // The wait ends when the run is stopped.
      }
      return { status: 'stopped', summary: 'Stopped.', usage: EMPTY, changedFiles: [] };
    });
    await waitFor(runId, 'approval.requested');
    await control(runId, 'type', 'stop');
    const finished = await waitFor(runId, 'run.finished');
    expect(finished.data).toMatchObject({ status: 'stopped', summary: 'Stopped before it finished.' });
  });

  it("doesn't count the time the MCP server holds a call for an approval", async () => {
    await startWorker();
    // 0.02 minutes: 1.2 seconds of working time.
    const budget = { maxCostCents: 500, maxMinutes: 0.02 };
    const wait = (heldId: string | null) => async (_run: HarnessRun, callbacks: HarnessCallbacks): Promise<HarnessResult> => {
      if (heldId) await control(_run.runId, 'type', 'hold', 'approvalId', heldId);
      await Promise.race([sleep(2_000), aborted(callbacks.signal)]);
      if (heldId) await control(_run.runId, 'type', 'release', 'approvalId', heldId);
      await sleep(200);
      return callbacks.signal.aborted
        ? { status: 'stopped', summary: 'Stopped.', usage: EMPTY, changedFiles: [] }
        : { status: 'finished', summary: 'Saved after the approval.', usage: EMPTY, changedFiles: [] };
    };
    const held = await queueRun(wait(randomUUID()), { budget });
    const timed = await queueRun(wait(null), { budget });
    expect((await waitFor(held, 'run.finished')).data).toMatchObject({ status: 'finished', summary: 'Saved after the approval.' });
    expect((await waitFor(timed, 'run.finished')).data).toMatchObject({ status: 'stopped', summary: 'Stopped: the run reached its time limit of 0.02 minutes.' });
  });

  it('ends a coding agent run with a clear message when its worker stops', async () => {
    const worker = await startWorker();
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    const runId = await queueRun(async (_run, callbacks) => {
      started();
      await aborted(callbacks.signal);
      return { status: 'stopped', summary: 'Stopped.', usage: EMPTY, changedFiles: ['/Marketing/Spring launch/emails.md'] };
    });
    await running;
    await stopWorker(worker);
    const failed = await waitFor(runId, 'run.failed');
    expect(failed.data).toMatchObject({
      error:
        "The agent worker stopped while OpenCode was working on this run. Coding agents can't pick up where they left off yet, so start the run again. The file it changed was saved.",
      changedFiles: ['/Marketing/Spring launch/emails.md'],
    });
  });

  it('leaves coding agents to the Rust runner with CODING_RUNNER=rust, and reports none', async () => {
    await startWorker({ CODING_RUNNER: 'rust' });
    let ran = false;
    const runId = await queueRun(async () => {
      ran = true;
      return { status: 'finished', summary: 'Done.', usage: EMPTY, changedFiles: [] };
    });
    // Wait until the worker has read the run's entry and acknowledged it.
    const [[lastId]] = (await redis.xrevrange('otterflo:runs', '+', '-', 'COUNT', 1)) as [[string, string[]]];
    const deadline = Date.now() + 20_000;
    for (;;) {
      const groups = (await redis.xinfo('GROUPS', 'otterflo:runs')) as string[][];
      const group = groups.map((fields) => Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]]))).find((g) => g.name === 'agents');
      if (group && group['last-delivered-id'] === lastId && Number(group.pending) === 0) break;
      if (Date.now() > deadline) throw new Error('The worker did not read the run');
      await sleep(50);
    }
    expect(api.requests).toContain(runId);
    expect(ran).toBe(false);
    expect(await events(runId)).toEqual([]);
    expect((await redis.hgetall('otterflo:agents:available'))['opencode|agents-coding-test']).toBeUndefined();
  });

  it('tells the API which coding agents it can run, and takes it back when it stops', async () => {
    const worker = await startWorker();
    const report = await redis.hgetall('otterflo:agents:available');
    expect(Number(report['opencode|agents-coding-test'])).toBeGreaterThan(Date.now());
    await stopWorker(worker);
    expect((await redis.hgetall('otterflo:agents:available'))['opencode|agents-coding-test']).toBeUndefined();
  });

  it('fails a run whose model coding agents can not use, before it starts a sandbox', async () => {
    await startWorker();
    let ran = false;
    const runId = await queueRun(
      async () => {
        ran = true;
        return { status: 'finished', summary: '', usage: EMPTY, changedFiles: [] };
      },
      { model: { provider: 'google', id: 'gemini-4-hydrogen', apiKey: 'k', baseUrl: null } },
    );
    expect((await waitFor(runId, 'run.failed')).data.error).toBe(
      "Coding agents can't use Google models on this server yet. Pick an Anthropic, OpenAI, Mistral or OpenAI-compatible model.",
    );
    const anthropic = await queueRun(async () => ({ status: 'finished', summary: '', usage: EMPTY, changedFiles: [] }), {
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: null, baseUrl: null },
    });
    expect((await waitFor(anthropic, 'run.failed')).data.error).toBe('There is no Anthropic key for this workspace. An owner or admin can add Anthropic under model providers.');
    expect(ran).toBe(false);
  });
});

describe('the rules a harness enforces itself', () => {
  it('keeps the sandbox tools and *, leaves the MCP tools to the MCP server, and keeps Off', () => {
    expect(harnessRules({ shell: 'ask', edit: 'allowed', bash: 'off', '*': 'ask', write_file: 'ask', read_file: 'allowed', restore_version: 'off' })).toEqual({
      shell: 'ask',
      edit: 'allowed',
      bash: 'off',
      '*': 'ask',
      'otterflo:restore_version': 'off',
      'otterflo:*': 'allowed',
    });
  });
});
