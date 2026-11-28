// Remote runners end to end (contracts/remote-runners.md). The test plays the runner on a customer's
// machine over HTTP with its token: heartbeats, the work poll, claims, a run's calls with its lease,
// and source replies. The last block starts the real runner in remote mode (`otterflo-runner remote`)
// in the dev stack's runner container, against this API and demo-db, and is skipped, saying why,
// without them.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server, Socket } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript shared with the dev helper.
import { demo, demoRules } from '../../../.docker/demo-db/demo-source.mjs';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// The runner's own model endpoint may be local; this suite adds one at 127.0.0.1.
process.env.ALLOW_PRIVATE_MODEL_ENDPOINTS = 'true';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const LOCAL_MODEL = { provider: 'openai-compatible', id: 'local-model' };
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const COMPOSE = ['compose', '-p', 'otterflo', '-f', new URL('../../../.docker/docker-compose.dev.yml', import.meta.url).pathname];

describe('remote runners (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let peyton: Person;
  let ws: string;
  let otherWs: string;
  let marketing: { id: string; rootId: string };

  /** A call as the runner: its token or a run's lease as the bearer. */
  const call = async (bearer: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (token: string, extra: Json = {}) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.1.0', agents: ['otterflo'], models: ['openai-compatible'], sandbox: true, sources: [], runs: [], ...extra });
  const poll = (token: string, query = 'wait=0') => call(token, 'GET', `/v1/runner/work?${query}`);
  /** A poll's cursor now: later polls with `after` see what comes after it. */
  const cursorOf = async (token: string) => (await poll(token, 'wait=0&runs=0')).body.cursor as string;
  /** Polls from `cursor` until an item matches, moving the cursor on. */
  const next = async (token: string, cursor: { at: string }, match: (item: Json) => boolean): Promise<Json> =>
    eventually(async () => {
      const answer = (await poll(token, `wait=2&runs=0&after=${cursor.at}`)).body;
      cursor.at = answer.cursor;
      return (answer.items as Json[]).find(match);
    }, 20_000);
  const runItems = async (token: string, query = 'wait=0') =>
    ((await poll(token, query)).body.items as Json[]).filter((item) => item.type === 'run').map((item) => item.runId as string);
  const claim = (token: string, runId: string) => call(token, 'POST', `/v1/runner/runs/${runId}/claim`);
  const newRunner = async (name: string, person: Person = alex, workspace = ws) => {
    const created = (await person.agent.post(`/v1/workspaces/${workspace}/runners`).send({ name }).expect(201)).body as Json;
    expect((await heartbeat(created.token)).status).toBe(200);
    return created as Json & { id: string; token: string };
  };
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title }).expect(201)).body.id as string;
  const startOn = (runnerId: string, taskId: string, body: Json = {}) =>
    alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', model: LOCAL_MODEL, where: `runner:${runnerId}`, ...body });
  const queuedRun = async (runnerId: string) => (await startOn(runnerId, await newTask(`Task ${randomUUID().slice(0, 6)}`)).expect(201)).body.id as string;
  const claimed = async (runner: { id: string; token: string }) => {
    const runId = await queuedRun(runner.id);
    const lease = (await claim(runner.token, runId)).body.lease as string;
    return { runId, lease };
  };
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const ended = (runId: string) => eventually(async () => ((await run(runId)).finishedAt ? run(runId) : undefined));
  const sweepRunners = async () => {
    const { RunnerSweepsService } = await import('../src/runners/services/runner-sweeps.service.js');
    return t.app.get(RunnerSweepsService).sweep();
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Northwind')).id;
    casey = await t.signUp('Casey Carter');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    peyton = await t.signUp('Peyton Mills');
    otherWs = (await t.createWorkspace(peyton.agent, 'Fjordline')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
  });

  afterAll(async () => {
    await t?.close();
  });

  it('lets owners and admins add, list, rename and revoke runners, and keeps each token as its hash only', async () => {
    await casey.agent.get(`/v1/workspaces/${ws}/runners`).expect(403);
    await casey.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Mine' }).expect(403);
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Build box' }).expect(201)).body as Json;
    expect(created.token).toMatch(/^ofrn_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ name: 'Build box', workspaceId: ws, tokenStart: created.token.slice(0, 12), status: 'offline', lastSeenAt: null, activeRuns: 0 });
    // Stored as its SHA-256: nothing in the row holds the token.
    const row = (await t.db.query(`SELECT * FROM runners WHERE id = $1`, [created.id])).rows[0];
    expect(row.token_hash).toBe(sha256(created.token));
    expect(JSON.stringify(row)).not.toContain(created.token.slice(5));
    // Shown once: never listed again.
    const listed = (await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body as Json[];
    expect(listed.map((runner) => runner.name)).toEqual(['Build box']);
    expect(JSON.stringify(listed)).not.toContain(created.token);
    await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'BUILD BOX' }).expect(409);
    expect((await alex.agent.patch(`/v1/runners/${created.id}`).send({ name: 'Build server' }).expect(200)).body.name).toBe('Build server');
    await peyton.agent.patch(`/v1/runners/${created.id}`).send({ name: 'Taken' }).expect(404);

    // Its heartbeat says who it is and what it can do; the list shows it online.
    const beat = await heartbeat(created.token, { agents: ['otterflo', 'opencode', 'bad id!'], models: ['anthropic'] });
    expect(beat).toEqual({ status: 200, body: { runner: { id: created.id, name: 'Build server', workspaceId: ws }, heartbeatSeconds: 15 } });
    const online = (await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body[0] as Json;
    expect(online).toMatchObject({ status: 'online', version: '0.1.0', serves: { agents: ['otterflo', 'opencode'], models: ['anthropic'], sandbox: true, sources: [] } });

    // A runner token is no API key, and a made-up one opens nothing.
    expect((await call(created.token, 'GET', `/v1/workspaces/${ws}/runners`)).status).toBe(401);
    expect((await heartbeat(`ofrn_${'A'.repeat(43)}`)).status).toBe(401);
    expect((await call(created.token, 'GET', '/v1/runner/work?wait=0')).status).toBe(200);

    await alex.agent.delete(`/v1/runners/${created.id}`).expect(204);
    expect((await heartbeat(created.token)).status).toBe(401);
    expect((await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body).toEqual([]);
    // The name is free again once the runner is revoked.
    await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Build server' }).expect(201);
  });

  it("sends a run named for a runner to that runner only, never to the server runners' queue, and lets it claim the run once", async () => {
    const mine = await newRunner('Runner A');
    const theirs = await newRunner('Runner B', peyton, otherWs);
    const before = await t.redis.xlen('otterflo:runs');
    const started = (await startOn(mine.id, await newTask('Write the launch FAQ')).expect(201)).body as Json;
    expect(started.sandbox).toEqual({ kind: 'runner', runnerId: mine.id });
    expect(await t.redis.xlen('otterflo:runs')).toBe(before);

    // Another workspace's runner never sees it, and can't claim it; nor can its workspace name this runner.
    expect(await runItems(theirs.token)).toEqual([]);
    expect((await claim(theirs.token, started.id)).status).toBe(404);
    const elsewhere = (await peyton.agent.post(`/v1/workspaces/${otherWs}/tasks`).send({ teamId: (await peyton.agent.get(`/v1/workspaces/${otherWs}/teams`).expect(200)).body[0].id, title: 'Theirs' }).expect(201)).body.id;
    const refused = await peyton.agent.post(`/v1/tasks/${elsewhere}/runs?workspaceId=${otherWs}`).send({ agent: 'otterflo', model: LOCAL_MODEL, where: `runner:${mine.id}` }).expect(400);
    expect(refused.body.error.message).toBe(`There is no runner ${mine.id} in this workspace.`);

    expect(await runItems(mine.token)).toEqual([started.id]);
    // A runner at its concurrency asks without runs.
    expect(await runItems(mine.token, 'wait=0&runs=0')).toEqual([]);
    const first = await claim(mine.token, started.id);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ runId: started.id, lease: expect.stringMatching(/^ofrl_[A-Za-z0-9_-]{43}$/) });
    const lease = (await t.db.query(`SELECT * FROM runner_leases WHERE run_id = $1`, [started.id])).rows[0];
    expect(lease).toMatchObject({ runner_id: mine.id, token_hash: sha256(first.body.lease) });
    expect((await claim(mine.token, started.id)).status).toBe(409);
    expect(await runItems(mine.token)).toEqual([]);
  });

  it("opens a run's calls with its own lease only, and sends it no model key", async () => {
    const runner = await newRunner('Runner C');
    await alex.agent
      .post(`/v1/workspaces/${ws}/model-providers`)
      .send({ provider: 'openai-compatible', label: 'Local', baseUrl: 'http://127.0.0.1:9/v1', models: ['local-model'], apiKey: 'sk-local-only-secret' })
      .expect(201);
    const one = await claimed(runner);
    const two = await claimed(runner);

    const context = await call(one.lease, 'GET', `/v1/runner/runs/${one.runId}/context`);
    expect(context.status).toBe(200);
    expect(context.body.model).toMatchObject({ provider: 'openai-compatible', id: 'local-model', apiKey: null, baseUrl: null, providerId: null, keyUnreadable: false });
    expect(JSON.stringify(context.body)).not.toContain('sk-local-only-secret');
    expect(context.body.mcp).toMatchObject({ url: 'http://api.otterflo.test/v1/runner/mcp', token: expect.stringMatching(/^ofr_/) });
    expect(context.body.storageUrl).toBe(process.env.STORAGE_PUBLIC_URL);

    // A lease opens its own run only; the runner token opens no run; the internal routes take neither.
    expect((await call(one.lease, 'GET', `/v1/runner/runs/${two.runId}/context`)).status).toBe(404);
    expect((await call(runner.token, 'GET', `/v1/runner/runs/${one.runId}/context`)).status).toBe(401);
    expect((await call(one.lease, 'GET', `/internal/runs/${one.runId}/context`)).status).toBe(401);
    expect((await call(one.lease, 'GET', `/v1/runs/${one.runId}`)).status).toBe(401);
    expect((await call(one.lease, 'POST', `/v1/runner/runs/${two.runId}/spend/borrow`, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(404);
    // And a server runner never gets a remote runner's run.
    expect((await call(AGENTS_TOKEN, 'GET', `/internal/runs/${one.runId}/context`)).status).toBe(404);

    // Events go into the run's stream; the API's own types can't come from a runner.
    const events = (body: Json[]) => call(one.lease, 'POST', `/v1/runner/runs/${one.runId}/events`, { events: body });
    expect((await events([{ seq: 1, type: 'run.started', data: {} }])).status).toBe(202);
    await eventually(async () => ((await run(one.runId)).status === 'running' ? true : undefined));
    const forged = await events([{ seq: 2, type: 'approval.resolved', data: { approvalId: randomUUID(), decision: 'allow_once' } }]);
    expect(forged.status).toBe(400);
    expect((await events([{ type: 'message.delta', data: { text: 'No number' } }])).status).toBe(400);

    // Each event is stored once by its number: a repeat is taken and ignored, a clash refused whole.
    const hello = { seq: 2, type: 'message.delta', data: { text: 'Hello' } };
    expect(await events([hello])).toEqual({ status: 202, body: { accepted: 1, duplicates: 0, lastSeq: 2 } });
    expect(await events([hello])).toEqual({ status: 202, body: { accepted: 0, duplicates: 1, lastSeq: 2 } });
    expect(await events([hello, { seq: 3, type: 'message.delta', data: { text: ' there' } }])).toEqual({
      status: 202,
      body: { accepted: 1, duplicates: 1, lastSeq: 3 },
    });
    const clash = await events([{ seq: 4, type: 'message.delta', data: { text: '!' } }, { seq: 5, type: 'message.delta', data: { text: '?' } }]);
    expect(clash.status).toBe(202);
    const refused = await events([{ seq: 5, type: 'message.delta', data: { text: 'Another' } }, { seq: 6, type: 'message.delta', data: { text: 'x' } }]);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: 'conflict', reason: 'seq', seq: 5, lastSeq: 5 });
    // A new number at or below the last is refused too: a restarted runner goes on after lastSeq.
    expect((await events([{ seq: 1, type: 'message.delta', data: { text: 'Restarted' } }])).body.error).toMatchObject({ reason: 'seq', lastSeq: 5 });
    const deltas = async () =>
      (await t.db.query(`SELECT data->>'text' AS text FROM run_events WHERE run_id = $1 AND type = 'message.delta' ORDER BY seq`, [one.runId])).rows.map(
        (row) => row.text as string,
      );
    expect(await eventually(async () => ((await deltas()).length === 4 ? deltas() : undefined))).toEqual(['Hello', ' there', '!', '?']);

    // The MCP relay: the run's token with its own lease, and nowhere else.
    const mcp = async (path: string, headers: Record<string, string>) => {
      const res = await fetch(`${t.url}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${context.body.mcp.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'remote-e2e', version: '1' } } }),
      });
      return res.status;
    };
    expect(await mcp('/v1/runner/mcp', { 'otterflo-run-lease': one.lease })).toBe(200);
    expect(await mcp('/v1/runner/mcp', {})).toBe(403);
    expect(await mcp('/v1/runner/mcp', { 'otterflo-run-lease': two.lease })).toBe(403);
    expect(await mcp('/mcp', { 'otterflo-run-lease': one.lease })).toBe(403);

    // A stop reaches the runner through its work poll.
    const cursor = { at: await cursorOf(runner.token) };
    await alex.agent.post(`/v1/runs/${one.runId}/stop`).expect(202);
    const stop = await next(runner.token, cursor, (item) => item.type === 'control' && item.control.runId === one.runId);
    expect(stop.control).toEqual({ runId: one.runId, type: 'stop' });
    const finished = { status: 'stopped', summary: 'Stopped by Alex Morgan.', usage: { inputTokens: 10, outputTokens: 5, costCents: 0.5 }, changedFiles: ['/General/secret.md'] };
    expect((await events([{ seq: 6, type: 'run.finished', data: finished }])).status).toBe(202);
    const done = await ended(one.runId);
    expect(done).toMatchObject({ status: 'stopped', usage: { inputTokens: 10, outputTokens: 5, costCents: 0.5 }, changedFiles: [] });
    expect((await events([{ seq: 7, type: 'message.delta', data: { text: 'late' } }])).status).toBe(409);
    expect((await call(one.lease, 'POST', `/v1/runner/runs/${one.runId}/storage-token`)).status).toBe(409);
  });

  it('caps what one runner may do in a minute', { timeout: 90_000 }, async () => {
    const runner = await newRunner('Runner R');
    // Counts are by the minute: start well inside one.
    const into = Date.now() % 60_000;
    if (into > 50_000) await new Promise((resolve) => setTimeout(resolve, 60_000 - into + 200));
    // 30 heartbeats a minute pass (newRunner's first may count in this minute too), then 429.
    const answers: Array<{ status: number; body: Json }> = [];
    for (let i = 0; i < 31; i += 1) answers.push(await heartbeat(runner.token));
    expect(answers.filter((answer) => answer.status === 200).length).toBeGreaterThanOrEqual(29);
    const limited = answers.at(-1)!;
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    // Each kind of call has its own count, and each runner its own.
    expect((await poll(runner.token)).status).toBe(200);
    expect((await heartbeat((await newRunner('Runner R2')).token)).status).toBe(200);
  });

  it("refuses runs a runner has no image or key for, and runs that need the deployment's included models", async () => {
    const runner = await newRunner('Runner D');
    const message = async (body: Json) => (await startOn(runner.id, await newTask('Refused'), body).expect(400)).body.error.message as string;
    expect(await message({ model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } })).toBe(
      "claude-sonnet-5-5 is one of this deployment's included models, which run only on its own runners. Pick a model the runner Runner D has a key for (OpenAI-compatible).",
    );
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-local-only' }).expect(201);
    expect(await message({ model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } })).toBe(
      "The runner Runner D has no Anthropic key. Add it to the runner's settings, or pick a model it has a key for (OpenAI-compatible).",
    );
    expect(await message({ agent: 'opencode' })).toBe("OpenCode can't run on the runner Runner D: its image isn't on that machine.");
    const silent = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Never started' }).expect(201)).body;
    expect((await startOn(silent.id, await newTask('Too early')).expect(400)).body.error.message).toBe(
      "The runner Never started hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first.",
    );
    await alex.agent.post(`/v1/tasks/${await newTask('Bad where')}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', where: 'runner:nope' }).expect(400);

    // A chat message's run can go to the runner too.
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Remote chat' }).expect(201)).body.id;
    const sent = (await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hello', agent: { id: 'otterflo', model: LOCAL_MODEL, where: `runner:${runner.id}` } }).expect(201)).body;
    expect((await run(sent.runId)).sandbox).toEqual({ kind: 'runner', runnerId: runner.id });
    expect(await runItems(runner.token)).toContain(sent.runId);
    await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Again', agent: { id: 'otterflo', where: 'docker' } }).expect(400);
  });

  it('lets only owners and admins send runs to a runner: task runs, chat messages and routines, at save and at firing', async () => {
    const ONLY_ADMINS = 'Only owners and admins can send runs to a runner.';
    const runner = await newRunner('Runner Admins');
    const emerson = await t.signUp('Emerson Dean');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, emerson.userId]);
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.name === 'General')!;
    const generalTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title }).expect(201)).body.id as string;
    const toRunner = { agent: 'otterflo', model: LOCAL_MODEL, where: `runner:${runner.id}` };

    // A member's task run: 403, the same for a runner that doesn't exist, so it tells nothing about runners.
    const task = await generalTask('Member on a runner');
    const refused = await casey.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send(toRunner).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'forbidden', message: ONLY_ADMINS });
    const unknown = await casey.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ ...toRunner, where: `runner:${randomUUID()}` }).expect(403);
    expect(unknown.body.error.message).toBe(ONLY_ADMINS);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1 AND task_id = $2`, [ws, task])).rows[0].n).toBe(0);
    // An admin's goes to the runner, as an owner's does.
    const byAdmin = (await emerson.agent.post(`/v1/tasks/${await generalTask('Admin on a runner')}/runs?workspaceId=${ws}`).send(toRunner).expect(201)).body as Json;
    expect(byAdmin.sandbox).toEqual({ kind: 'runner', runnerId: runner.id });

    // A member's chat message: 403, and the message isn't kept.
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Member chat' }).expect(201)).body.id as string;
    const message = await casey.agent
      .post(`/v1/chats/${chat}/messages`)
      .send({ content: 'Run this on the runner', agent: { id: 'otterflo', model: LOCAL_MODEL, where: `runner:${runner.id}` } })
      .expect(403);
    expect(message.body.error.message).toBe(ONLY_ADMINS);
    expect((await casey.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body).toEqual([]);

    // A member's routine can't be saved with a runner; an admin's can.
    const routine = (agentWhere: string) => ({
      name: `On a runner ${randomUUID().slice(0, 6)}`,
      folder: { teamId: general.id },
      instruction: 'Write the daily brief.',
      agent: { id: 'otterflo', model: LOCAL_MODEL, where: agentWhere },
      action: { kind: 'chat' },
      triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
    });
    const memberRoutine = await casey.agent.post(`/v1/workspaces/${ws}/routines`).send(routine(`runner:${runner.id}`)).expect(403);
    expect(memberRoutine.body.error.message).toBe(ONLY_ADMINS);
    const onRunner = (await emerson.agent.post(`/v1/workspaces/${ws}/routines`).send(routine(`runner:${runner.id}`)).expect(201)).body as Json;
    expect(onRunner.agent.where).toBe(`runner:${runner.id}`);

    // Its owner made a member: each firing checks the owner's role now, and fails to start.
    await t.db.query(`UPDATE workspace_members SET role = 'member' WHERE workspace_id = $1 AND user_id = $2`, [ws, emerson.userId]);
    const fired = (await emerson.agent.post(`/v1/routines/${onRunner.id}/run`).expect(202)).body as Json;
    expect(fired).toMatchObject({ status: 'failed_to_start', error: ONLY_ADMINS, run: null });
    // Changing its agent keeps the runner, so it is refused too, until it goes back to Otterflo's runners.
    await emerson.agent.patch(`/v1/routines/${onRunner.id}`).send({ agent: { id: 'otterflo', model: LOCAL_MODEL } }).expect(403);
    const back = (await emerson.agent.patch(`/v1/routines/${onRunner.id}`).send({ agent: { id: 'otterflo', model: LOCAL_MODEL, where: null } }).expect(200)).body as Json;
    expect(back.agent.where).toBeNull();
  });

  it('ends runs that wait for an offline runner, and runs a restarted runner lost', async () => {
    const offline = await newRunner('Runner E');
    const waiting = await queuedRun(offline.id);
    const working = await claimed(offline);
    await t.db.query(`UPDATE runs SET created_at = now() - interval '11 minutes' WHERE id = $1`, [waiting]);
    await t.db.query(`UPDATE runners SET last_seen_at = now() - interval '12 minutes' WHERE id = $1`, [offline.id]);
    const swept = await sweepRunners();
    expect(swept).toEqual(expect.arrayContaining([waiting, working.runId]));
    expect(await ended(waiting)).toMatchObject({ status: 'failed', error: 'The runner Runner E is offline.' });
    expect(await ended(working.runId)).toMatchObject({ status: 'failed', error: 'The runner Runner E is offline.' });

    // Online but busy: the queued run ends saying so.
    const busy = await newRunner('Runner F');
    const unclaimed = await queuedRun(busy.id);
    await t.db.query(`UPDATE runs SET created_at = now() - interval '11 minutes' WHERE id = $1`, [unclaimed]);
    await sweepRunners();
    expect(await ended(unclaimed)).toMatchObject({ error: "The runner Runner F didn't pick up this run within 10 minutes." });

    // A heartbeat that no longer lists a run it claimed (a restart without its record) ends it.
    const kept = await claimed(busy);
    const lost = await claimed(busy);
    await t.db.query(`UPDATE runs SET claimed_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])`, [[kept.runId, lost.runId]]);
    expect((await heartbeat(busy.token, { runs: [kept.runId] })).status).toBe(200);
    expect(await ended(lost.runId)).toMatchObject({ status: 'failed', error: 'The runner Runner F restarted or lost this run. Start the run again.' });
    expect((await run(kept.runId)).finishedAt).toBeNull();
  });

  it('revoking a runner ends its runs, its leases and its channel', async () => {
    const runner = await newRunner('Runner G');
    const waiting = await queuedRun(runner.id);
    const working = await claimed(runner);
    const polling = poll(runner.token, 'wait=20&runs=0');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const startedAt = Date.now();
    await alex.agent.delete(`/v1/runners/${runner.id}`).expect(204);
    expect((await polling).status).toBe(401);
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    for (const runId of [waiting, working.runId]) {
      expect(await ended(runId)).toMatchObject({ status: 'failed', error: 'The runner Runner G was removed, so this run ended.' });
    }
    expect((await call(working.lease, 'GET', `/v1/runner/runs/${working.runId}/context`)).status).toBe(401);
    expect((await heartbeat(runner.token)).status).toBe(401);
  });

  it('serves a source from a runner: the API keeps no connection, sends the asker’s levels, and fails clearly while the runner is offline', async () => {
    const runner = await newRunner('Runner S');
    const both = await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/databases`)
      .send({ name: 'Both', kind: 'postgres', teamId: marketing.id, runnerId: runner.id, connection: { host: 'db', database: 'x', user: 'y' } });
    expect(both.status).toBe(400);
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/databases`).send({ name: 'Warehouse replica', kind: 'postgres', teamId: marketing.id, runnerId: runner.id }).expect(201))
      .body as Json;
    expect(created).toMatchObject({ connection: null, runner: { id: runner.id, name: 'Runner S', status: 'online' }, status: 'untested' });
    const row = (await t.db.query(`SELECT connection, password_sealed, runner_id FROM sources WHERE id = $1`, [created.id])).rows[0];
    expect(row).toEqual({ connection: null, password_sealed: null, runner_id: runner.id });
    const serverRequests = await t.redis.xlen('otterflo:source-requests');

    /** Answers the next source request in the runner's channel. */
    const cursor = { at: await cursorOf(runner.token) };
    const answer = async (reply: (request: Json) => Json) => {
      const item = await next(runner.token, cursor, (found) => found.type === 'source');
      const request = item.request as Json;
      expect(request.source).not.toHaveProperty('connection');
      expect(request.source.id).toBe(created.id);
      expect((await call(runner.token, 'POST', `/v1/runner/source-requests/${request.id}/reply`, reply(request))).status).toBe(204);
      // Once: a second reply finds nothing waiting.
      expect((await call(runner.token, 'POST', `/v1/runner/source-requests/${request.id}/reply`, { ok: true, result: {} })).status).toBe(404);
      return request;
    };
    const check = {
      serverVersion: '18.1',
      user: 'otterflo_reader',
      transactionReadOnly: true,
      superuser: false,
      replication: false,
      bypassRls: false,
      createDb: false,
      createRole: false,
      writable: { count: 0, tables: [] },
      create: { database: false, schemas: [] },
      roles: [],
    };
    const catalog = {
      truncated: false,
      tables: [
        {
          schema: 'public',
          name: 'contacts',
          kind: 'table',
          rows: 2,
          columns: [
            { name: 'id', type: 'int4', nullable: false, primaryKey: true },
            { name: 'email', type: 'text', nullable: true, primaryKey: false },
            { name: 'phone', type: 'text', nullable: true, primaryKey: false },
          ],
        },
      ],
    };
    // Sent now (supertest sends on then), answered by the runner below.
    const tested = alex.agent.post(`/v1/plugins/databases/${created.id}/test`).then((res) => res);
    await answer((request) => {
      expect(request.op).toBe('test');
      return { ok: true, result: check };
    });
    await answer((request) => {
      expect(request.op).toBe('introspect');
      return { ok: true, result: catalog };
    });
    const testedRes = await tested;
    expect(testedRes.status).toBe(200);
    expect(testedRes.body.check).toMatchObject({ status: 'ready', tables: 1 });

    // Alex is in Marketing, the Support audience: email masked, phone left without a rule (hidden).
    const [support] = (await alex.agent.put(`/v1/plugins/databases/${created.id}/audiences`).send({ audiences: [{ name: 'Support', teamIds: [marketing.id] }] }).expect(200)).body as Json[];
    await alex.agent
      .patch(`/v1/plugins/databases/${created.id}/rules`)
      .send({ columns: [{ schema: 'public', table: 'contacts', column: 'id', default: 'visible', audiences: { [support.id]: 'visible' } }, { schema: 'public', table: 'contacts', column: 'email', audiences: { [support.id]: 'masked' }, mask: 'email' }] })
      .expect(200);
    const queried = alex.agent.post(`/v1/plugins/databases/${created.id}/query`).send({ sql: 'SELECT id, email FROM contacts' }).then((res) => res);
    const queryRequest = await answer(() => ({
      ok: true,
      result: { columns: [{ name: 'id', type: 'int4', masked: false }, { name: 'email', type: 'text', masked: true }], rows: [[1, 'a•••@example.com']], rowCount: 1, truncated: false, elapsedMs: 3 },
    }));
    // The asker's levels come from the API: the masked column with its mask, the hidden one left out.
    expect(queryRequest.query).toMatchObject({
      sql: 'SELECT id, email FROM contacts',
      audience: { id: support.id, name: 'Support', dbRole: null },
      tables: [{ schema: 'public', table: 'contacts', columns: { id: { access: 'visible' }, email: { access: 'masked', mask: 'email' } } }],
    });
    expect(queryRequest.query.tables[0].columns).not.toHaveProperty('phone');
    const answered = await queried;
    expect(answered.status).toBe(200);
    expect(answered.body).toMatchObject({ rows: [[1, 'a•••@example.com']], audience: { name: 'Support' } });
    // A server runner never saw any of it.
    expect(await t.redis.xlen('otterflo:source-requests')).toBe(serverRequests);

    // A runner may answer only what it was sent.
    const stranger = await newRunner('Runner T');
    expect((await call(stranger.token, 'POST', `/v1/runner/source-requests/${randomUUID()}/reply`, { ok: true, result: {} })).status).toBe(404);

    await t.db.query(`UPDATE runners SET last_seen_at = now() - interval '2 minutes' WHERE id = $1`, [runner.id]);
    const offline = await alex.agent.post(`/v1/plugins/databases/${created.id}/query`).send({ sql: 'SELECT id FROM contacts' }).expect(503);
    expect(offline.body.error.message).toBe("The runner Runner S is offline, so Warehouse replica can't be read.");
  });

  describe('with the runner in remote mode', () => {
    let child: ChildProcess | null = null;
    let forwarder: Server | null = null;
    let skip: string | null = null;
    let runner: Json;
    let sourceId: string;
    let support: Json;

    /** The API on all interfaces, so the runner container reaches it as host.docker.internal. */
    const forward = async (port: number): Promise<number> => {
      forwarder = createServer((client) => {
        const upstream = new Socket();
        upstream.connect(port, '127.0.0.1', () => {
          client.pipe(upstream);
          upstream.pipe(client);
        });
        upstream.on('error', () => client.destroy());
        client.on('error', () => upstream.destroy());
      });
      await new Promise<void>((resolve) => forwarder!.listen(0, '0.0.0.0', resolve));
      return (forwarder.address() as { port: number }).port;
    };

    beforeAll(async () => {
      const ready = spawnSync('docker', [...COMPOSE, 'exec', '-T', 'demo-db', 'pg_isready', '-U', 'demo_admin', '-d', 'larkspur'], { encoding: 'utf8' });
      if (ready.status !== 0) {
        skip = 'demo-db is not running (docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d demo-db)';
        return;
      }
      const binary = spawnSync('docker', [...COMPOSE, 'exec', '-T', 'runner', 'sh', '-c', '/repo/target/debug/otterflo-runner remote 2>&1 | head -3'], { encoding: 'utf8' });
      if (!/OTTERFLO_API_URL|OTTERFLO_RUNNER_TOKEN/.test(binary.stdout ?? '')) {
        skip = `the runner container's otterflo-runner has no remote mode yet (is it rebuilt?): ${(binary.stdout ?? binary.stderr ?? '').trim().slice(0, 200)}`;
        return;
      }
      runner = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Larkspur office' }).expect(201)).body;
      const source = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/databases`).send({ name: demo.name, kind: 'postgres', teamId: marketing.id, runnerId: runner.id, schemas: demo.schemas }).expect(201)).body;
      sourceId = source.id;
      const dir = `/tmp/otterflo-remote-e2e-${randomUUID().slice(0, 8)}`;
      // Its settings live on the runner's machine only.
      const settings = JSON.stringify({ sources: { [sourceId]: { ...demo.connection } } });
      const wrote = spawnSync('docker', [...COMPOSE, 'exec', '-T', 'runner', 'sh', '-c', `mkdir -p ${dir} && cat > ${dir}/sources.json`], { input: settings, encoding: 'utf8' });
      if (wrote.status !== 0) {
        skip = `could not write the runner's sources file: ${wrote.stderr}`;
        return;
      }
      const port = await forward(Number(new URL(t.url).port));
      child = spawn(
        'docker',
        [
          ...COMPOSE,
          'exec',
          '-T',
          '-e', `OTTERFLO_API_URL=http://host.docker.internal:${port}`,
          '-e', `OTTERFLO_RUNNER_TOKEN=${runner.token}`,
          '-e', `RUNNER_DATA_DIR=${dir}`,
          '-e', 'MODEL_PROXY_HOST=127.0.0.1',
          '-e', 'MODEL_PROXY_PORT=0',
          '-e', 'MODEL_PROXY_URL=http://127.0.0.1:4399',
          '-e', 'DOCKER_HOST=tcp://127.0.0.1:9',
          '-e', 'RUST_LOG=warn',
          '-e', 'AGENTS_SERVICE_TOKEN=',
          '-e', 'REDIS_URL=',
          'runner',
          '/repo/target/debug/otterflo-runner',
          'remote',
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      );
      let output = '';
      child.stdout!.on('data', (chunk: Buffer) => (output += chunk.toString()));
      child.stderr!.on('data', (chunk: Buffer) => (output += chunk.toString()));
      const online = await eventually(async () => {
        const listed = (await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body as Json[];
        const found = listed.find((entry) => entry.id === runner.id);
        return found?.status === 'online' && found.serves.sources.length ? true : undefined;
      }, 60_000).catch(() => false);
      if (!online) skip = `the runner in remote mode didn't come online: ${output.trim().slice(-300)}`;
    }, 120_000);

    afterAll(async () => {
      child?.kill();
      spawnSync('docker', [...COMPOSE, 'exec', '-T', 'runner', 'pkill', '-f', 'otterflo-runner remote'], { encoding: 'utf8' });
      forwarder?.close();
    });

    it('serves demo-db through its channel with both masking layers, from settings only it has', async (context) => {
      if (skip) {
        console.warn(`Skipping the remote runner with demo-db: ${skip}`);
        context.skip();
      }
      const audiences = (
        await alex.agent
          .put(`/v1/plugins/databases/${sourceId}/audiences`)
          .send({ audiences: [{ name: 'Support', teamIds: [marketing.id], dbRole: 'otterflo_support' }, { name: 'Finance', teamIds: [], dbRole: 'otterflo_finance' }] })
          .expect(200)
      ).body as Json[];
      support = audiences[0]!;
      await alex.agent.patch(`/v1/plugins/databases/${sourceId}`).send({ enforcement: demo.enforcement, defaultDbRole: demo.defaultDbRole }).expect(200);
      const tested = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200)).body as Json;
      expect(tested.check.tables).toBe(6);
      await alex.agent.patch(`/v1/plugins/databases/${sourceId}/rules`).send({ columns: demoRules(Object.fromEntries(audiences.map((a) => [a.name, a.id]))) }).expect(200);
      expect((await alex.agent.post(`/v1/plugins/databases/${sourceId}/test`).expect(200)).body.check.status).toBe('ready');
      // Alex is Support: emails visible to Support in demo-db's rules; a hidden column doesn't exist for her.
      const sql = 'SELECT id, first_name, email FROM contacts ORDER BY id LIMIT 1';
      const rows = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/query`).send({ sql }).expect(200)).body as Json;
      expect(rows.audience).toEqual({ id: support.id, name: 'Support' });
      expect(rows.rows).toEqual([[1, 'Ash', 'ash.holloway@quillfeathersystems.example']]);
      // Into Finance's audience by team: the same query comes back masked.
      const finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
      await alex.agent
        .put(`/v1/plugins/databases/${sourceId}/audiences`)
        .send({ audiences: [{ id: audiences[1]!.id, name: 'Finance', teamIds: [finance.id, marketing.id], dbRole: 'otterflo_finance' }, { id: support.id, name: 'Support', teamIds: [marketing.id], dbRole: 'otterflo_support' }] })
        .expect(200);
      const masked = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/query`).send({ sql }).expect(200)).body as Json;
      expect(masked.audience.name).toBe('Finance');
      expect(masked.rows).toEqual([[1, 'A•••', 'a•••@quillfeathersystems.example']]);
      const refused = (await alex.agent.post(`/v1/plugins/databases/${sourceId}/query`).send({ sql: "SELECT id FROM contacts WHERE email LIKE 'a%'" }).expect(400)).body.error;
      expect(refused.details).toEqual({ reason: 'check' });
    }, 120_000);
  });
});
