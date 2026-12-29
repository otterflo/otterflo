// A person's own Mac end to end (contracts/remote-runners.md, "A person's Mac"; W119 and D19). The
// test plays the Otterflo app on a Mac over HTTP with its personal runner token: only its person's
// own task and chat runs reach it, never a routine's and never anyone else's; its runs charge no
// money; they wait for an asleep Mac up to a day; and "Finish in Otterflo cloud" carries one on.
// Antigravity (2026-11-28, stream AG) takes only chats the person types, and never finishes in the cloud.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const AVAILABLE = 'otterflo:agents:available';
const ONLY_YOUR_OWN_MAC = 'You can send work only to your own Mac.';
const ROUTINES_NEVER = "Routines never run on someone's Mac. They run in Otterflo cloud or on one of the workspace's runners.";
const NOT_BY_KEYS = 'Only you can send work to your Mac, from Otterflo itself: not with an API key, and not from an agent.';
const ONLY_TYPED_CHATS = 'Antigravity runs on your Mac only for chats you type yourself.';
const CLAUDE = { version: '2.1.323', plan: 'max', email: 'casey@acme.example' };

describe("a person's Mac (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let ws: string;
  let engineering: { id: string };

  /** A call as the Mac: its token or a run's lease as the bearer. */
  const call = async (bearer: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  /** The heartbeat the Otterflo app sends from a Mac with Claude Code. */
  const heartbeat = (token: string, extra: Json = {}) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: CLAUDE, ...extra });
  const runItems = async (token: string) =>
    ((await call(token, 'GET', '/v1/runner/work?wait=0')).body.items as Json[]).filter((item) => item.type === 'run').map((item) => item.runId as string);
  const newMac = async (person: Person, name: string) => {
    const created = (await person.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name }).expect(201)).body as Json;
    expect((await heartbeat(created.token)).status).toBe(200);
    return created as Json & { id: string; token: string };
  };
  const newTask = async (person: Person, title: string) =>
    (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const startOnMac = (person: Person, taskId: string, macId: string, body: Json = {}) =>
    person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${macId}`, ...body });
  const run = async (runId: string, person: Person = casey) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const ended = (runId: string, person: Person = casey) => eventually(async () => ((await run(runId, person)).finishedAt ? run(runId, person) : undefined));
  const sweepRunners = async () => {
    const { RunnerSweepsService } = await import('../src/runners/services/runner-sweeps.service.js');
    return t.app.get(RunnerSweepsService).sweep();
  };
  const apiKey = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await t.signUp('Casey Carter');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: casey.userId }).expect(204);
    // Otterflo cloud can't run Claude Code until a test says so.
    await t.redis.del(AVAILABLE);
  });

  afterAll(async () => {
    await t?.redis.del(AVAILABLE);
    await t?.close();
  });

  it("lets every member add, list, change and turn off their own Macs, and nobody else's", async () => {
    // A member makes one: any member may, with a session, never with an API key.
    const created = (await casey.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Casey's MacBook Pro" }).expect(201)).body as Json;
    expect(created.token).toMatch(/^ofrn_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({
      name: "Casey's MacBook Pro",
      status: 'offline',
      person: { userId: casey.userId, name: 'Casey Carter' },
      whenAway: 'ask',
      claudeCode: null,
    });
    const key = await apiKey(casey);
    expect((await call(key, 'GET', `/v1/workspaces/${ws}/runners/mine`)).status).toBe(403);
    expect((await call(key, 'POST', `/v1/workspaces/${ws}/runners/mine`, { name: 'Keyed' })).body.error.message).toBe(
      'Turn on Run my tasks on this Mac in the Otterflo app on that Mac.',
    );

    // Its heartbeat keeps Claude Code's version, plan and email, and nothing a Mac doesn't run.
    const beat = await heartbeat(created.token, { agents: ['claude-code', 'opencode'], models: ['anthropic'], sandbox: true, sources: [randomUUID()] });
    expect(beat.body.runner).toEqual({ id: created.id, name: "Casey's MacBook Pro", workspaceId: ws });
    const listed = (await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ status: 'online', serves: { agents: ['claude-code'], models: [], sandbox: false, sources: [] }, claudeCode: CLAUDE });
    expect(JSON.stringify(listed)).not.toContain(created.token);

    // Owners and admins don't see it, and can't change or turn it off.
    expect((await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body).toEqual([]);
    expect((await alex.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body).toEqual([]);
    await alex.agent.patch(`/v1/runners/${created.id}`).send({ name: 'Mine now' }).expect(404);
    await alex.agent.delete(`/v1/runners/${created.id}`).expect(404);
    // Workspace runners and Macs have names of their own.
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: "Casey's MacBook Pro" }).expect(201)).body as Json;
    expect(shop.person).toBeNull();
    await alex.agent.patch(`/v1/runners/${shop.id}`).send({ whenAway: 'wait' }).expect(400);

    // Its person sets "If this Mac sleeps", and names are unique among their Macs.
    expect((await casey.agent.patch(`/v1/runners/${created.id}`).send({ whenAway: 'wait' }).expect(200)).body.whenAway).toBe('wait');
    await casey.agent.patch(`/v1/runners/${created.id}`).send({ whenAway: 'sometimes' }).expect(400);
    const other = await newMac(casey, "Casey's Mac mini");
    await casey.agent.patch(`/v1/runners/${other.id}`).send({ name: "CASEY'S MACBOOK PRO" }).expect(409);

    // The Mac set up again with the same name replaces the old token.
    const again = (await casey.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "casey's macbook pro" }).expect(201)).body as Json;
    expect((await heartbeat(created.token)).status).toBe(401);
    expect((await heartbeat(again.token)).status).toBe(200);
    expect(((await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).map((mac) => mac.id).sort()).toEqual([again.id, other.id].sort());

    // Turning it off: the token stops working.
    await casey.agent.delete(`/v1/runners/${other.id}`).expect(204);
    expect((await heartbeat(other.token)).status).toBe(401);
    await casey.agent.delete(`/v1/runners/${again.id}`).expect(204);
    await alex.agent.delete(`/v1/runners/${shop.id}`).expect(204);
  });

  it("sends only its person's own task and chat runs to a Mac, with no money and the relay for MCP", async () => {
    const mac = await newMac(casey, "Casey's Mac");
    const alexMac = await newMac(alex, "Alex's Mac");
    const before = await t.redis.xlen('otterflo:runs');
    const task = await newTask(casey, 'Speed up product search');
    const started = (await startOnMac(casey, task, mac.id, { model: { provider: 'openai', id: 'gpt-6' } }).expect(201)).body as Json;
    expect(started).toMatchObject({
      kind: 'task',
      sandbox: { kind: 'mac', runnerId: mac.id, name: "Casey's Mac" },
      model: { provider: 'anthropic', id: 'default' },
      agent: { id: 'claude-code' },
    });
    // Never on the server runners' queue; only this Mac's poll lists it.
    expect(await t.redis.xlen('otterflo:runs')).toBe(before);
    expect(await runItems(mac.token)).toContain(started.id);
    expect(await runItems(alexMac.token)).not.toContain(started.id);
    // It charges nothing.
    const spend = (await t.db.query(`SELECT money FROM run_spend WHERE run_id = $1`, [started.id])).rows[0];
    expect(spend?.money ?? false).toBe(false);

    // The Mac claims it and reads its context: no key, no secrets, no repos, no money, the relay for MCP.
    const claim = await call(mac.token, 'POST', `/v1/runner/runs/${started.id}/claim`);
    expect(claim.status).toBe(200);
    const lease = claim.body.lease as string;
    const context = (await call(lease, 'GET', `/v1/runner/runs/${started.id}/context`)).body;
    expect(context.model).toMatchObject({ provider: 'anthropic', id: 'default', apiKey: null, baseUrl: null, providerId: null });
    expect(context).toMatchObject({ spend: null, secrets: [], repos: [], session: null, folder: '/Engineering' });
    expect(context.mcp.url).toMatch(/\/v1\/runner\/mcp$/);
    expect(context.mcp.token).toMatch(/^ofr_/);
    // Others read a task: what only reads in Casey's own connectors asks once per connector.
    expect(context.connectorReads).toBe('ask');

    // Its usage is the person's plan: tokens as reported, never money. Its agent's thinking, plan
    // and the paths its steps work on come too.
    const events = [
      { seq: 1, type: 'run.started', data: {} },
      { seq: 2, type: 'message.delta', data: { text: 'Done.' } },
      { seq: 3, type: 'thought.delta', data: { text: 'The search page first.' } },
      { seq: 4, type: 'plan.updated', data: { entries: [{ content: 'Fix search.md', status: 'completed' }] } },
      { seq: 5, type: 'step.started', data: { stepId: 't1', tool: { name: 'edit', server: 'sandbox' }, title: 'Edit search.md', paths: ['/Engineering/search.md'] } },
      { seq: 6, type: 'step.finished', data: { stepId: 't1', status: 'ok', summary: 'Done', paths: ['/Engineering/search.md'] } },
      {
        seq: 7,
        type: 'run.finished',
        data: { status: 'finished', summary: 'Done.', usage: { inputTokens: 1200, outputTokens: 300, costCents: 412 }, changedFiles: ['/Engineering/search.md'], conflicts: [] },
      },
    ];
    expect((await call(lease, 'POST', `/v1/runner/runs/${started.id}/events`, { events })).status).toBe(202);
    expect(await ended(started.id)).toMatchObject({ status: 'finished', usage: { inputTokens: 1200, outputTokens: 300, costCents: 0 }, changedFiles: ['/Engineering/search.md'] });
    const stored = (await t.db.query(`SELECT type, data FROM run_events WHERE run_id = $1 AND seq BETWEEN 3 AND 6 ORDER BY seq`, [started.id])).rows;
    expect(stored).toEqual([
      { type: 'thought.delta', data: { text: 'The search page first.' } },
      { type: 'plan.updated', data: { entries: [{ content: 'Fix search.md', status: 'completed' }] } },
      { type: 'step.started', data: { stepId: 't1', tool: { name: 'edit', server: 'sandbox' }, title: 'Edit search.md', paths: ['/Engineering/search.md'] } },
      { type: 'step.finished', data: { stepId: 't1', status: 'ok', summary: 'Done', paths: ['/Engineering/search.md'] } },
    ]);

    // A chat message's run goes there too, and the chat keeps the agent, not where.
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Flaky tests' }).expect(201)).body.id as string;
    const sent = (
      await casey.agent
        .post(`/v1/chats/${chat}/messages`)
        .send({ content: 'Find why checkout tests flake and fix it', agent: { id: 'claude-code', where: `mac:${mac.id}` } })
        .expect(201)
    ).body as Json;
    expect((await run(sent.runId)).sandbox).toEqual({ kind: 'mac', runnerId: mac.id, name: "Casey's Mac", plan: 'Your Claude plan' });
    expect(await runItems(mac.token)).toContain(sent.runId);
    await casey.agent.post(`/v1/runs/${sent.runId}/stop`).expect(202);
  });

  it("refuses routines, other people's Macs, API keys, agents a Mac doesn't run, and Macs not ready", async () => {
    const mac = await newMac(casey, "Casey's Air");
    const task = await newTask(casey, 'Refusals');
    const refused = async (person: Person, body: Json, status: number) => (await startOnMac(person, task, mac.id, body).expect(status)).body.error.message as string;

    // Someone else's Mac, even an owner's start, and ids that aren't a Mac of theirs: 403, saying nothing more.
    expect(await refused(alex, {}, 403)).toBe(ONLY_YOUR_OWN_MAC);
    expect((await startOnMac(casey, task, randomUUID()).expect(403)).body.error.message).toBe(ONLY_YOUR_OWN_MAC);
    const shop = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Shop box' }).expect(201)).body as Json;
    expect((await startOnMac(alex, task, shop.id).expect(403)).body.error.message).toBe(ONLY_YOUR_OWN_MAC);
    // A Mac isn't a workspace runner.
    expect((await casey.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `runner:${mac.id}` }).expect(403)).body.error.message).toBe(
      'Only owners and admins can send runs to a runner.',
    );
    expect((await alex.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `runner:${mac.id}` }).expect(400)).body.error.message).toBe(
      `There is no runner ${mac.id} in this workspace.`,
    );

    // An API key or an agent acting for the person: 403.
    const key = await apiKey(casey);
    const keyed = await call(key, 'POST', `/v1/tasks/${task}/runs?workspaceId=${ws}`, { agent: 'claude-code', where: `mac:${mac.id}` });
    expect(keyed).toMatchObject({ status: 403, body: { error: { message: NOT_BY_KEYS } } });

    // Only the agents a Mac runs: Claude Code, Codex and Antigravity.
    const others = (agent: string) =>
      `Only agents you've set up on your Mac run there, on your own plan: Claude Code, Codex or Antigravity. Pick one of them, or run ${agent} in Otterflo cloud.`;
    expect(await refused(casey, { agent: 'opencode' }, 400)).toBe(others('OpenCode'));
    expect(await refused(casey, { agent: 'otterflo' }, 400)).toBe(others('Otterflo'));
    // Codex, while the app there found only Claude Code.
    expect(await refused(casey, { agent: 'codex' }, 400)).toBe("The Otterflo app on Casey's Air didn't find Codex and its ACP adapter. Set them up there, then try again.");

    // A Mac that never connected, or didn't find Claude Code.
    const silent = (await casey.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: 'New Mac' }).expect(201)).body as Json;
    expect((await startOnMac(casey, task, silent.id).expect(400)).body.error.message).toBe("New Mac hasn't connected yet. Turn on Run my tasks on this Mac in the Otterflo app there.");
    await heartbeat(silent.token, { agents: [] });
    expect((await startOnMac(casey, task, silent.id).expect(400)).body.error.message).toBe(
      "The Otterflo app on New Mac didn't find Claude Code and its ACP adapter. Set them up there, then try again.",
    );
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1 AND task_id = $2`, [ws, task])).rows[0].n).toBe(0);

    // Someone else's chat message to the Mac: 403, and the message isn't kept.
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Not yours' }).expect(201)).body.id as string;
    const message = await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Run this on Casey’s Mac', agent: { id: 'claude-code', where: `mac:${mac.id}` } }).expect(403);
    expect(message.body.error.message).toBe(ONLY_YOUR_OWN_MAC);
    expect((await alex.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body).toEqual([]);

    // Routines never run on a Mac: not when saved, and not when fired.
    const routine = (where: string | null) => ({
      name: `Nightly ${randomUUID().slice(0, 6)}`,
      folder: { teamId: engineering.id },
      instruction: 'Check the flaky tests.',
      agent: { id: 'claude-code', ...(where ? { where } : {}) },
      action: { kind: 'chat' },
      triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
    });
    const saved = await casey.agent.post(`/v1/workspaces/${ws}/routines`).send(routine(`mac:${mac.id}`)).expect(403);
    expect(saved.body.error).toMatchObject({ code: 'forbidden', message: ROUTINES_NEVER });
    await t.redis.hset(AVAILABLE, 'claude-code|e2e-worker', String(Date.now() + 60_000), 'sandbox:docker|e2e-worker', String(Date.now() + 60_000));
    const plain = (await casey.agent.post(`/v1/workspaces/${ws}/routines`).send(routine(null)).expect(201)).body as Json;
    await casey.agent.patch(`/v1/routines/${plain.id}`).send({ agent: { id: 'claude-code', where: `mac:${mac.id}` } }).expect(403);
    // Even one stored with a Mac fails to start at each firing.
    await t.db.query(`UPDATE routines SET agent = agent || jsonb_build_object('where', $2::text) WHERE id = $1`, [plain.id, `mac:${mac.id}`]);
    const fired = (await casey.agent.post(`/v1/routines/${plain.id}/run`).expect(202)).body as Json;
    expect(fired).toMatchObject({ status: 'failed_to_start', error: ROUTINES_NEVER, run: null });
    await t.redis.del(AVAILABLE);
  });

  it("runs the person's own Codex on a Mac whose app found it, on their ChatGPT plan, and keeps it out of the cloud", async () => {
    const mac = await newMac(casey, "Casey's MacBook Pro");
    // The app found both agents: each one's account, as its CLI reports it, and nothing else.
    const accounts = {
      'claude-code': { version: '2.1.323', plan: 'Max', email: 'casey@acme.example', method: 'claude.ai' },
      codex: { version: '0.171.0', plan: 'Plus', email: 'casey@acme.example', method: 'chatgpt', accessToken: 'eyJ-never-kept' },
      opencode: { version: '2.3.2' },
    };
    expect((await heartbeat(mac.token, { agents: ['claude-code', 'codex', 'opencode'], accounts })).status).toBe(200);
    const listed = ((await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).find((runner) => runner.id === mac.id)!;
    expect(listed.serves.agents).toEqual(['claude-code', 'codex']);
    expect(listed.accounts).toEqual({
      'claude-code': { version: '2.1.323', plan: 'Max', email: 'casey@acme.example', method: 'claude.ai' },
      codex: { version: '0.171.0', plan: 'Plus', email: 'casey@acme.example', method: 'chatgpt' },
    });
    expect(listed.claudeCode).toEqual({ version: '2.1.323', plan: 'Max', email: 'casey@acme.example' });
    expect(JSON.stringify(listed)).not.toContain('eyJ');

    // A Codex task run: the person's own Codex picks the model, and it charges nothing.
    const task = await newTask(casey, 'Fix the flaky checkout test');
    const started = (await startOnMac(casey, task, mac.id, { agent: 'codex', model: { provider: 'anthropic', id: 'claude-opus-5-5' } }).expect(201)).body as Json;
    expect(started).toMatchObject({
      sandbox: { kind: 'mac', runnerId: mac.id, plan: 'Your ChatGPT plan' },
      model: { provider: 'openai', id: 'default' },
      agent: { id: 'codex', harness: 'codex' },
    });
    const lease = (await call(mac.token, 'POST', `/v1/runner/runs/${started.id}/claim`)).body.lease as string;
    const context = (await call(lease, 'GET', `/v1/runner/runs/${started.id}/context`)).body;
    expect(context.run.agent).toMatchObject({ id: 'codex', harness: 'codex' });
    expect(context.model).toMatchObject({ provider: 'openai', id: 'default', apiKey: null, baseUrl: null });

    // Codex isn't verified in Otterflo cloud, so the run can't finish there: it keeps waiting.
    expect((await casey.agent.post(`/v1/runs/${started.id}/finish-in-cloud`).expect(400)).body.error.message).toBe(
      "Codex can't start in Otterflo cloud right now, so the run keeps waiting for Casey's MacBook Pro.",
    );

    // A chat message's run with Codex goes there too.
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Codex on my Mac' }).expect(201)).body.id as string;
    const sent = (await casey.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Summarize the open issues', agent: { id: 'codex', where: `mac:${mac.id}` } }).expect(201))
      .body as Json;
    expect(await run(sent.runId)).toMatchObject({ agent: { id: 'codex' }, model: { provider: 'openai', id: 'default' } });

    // Its Codex gone (no adapter any more): the next start is refused, saying so.
    expect((await heartbeat(mac.token, { agents: ['claude-code'], accounts })).status).toBe(200);
    const listedAgain = ((await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).find((runner) => runner.id === mac.id)!;
    expect(Object.keys(listedAgain.accounts)).toEqual(['claude-code']);
    expect((await startOnMac(casey, await newTask(casey, 'Later'), mac.id, { agent: 'codex' }).expect(400)).body.error.message).toBe(
      "The Otterflo app on Casey's MacBook Pro didn't find Codex and its ACP adapter. Set them up there, then try again.",
    );
    for (const runId of [started.id, sent.runId]) await casey.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it("runs the person's own Antigravity on a Mac for chats they type only, on their Google plan, and never in the cloud", async () => {
    const mac = await newMac(casey, "Casey's iMac");
    // The app found all three; Codex signed in with Casey's own OpenAI API key, Antigravity with Google.
    const accounts = {
      'claude-code': { version: '2.1.323', plan: 'Max', email: 'casey@acme.example', method: 'claude.ai' },
      codex: { version: '0.171.0', plan: null, email: null, method: 'apiKey' },
      antigravity: { version: '1.4.2', plan: null, email: null, method: 'oauth-personal', token: 'ya29.never-kept' },
    };
    expect((await heartbeat(mac.token, { agents: ['claude-code', 'codex', 'antigravity'], accounts })).status).toBe(200);
    const listed = ((await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body as Json[]).find((runner) => runner.id === mac.id)!;
    expect(listed.serves.agents).toEqual(['claude-code', 'codex', 'antigravity']);
    expect(listed.accounts.antigravity).toEqual({ version: '1.4.2', plan: null, email: null, method: 'oauth-personal' });
    expect(JSON.stringify(listed)).not.toContain('ya29');

    // A chat Casey types: it runs there, on Casey's Google plan, with the model Antigravity picks.
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Antigravity on my Mac' }).expect(201)).body.id as string;
    const content = 'Why do the checkout tests flake?';
    const sent = (await casey.agent.post(`/v1/chats/${chat}/messages`).send({ content, agent: { id: 'antigravity', where: `mac:${mac.id}` } }).expect(201)).body as Json;
    const started = await run(sent.runId);
    expect(started).toMatchObject({
      kind: 'chat',
      agent: { id: 'antigravity', name: 'Antigravity', harness: 'antigravity' },
      model: { provider: 'google', id: 'default' },
      sandbox: { kind: 'mac', runnerId: mac.id, name: "Casey's iMac", plan: 'Your Google plan' },
    });
    expect(await runItems(mac.token)).toContain(sent.runId);
    const lease = (await call(mac.token, 'POST', `/v1/runner/runs/${sent.runId}/claim`)).body.lease as string;
    const context = (await call(lease, 'GET', `/v1/runner/runs/${sent.runId}/context`)).body;
    expect(context.run.agent).toMatchObject({ id: 'antigravity', harness: 'antigravity' });
    expect(context.model).toMatchObject({ provider: 'google', id: 'default', apiKey: null, baseUrl: null });
    // The person's words apart from Otterflo's own notes, which join into the instruction as before.
    expect(context.instructionParts.text).toBe(content);
    expect(context.instructionParts.notes).toEqual(expect.any(Array));
    expect(context.instruction).toBe([context.instructionParts.text, ...context.instructionParts.notes].join('\n\n'));
    expect(context.approvalTimeoutSeconds).toBe(300);
    // On a Mac (contracts/agent-runs.md, "Rule keys"): commands ask; edits in the drive or the conversation's worktree
    // follow driveEdits (Allowed in Auto), and edits anywhere else rules.edit, the stricter of edit and shell.
    expect(context.run.mode).toBe('auto');
    expect(context.rules).toMatchObject({ shell: 'ask', edit: 'ask', read: 'allowed', git_push: 'allowed', git_force_push: 'ask' });
    expect(context.driveEdits).toBe('allowed');
    // Nobody else reads this chat, so what only reads in Casey's own connectors runs with no card.
    expect(context.connectorReads).toBe('allowed');
    // Once Alex reads it too, they ask once per connector.
    await casey.agent.put(`/v1/chats/${chat}/members`).send({ people: [{ userId: alex.userId, access: 'view' }] }).expect(200);
    expect((await call(lease, 'GET', `/v1/runner/runs/${sent.runId}/context`)).body.connectorReads).toBe('ask');
    await casey.agent.put(`/v1/chats/${chat}/members`).send({ people: [] }).expect(200);

    // Its agent's tool call under Ask is held 150 seconds, not 5 minutes: agy gives a call 3 minutes. write_file runs by
    // default (Auto), so Casey's own Ask makes it ask here.
    await casey.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'ask', personal: true }).expect(200);
    expect((await call(lease, 'POST', `/v1/runner/runs/${sent.runId}/events`, { events: [{ seq: 1, type: 'run.started', data: {} }] })).status).toBe(202);
    const client = new Client({ name: 'antigravity-client', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${t.url}/v1/runner/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}`, 'otterflo-run-lease': lease } },
      }),
    );
    try {
      const held = client.callTool({ name: 'write_file', arguments: { path: '/General/antigravity.md', content: 'x' } });
      const card = (await eventually(async () =>
        ((await casey.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === sent.runId && one.expiresAt),
      )) as Json;
      const seconds = (Date.parse(card.expiresAt) - Date.parse(card.createdAt)) / 1000;
      expect(seconds).toBeGreaterThan(145);
      expect(seconds).toBeLessThan(152);
      await casey.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(200);
      expect(((await held) as Json).isError).toBe(true);
    } finally {
      await client.close().catch(() => undefined);
      await casey.agent.delete(`/v1/workspaces/${ws}/tool-rules/write_file?personal=true`);
    }

    // It runs only on the Mac: it never finishes in Otterflo cloud, whatever the cloud can run.
    expect((await casey.agent.post(`/v1/runs/${sent.runId}/finish-in-cloud`).expect(400)).body.error.message).toBe(
      "Antigravity runs only on your Mac, so the run keeps waiting for Casey's iMac.",
    );
    expect((await run(sent.runId)).finishedAt).toBeNull();
    await casey.agent.post(`/v1/runs/${sent.runId}/stop`).expect(202);

    // A task run, even on a Mac that has it: 400, before anything about the Mac. Someone else's
    // start hears the same, since it says nothing about Macs; their chat is still "only your own".
    const task = await newTask(casey, 'Not for Antigravity');
    expect((await startOnMac(casey, task, mac.id, { agent: 'antigravity' }).expect(400)).body.error.message).toBe(ONLY_TYPED_CHATS);
    expect((await startOnMac(alex, task, mac.id, { agent: 'antigravity' }).expect(400)).body.error.message).toBe(ONLY_TYPED_CHATS);
    const alexChat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Not yours either' }).expect(201)).body.id as string;
    const notYours = await alex.agent.post(`/v1/chats/${alexChat}/messages`).send({ content: 'Hi', agent: { id: 'antigravity', where: `mac:${mac.id}` } }).expect(403);
    expect(notYours.body.error.message).toBe(ONLY_YOUR_OWN_MAC);

    // With an API key, a task or a chat message: 400, the same sentence, and the message isn't kept.
    const key = await apiKey(casey);
    expect(await call(key, 'POST', `/v1/tasks/${task}/runs?workspaceId=${ws}`, { agent: 'antigravity', where: `mac:${mac.id}` })).toMatchObject({
      status: 400,
      body: { error: { message: ONLY_TYPED_CHATS } },
    });
    expect(await call(key, 'POST', `/v1/chats/${chat}/messages`, { content: 'From a script', agent: { id: 'antigravity', where: `mac:${mac.id}` } })).toMatchObject({
      status: 400,
      body: { error: { message: ONLY_TYPED_CHATS } },
    });
    expect(((await casey.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body as Json[]).map((message) => message.content)).toEqual([content]);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1 AND task_id = $2`, [ws, task])).rows[0].n).toBe(0);

    // A routine stored with Antigravity on the Mac fails to start at each firing, in the same words.
    await t.redis.hset(AVAILABLE, 'claude-code|e2e-worker', String(Date.now() + 60_000), 'sandbox:docker|e2e-worker', String(Date.now() + 60_000));
    const routine = (
      await casey.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({
          name: `Morning ${randomUUID().slice(0, 6)}`,
          folder: { teamId: engineering.id },
          instruction: 'Sum up the flaky tests.',
          agent: { id: 'claude-code' },
          action: { kind: 'chat' },
          triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
        })
        .expect(201)
    ).body as Json;
    await t.db.query(
      `UPDATE routines SET agent = agent || jsonb_build_object('id', 'antigravity', 'name', 'Antigravity', 'where', $2::text) WHERE id = $1`,
      [routine.id, `mac:${mac.id}`],
    );
    expect((await casey.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body).toMatchObject({ status: 'failed_to_start', error: ONLY_TYPED_CHATS, run: null });
    await t.redis.del(AVAILABLE);

    // Codex on Casey's own OpenAI API key: its runs say so instead of the ChatGPT plan.
    const codex = (await startOnMac(casey, await newTask(casey, 'On my own key'), mac.id, { agent: 'codex' }).expect(201)).body as Json;
    expect(codex.sandbox).toEqual({ kind: 'mac', runnerId: mac.id, name: "Casey's iMac", plan: 'Your OpenAI API key' });
    expect((await run(codex.id)).sandbox.plan).toBe('Your OpenAI API key');
    await casey.agent.post(`/v1/runs/${codex.id}/stop`).expect(202);
  });

  it('keeps runs waiting for an asleep Mac up to a day, then ends them in its own words', async () => {
    const mac = await newMac(casey, "Casey's Laptop");
    const waiting = (await startOnMac(casey, await newTask(casey, 'Waits'), mac.id).expect(201)).body.id as string;
    const working = (await startOnMac(casey, await newTask(casey, 'Works'), mac.id).expect(201)).body.id as string;
    expect((await call(mac.token, 'POST', `/v1/runner/runs/${working}/claim`)).status).toBe(200);
    // Asleep for 20 minutes: a workspace runner's runs would have ended; a Mac's wait.
    await t.db.query(`UPDATE runs SET created_at = now() - interval '20 minutes' WHERE id = $1`, [waiting]);
    await t.db.query(`UPDATE runners SET last_seen_at = now() - interval '20 minutes' WHERE id = $1`, [mac.id]);
    const swept = await sweepRunners();
    expect(swept).not.toContain(waiting);
    expect(swept).not.toContain(working);
    expect((await casey.agent.get(`/v1/workspaces/${ws}/runners/mine`).expect(200)).body.find((one: Json) => one.id === mac.id).status).toBe('offline');
    expect((await run(waiting)).finishedAt).toBeNull();

    // Away for a day: both end, saying so.
    await t.db.query(`UPDATE runs SET created_at = now() - interval '25 hours' WHERE id = $1`, [waiting]);
    await t.db.query(`UPDATE runners SET last_seen_at = now() - interval '25 hours' WHERE id = $1`, [mac.id]);
    expect(await sweepRunners()).toEqual(expect.arrayContaining([waiting, working]));
    const away = "Casey's Laptop was away for a day, so this run ended. Start it again, or run it in Otterflo cloud.";
    expect(await ended(waiting)).toMatchObject({ status: 'failed', error: away });
    expect(await ended(working)).toMatchObject({ status: 'failed', error: away });

    // A heartbeat that no longer lists a run the app claimed ends it in the app's words.
    const lost = (await startOnMac(casey, await newTask(casey, 'Lost'), mac.id).expect(201)).body.id as string;
    expect((await call(mac.token, 'POST', `/v1/runner/runs/${lost}/claim`)).status).toBe(200);
    await t.db.query(`UPDATE runs SET claimed_at = now() - interval '1 minute' WHERE id = $1`, [lost]);
    expect((await heartbeat(mac.token, { runs: [] })).status).toBe(200);
    expect(await ended(lost)).toMatchObject({ error: "The Otterflo app on Casey's Laptop restarted or lost this run. Start the run again." });

    // Turning the Mac off ends what is still going.
    const open = (await startOnMac(casey, await newTask(casey, 'Open'), mac.id).expect(201)).body.id as string;
    await casey.agent.delete(`/v1/runners/${mac.id}`).expect(204);
    expect(await ended(open)).toMatchObject({ status: 'failed', error: "Run my tasks on this Mac was turned off on Casey's Laptop, so this run ended." });
  });

  it('finishes a waiting run in Otterflo cloud, for its person only, and only when the cloud can run Claude Code', async () => {
    const mac = await newMac(casey, "Casey's Studio");
    const task = await newTask(casey, 'Finish me');
    const waiting = (await startOnMac(casey, task, mac.id, { note: 'Keep the old headline.' }).expect(201)).body as Json;
    const finish = (person: Person, runId: string) => person.agent.post(`/v1/runs/${runId}/finish-in-cloud`);

    // Others: 403 for someone who can see it, and for an API key.
    expect((await finish(alex, waiting.id).expect(403)).body.error.message).toBe('Only the person this run works for can finish it in Otterflo cloud.');
    const key = await apiKey(casey);
    expect((await call(key, 'POST', `/v1/runs/${waiting.id}/finish-in-cloud`)).status).toBe(403);

    // The cloud can't run Claude Code yet: 400, and the run keeps waiting.
    expect((await finish(casey, waiting.id).expect(400)).body.error.message).toBe(
      "Claude Code can't start in Otterflo cloud right now, so the run keeps waiting for Casey's Studio.",
    );
    await t.redis.hset(AVAILABLE, 'claude-code|e2e-worker', String(Date.now() + 120_000), 'sandbox:docker|e2e-worker', String(Date.now() + 120_000));
    // A workspace whose models are all OpenAI's has none for Claude Code: 400.
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai', apiKey: 'sk-test-openai' }).expect(201);
    expect((await finish(casey, waiting.id).expect(400)).body.error.message).toBe(
      "Claude Code needs an Anthropic model in Otterflo cloud, and this workspace has none, so the run keeps waiting for Casey's Studio. " +
        'An owner or admin can add an Anthropic key under model providers.',
    );
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-local-only' }).expect(201);
    expect((await run(waiting.id)).status).toBe('queued');

    // Now it moves: the Mac's run stops, and a cloud run carries on the same task.
    const moved = (await finish(casey, waiting.id).expect(201)).body as Json;
    expect(moved).toMatchObject({ kind: 'task', taskId: task, agent: { id: 'claude-code' }, sandbox: { kind: 'docker' }, startedBy: { userId: casey.userId } });
    expect(moved.model.provider).toBe('anthropic');
    expect(await ended(waiting.id)).toMatchObject({ status: 'stopped' });
    const instruction = (await t.db.query(`SELECT instruction FROM runs WHERE id = $1`, [moved.id])).rows[0].instruction as string;
    // What Casey asked for goes with it, and stands on the task once (contracts/tasks-api.md, "Words for the agent").
    expect(instruction).toMatch(/Casey Carter asks for this now\. [^\n]+:\n\nKeep the old headline\.\n\nClaude Code started this on Casey's Studio, which went to sleep before it finished\./);
    const said = ((await casey.agent.get(`/v1/tasks/${task}/activity?workspaceId=${ws}`).expect(200)).body as Json[]).filter((item) => item.type === 'comment');
    expect(said.map((item) => item.comment.content)).toEqual(['Keep the old headline.']);
    // Once moved, it isn't waiting for a Mac any more.
    expect((await finish(casey, waiting.id).expect(409)).body.error.message).toBe("This run isn't waiting for a Mac.");
    expect((await finish(casey, moved.id).expect(409)).body.error.message).toBe("This run isn't waiting for a Mac.");
    await casey.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);

    // A chat run: the message then names the cloud run.
    const chat = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Mac chat' }).expect(201)).body.id as string;
    const sent = (await casey.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Tidy the README', agent: { id: 'claude-code', where: `mac:${mac.id}` } }).expect(201)).body as Json;
    expect((await call(mac.token, 'POST', `/v1/runner/runs/${sent.runId}/claim`)).status).toBe(200);
    const carried = (await finish(casey, sent.runId).expect(201)).body as Json;
    expect(carried).toMatchObject({ kind: 'chat', chatId: chat, sandbox: { kind: 'docker' } });
    const messages = (await casey.agent.get(`/v1/chats/${chat}/messages`).expect(200)).body as Json[];
    expect(messages.find((message) => message.id === sent.id)?.runId).toBe(carried.id);
    await casey.agent.post(`/v1/runs/${carried.id}/stop`).expect(202);
    await t.redis.del(AVAILABLE);
  });

  it("stops a Mac's token when its person leaves the workspace", async () => {
    const dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
    const mac = await newMac(dana, "Dana's Mac");
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${dana.userId}`).expect(204);
    expect((await heartbeat(mac.token)).status).toBe(401);
  });
});
