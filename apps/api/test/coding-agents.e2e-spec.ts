// Agent runs and the MCP server, with coding agents: the run's rules enforced on the MCP server
// for run tokens (Off, Ask, Allowed, approval grants, modes and the workspace's cap), the
// workspace's highest run mode, owners and admins with chat runs, task assignees, the queue-
// failure revert, and coding agents turned on by a runner's report. The test plays the runner.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// Held calls give up after 3 seconds here (5 minutes by default).
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '3';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const toFields = (flat: string[]) => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('coding agents, and the rules on the MCP server (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let sam: Person;
  let dana: Person;
  let ws: string;
  let marketing: { id: string; rootId: string };
  let project: { id: string };
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const newTask = async (title: string, extra: Json = {}) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, projectId: project.id, title, ...extra }).expect(201)).body.id as string;
  const start = (person: Person, taskId: string, body: Json = { agent: 'otterflo' }) => person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send(body);
  const task = async (taskId: string) => (await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body;
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const controls = async (runId: string) => (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, fields]) => toFields(fields)).filter((f) => f.runId === runId);
  const pending = async (person: Person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  const approvalRow = async (id: string) => (await t.db.query(`SELECT status, source, used_at, expires_at FROM approvals WHERE id = $1`, [id])).rows[0];
  const rule = (tool: string, value: string, personal = false) => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule: value, personal }).expect(200);
  const unrule = (tool: string, personal = false) => alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${tool}?personal=${personal}`).expect(204);
  const eventsStatus = async (runId: string, person: Person) => {
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` }, signal: controller.signal });
    controller.abort();
    return res.status;
  };

  /** An MCP client with a run token, as an agent connects through the sandbox gateway. */
  const connect = async (token: string, headers: Record<string, string> = {}) => {
    const client = new Client({ name: 'opencode', version: '2.3.2' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}`, ...headers } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  /** Waits for the approval card of a call the MCP server holds, for `tool`. */
  const heldCard = (tool: string, runId: string) =>
    eventually(async () => (await pending()).find((card) => card.tool === tool && card.runId === runId && card.expiresAt));

  /** A task run that has started, with its run token: what an agent works with. */
  const startedRun = async (body: Json = { agent: 'otterflo' }) => {
    const taskId = await newTask(`Task ${randomUUID().slice(0, 6)}`);
    const created = (await start(alex, taskId, body).expect(201)).body;
    await emit(created.id, 'run.started', { run: created });
    await eventually(async () => ((await run(created.id)).status === 'running' ? true : undefined));
    return { taskId, runId: created.id as string, token: (await contextOf(created.id)).mcp.token as string };
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  };

  beforeAll(async () => {
    t = await startTestApp();
    // Its first checks need no runner to report a coding agent: start from none, whatever an
    // earlier suite reported.
    await t.redis.del('otterflo:agents:available');
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    casey = await join(await t.signUp('Casey Carter'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
    project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201)).body;
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t.redis.del('otterflo:agents:available');
    await t?.close();
  });

  it('MCP: refuses Off tools and leaves them out of tools/list, for run tokens and keys alike', async () => {
    const { token } = await startedRun();
    await rule('restore_version', 'off');
    const agent = await connect(token);
    const listed = (await agent.listTools()).tools.map((tool) => tool.name);
    expect(listed).toContain('write_file');
    expect(listed).not.toContain('restore_version');
    const refused = await call(agent, 'restore_version', { path: '/Marketing/plan.md', version: 1 });
    expect(refused).toEqual({ isError: true, content: [{ type: 'text', text: "restore_version is turned off in this workspace, so this run can't use it. Carry on without it." }] });
    // A workspace API key follows its owner's rules too (contracts/agents-anywhere.md, "Rules"): Off is off.
    const person = await connect(alex.key);
    expect((await person.listTools()).tools.map((tool) => tool.name)).not.toContain('restore_version');
    expect(await call(person, 'restore_version', { path: '/Marketing/plan.md', version: 1 })).toEqual({
      isError: true,
      content: [{ type: 'text', text: "restore_version is turned off for you in this workspace, so it can't be used here. Carry on without it." }],
    });
    await unrule('restore_version');
  });

  it('MCP: runs Allowed tools, and holds Ask tools for the person, who allows, denies or always allows', async () => {
    // Ask before changes: write_file asks, as every change did before Auto (contracts/agent-runs.md, "Run modes").
    const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'ask_before_changes' });
    const agent = await connect(token);
    // Read-only tools are allowed by default.
    expect((await call(agent, 'list_files', { path: '/' })).isError).toBeFalsy();

    // write_file asks here: the call waits for an approval card, with the input as checked.
    const held = call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/agent.md', content: 'Hello', notInTheSchema: 'dropped' });
    const card = await heldCard('write_file', runId);
    expect(card).toMatchObject({
      title: 'Save agent.md',
      details: 'Otterflo wants to save /Marketing/Projects/Spring launch/agent.md.',
      input: { path: '/Marketing/Projects/Spring launch/agent.md', content: 'Hello' },
      requestedFor: { userId: alex.userId, name: 'Alex Morgan' },
      status: 'pending',
      run: { kind: 'task', agent: { id: 'otterflo', name: 'Otterflo' } },
    });
    expect(new Date(card.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect((await approvalRow(card.id)).source).toBe('mcp');
    await eventually(async () => ((await run(runId)).status === 'waiting_approval' ? true : undefined));
    // The runner hears that a call is held, so the run's clock stops.
    expect((await controls(runId)).map((control) => [control.type, control.approvalId])).toEqual([['hold', card.id]]);
    // Only the person the run acts for answers.
    await dana.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(404);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    const result = await held;
    expect(result.isError).toBeFalsy();
    expect(t.storage.seenAccess.at(-1)!.author).toEqual({ userId: alex.userId, name: 'Alex Morgan', agent: { id: 'otterflo', name: 'Otterflo' }, runId, device: null });
    expect((await approvalRow(card.id)).used_at).not.toBeNull();
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
    expect((await controls(runId)).map((control) => control.type)).toEqual(['hold', 'release']);
    // No resume goes to the runner for a call the MCP server held.
    expect((await controls(runId)).some((control) => control.type === 'resume')).toBe(false);

    // Denied: the agent hears why.
    const denied = call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/agent.md', content: 'Again' });
    const second = await heldCard('write_file', runId);
    await alex.agent.post(`/v1/approvals/${second.id}`).send({ decision: 'deny', message: 'Not that file.' }).expect(200);
    expect(await denied).toEqual({
      isError: true,
      content: [{ type: 'text', text: "The person you work for said no to write_file: Not that file. Don't try it again; carry on without it." }],
      _meta: { otterflo: { approval: 'denied' } },
    });

    // Always allow: a rule for the person, so the next call runs at once.
    const always = call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/agent.md', content: 'Third' });
    const third = await heldCard('write_file', runId);
    await alex.agent.post(`/v1/approvals/${third.id}`).send({ decision: 'always_allow' }).expect(200);
    expect((await always).isError).toBeFalsy();
    expect((await call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/agent.md', content: 'Fourth' })).isError).toBeFalsy();
    expect((await pending()).filter((item) => item.runId === runId)).toEqual([]);
    await unrule('write_file', true);

    // The stored story: requested and resolved, numbered with the run's other events.
    const { rows } = await t.db.query(`SELECT type, data FROM run_events WHERE run_id = $1 AND type LIKE 'approval.%' ORDER BY seq`, [runId]);
    expect(rows.map((row) => [row.type, row.data.status ?? row.data.approval?.status])).toEqual([
      ['approval.requested', 'pending'],
      ['approval.resolved', 'allowed'],
      ['approval.requested', 'pending'],
      ['approval.resolved', 'denied'],
      ['approval.requested', 'pending'],
      ['approval.resolved', 'allowed'],
    ]);
  });

  it('MCP: answers a held call with an error when nobody decides in time, and stops asking after two', async () => {
    const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'ask_before_changes' });
    const agent = await connect(token);
    const startedAt = Date.now();
    const timedOut = await call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/late.md', content: 'x' });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2_900);
    expect(timedOut).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: "Nobody answered the approval for write_file within 3 seconds, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.",
        },
      ],
      _meta: { otterflo: { approval: 'expired' } },
    });
    const [expired] = (await t.db.query(`SELECT id, status FROM approvals WHERE run_id = $1`, [runId])).rows;
    expect(expired.status).toBe('expired');
    const late = await alex.agent.post(`/v1/approvals/${expired.id}`).send({ decision: 'allow_once' }).expect(409);
    expect(late.body.error.message).toMatch(/timed out/);
    expect((await pending()).filter((item) => item.runId === runId)).toEqual([]);
    await eventually(async () => ((await run(runId)).status === 'running' ? true : undefined));
    expect([...t.storage.nodes.values()].some((node) => t.storage.pathOf(node) === '/Marketing/Projects/Spring launch/late.md')).toBe(false);

    // A second one times out too; after that, calls that need an approval are refused at once.
    await call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/late.md', content: 'y' });
    const refused = await call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/late.md', content: 'z' });
    expect(refused.content[0]!.text).toMatch(/^2 approvals in this run went unanswered/);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM approvals WHERE run_id = $1`, [runId])).rows[0].n).toBe(2);
  }, 30_000);

  it('MCP: stops holding a call when the agent hangs up', async () => {
    const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'ask_before_changes' });
    const controller = new AbortController();
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const body = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'write_file', arguments: { path: '/Marketing/Projects/Spring launch/gone.md', content: 'x' } } };
    const request = fetch(`${t.url}/internal/mcp`, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal }).catch(() => null);
    const card = await heldCard('write_file', runId);
    controller.abort();
    await request;
    await eventually(async () => ((await approvalRow(card.id)).status === 'expired' ? true : undefined));
    // The card expires first; the runner's clock is released as the held call ends, a moment later.
    const sent = await eventually(async () => {
      const types = (await controls(runId)).map((control) => control.type);
      return types.includes('release') ? types : undefined;
    });
    expect(sent).toEqual(['hold', 'release']);
  });

  it('MCP: in Auto, changes that can be undone run with no card, and a restore or a task says "Done · Undo" in the run', async () => {
    const { runId, token } = await startedRun();
    expect((await run(runId)).mode).toBe('auto');
    const agent = await connect(token);
    const path = '/Marketing/Projects/Spring launch/auto.md';
    expect((await call(agent, 'write_file', { path, content: 'One' })).isError).toBeFalsy();
    expect((await call(agent, 'write_file', { path, content: 'Two', baseVersion: 1 })).isError).toBeFalsy();
    const restored = await call(agent, 'restore_version', { path, version: 1 });
    expect(restored.isError).toBeFalsy();
    const made = JSON.parse((await call(agent, 'create_task', { team: 'Marketing', title: 'Write the FAQ' })).content[0]!.text) as Json;
    expect((await call(agent, 'update_task', { id: made.id, status: 'in_review' })).isError).toBeFalsy();
    expect((await pending()).filter((card) => card.runId === runId)).toEqual([]);

    const node = [...t.storage.nodes.values()].find((one) => t.storage.pathOf(one) === path)!;
    const done = await eventually(async () => {
      const { rows } = await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'action.done' ORDER BY seq`, [runId]);
      return rows.length === 3 ? rows.map((row) => row.data as Json) : undefined;
    });
    expect(done[0]).toMatchObject({ tool: 'restore_version', text: 'Restored auto.md to version 1', path, undo: { kind: 'restore', nodeId: node.id, version: 2 } });
    expect(done[1]).toMatchObject({ tool: 'create_task', text: `Created ${made.id} Write the FAQ`, path: made.path, undo: { kind: 'delete', nodeId: expect.any(String) } });
    expect(done[2]).toMatchObject({ tool: 'update_task', text: `Moved ${made.id} to In review`, path: made.path, undo: { kind: 'restore', nodeId: done[1]!.undo.nodeId, version: expect.any(Number) } });
    // A destructive or outward step still asks: a rewrite of the pushed branch, by default.
    const rules = (await contextOf(runId)).rules as Json;
    expect(rules.write_file).toBeUndefined();
    expect(rules).toMatchObject({ shell: 'allowed', edit: 'allowed', git_force_push: 'ask' });
  });

  it("MCP: applies the run's mode, capped at the workspace's highest mode when the call is made", async () => {
    const { runId, token } = await startedRun({ agent: 'otterflo', mode: 'full_access' });
    const agent = await connect(token);
    expect((await call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/full.md', content: 'x' })).isError).toBeFalsy();
    // An owner lowers the cap while the run works: its calls follow the cap from now on.
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'ask_before_changes' }).expect(200);
    const held = call(agent, 'write_file', { path: '/Marketing/Projects/Spring launch/full.md', content: 'y' });
    const card = await heldCard('write_file', runId);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(200);
    expect((await held).isError).toBe(true);
    // webfetch never asks: with nothing set it is Off. The cap's mode asks before every change, commands too.
    expect((await contextOf(runId)).rules).toMatchObject({ webfetch: 'off', write_file: 'ask', shell: 'ask', edit: 'ask', git_push: 'allowed', git_force_push: 'ask' });
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: null }).expect(200);
  });

  it('caps the mode runs may start in (maxRunMode), with a clear 403', async () => {
    const path = `/v1/workspaces/${ws}/agent-settings`;
    expect((await casey.agent.get(path).expect(200)).body.maxRunMode).toBe('full_access');
    await casey.agent.patch(path).send({ maxRunMode: 'accept_edits' }).expect(403);
    await alex.agent.patch(path).send({ maxRunMode: 'whatever' }).expect(400);
    expect((await dana.agent.patch(path).send({ maxRunMode: 'accept_edits' }).expect(200)).body.maxRunMode).toBe('accept_edits');

    const taskId = await newTask('Draft the FAQ');
    const refused = await start(casey, taskId, { agent: 'otterflo', mode: 'full_access' }).expect(403);
    expect(refused.body.error).toEqual({
      code: 'forbidden',
      message: "This workspace lets runs go up to Accept edits, so a run can't start in Full access. Pick a lower mode, or ask an owner or admin to allow it.",
    });
    // Nothing happened to the task.
    expect(await task(taskId)).toMatchObject({ status: 'todo', running: null, assignee: null });
    const allowed = (await start(casey, taskId, { agent: 'otterflo', mode: 'accept_edits' }).expect(201)).body;
    expect((await contextOf(allowed.id)).rules).toMatchObject({ write_file: 'allowed', edit: 'allowed', shell: 'ask', restore_version: 'ask' });
    await casey.agent.post(`/v1/runs/${allowed.id}/stop`).expect(202);
    // With no mode named, the default (Auto) lowered to the cap: no 403.
    const plain = (await start(casey, await newTask('Draft the glossary'), { agent: 'otterflo' }).expect(201)).body;
    expect(plain.mode).toBe('accept_edits');
    await casey.agent.post(`/v1/runs/${plain.id}/stop`).expect(202);
    expect((await alex.agent.patch(path).send({ maxRunMode: null }).expect(200)).body.maxRunMode).toBe('full_access');
  });

  it('lets owners and admins see and stop chat runs, without what they say', async () => {
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    const runId = (await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Summarize my notes', agent: { id: 'otterflo' } }).expect(201))
      .body.runId as string;
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.completed', { text: 'Your notes say the launch moved.' });
    await eventually(async () => ((await run(runId, casey)).status === 'running' ? true : undefined));

    for (const admin of [dana, alex]) {
      const seen = await run(runId, admin);
      expect(seen).toMatchObject({ id: runId, kind: 'chat', agent: { id: 'otterflo' }, status: 'running', usage: ZERO, contentHidden: true, summary: null, changedFiles: [] });
      expect(await eventsStatus(runId, admin)).toBe(403);
    }
    expect((await run(runId, casey)).contentHidden).toBe(false);
    expect(await eventsStatus(runId, casey)).toBe(200);
    // Other members don't learn of it.
    await sam.agent.get(`/v1/runs/${runId}`).expect(404);
    await sam.agent.post(`/v1/runs/${runId}/stop`).expect(404);

    // The workspace's runs, for owners and admins.
    const listed = (await dana.agent.get(`/v1/workspaces/${ws}/runs?status=active`).expect(200)).body as Json[];
    expect(listed.find((item) => item.id === runId)).toMatchObject({ contentHidden: true, startedBy: { name: 'Casey Carter' } });
    expect(listed.every((item) => ['queued', 'running', 'waiting_approval'].includes(item.status))).toBe(true);
    await casey.agent.get(`/v1/workspaces/${ws}/runs`).expect(403);
    await dana.agent.get(`/v1/workspaces/${ws}/runs?status=nope`).expect(400);

    await dana.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await eventually(async () => ((await run(runId, casey)).status === 'stopped' ? true : undefined));
    const stopped = await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [runId]);
    expect(stopped.rows[0].data).toEqual({ by: { userId: dana.userId, name: 'Dana Brooks' } });
  });

  it("hands the task to the agent while it works, and back to the person when it's done", async () => {
    const taskId = await newTask('Draft launch emails', { assignee: `user:${casey.userId}` });
    const created = (await start(alex, taskId).expect(201)).body;
    expect((await task(taskId)).assignee).toEqual({ type: 'agent', id: 'otterflo', name: 'Otterflo' });
    // Filters see it as the agent's.
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/tasks?assignee=agent:otterflo`).expect(200)).body as Json[]).map((item) => item.id)).toContain(taskId);
    await emit(created.id, 'run.started', {});
    await finish(created.id);
    await eventually(async () => ((await task(taskId)).status === 'in_review' ? true : undefined));
    expect((await task(taskId)).assignee).toMatchObject({ type: 'user', id: alex.userId, name: 'Alex Morgan' });
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/tasks?assignee=me`).expect(200)).body as Json[]).map((item) => item.id)).toContain(taskId);

    // Someone gave the task to Casey while the agent worked: it stays with him.
    const second = await newTask('Plan the webinar');
    const working = (await start(alex, second).expect(201)).body;
    await alex.agent.patch(`/v1/tasks/${second}?workspaceId=${ws}`).send({ assignee: `user:${casey.userId}` }).expect(200);
    await finish(working.id);
    await eventually(async () => ((await task(second)).status === 'in_review' ? true : undefined));
    expect((await task(second)).assignee).toMatchObject({ type: 'user', id: casey.userId });
  });

  it("puts the task back where it was when the run can't be queued", async () => {
    const taskId = await newTask('Order banners', { assignee: `user:${casey.userId}`, status: 'backlog' });
    const { RunStreamsService } = await import('../src/runs/services/run-streams.service.js');
    const streams = t.app.get(RunStreamsService);
    const enqueue = streams.enqueue.bind(streams);
    streams.enqueue = async () => {
      throw new Error('Redis is down');
    };
    try {
      const failed = await start(alex, taskId).expect(503);
      expect(failed.body.error.message).toBe('The agent queue is unavailable. Try again in a moment.');
    } finally {
      streams.enqueue = enqueue;
    }
    expect(await task(taskId)).toMatchObject({ status: 'backlog', assignee: { type: 'user', id: casey.userId }, running: null });
    const { rows } = await t.db.query(`SELECT status, error FROM runs WHERE task_id = $1 AND workspace_id = $2`, [taskId, ws]);
    expect(rows).toEqual([{ status: 'failed', error: 'The run could not be queued. Try again in a moment.' }]);
  });

  it('turns a coding agent on while a runner can run it, and gives its runs what a sandbox needs', async () => {
    const taskId = await newTask('Say hello from a sandbox');
    const off = await start(alex, taskId, { agent: 'opencode' }).expect(400);
    expect(off.body.error.message).toBe("OpenCode can't run tasks on this server yet. Pick another agent, or assign the task to OpenCode so it picks the task up over MCP.");
    const settings = `/v1/workspaces/${ws}/agent-settings`;
    expect((await alex.agent.get(settings).expect(200)).body.agents.find((agent: Json) => agent.id === 'opencode').enabled).toBe(false);

    // A runner reports that it has the image.
    await t.redis.hset('otterflo:agents:available', 'opencode|e2e-worker', String(Date.now() + 60_000), 'codex|gone-worker', String(Date.now() - 1_000));
    const agents = (await alex.agent.get(settings).expect(200)).body.agents as Json[];
    expect(agents.find((agent) => agent.id === 'opencode')).toMatchObject({ enabled: true, builtIn: false });
    // A report that lapsed counts for nothing.
    expect(agents.find((agent) => agent.id === 'codex')!.enabled).toBe(false);

    const created = (await start(alex, taskId, { agent: 'opencode', mode: 'accept_edits' }).expect(201)).body;
    expect(created).toMatchObject({ agent: { id: 'opencode', name: 'OpenCode', harness: 'opencode' }, sandbox: { kind: 'docker' } });
    const ctx = await contextOf(created.id);
    expect(ctx).toMatchObject({ folder: '/Marketing/Projects/Spring launch', storageUrl: process.env.STORAGE_INTERNAL_URL, rules: { edit: 'allowed', write_file: 'allowed' } });
    // One MCP token for the whole run: a coding agent can't fetch another one mid-run.
    expect(new Date(ctx.mcp.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    // A storage token that reads what every member of the task's team can open (Casey: General and
    // Marketing; Alex, an owner, narrows nothing) and writes the run's folder's root only, recorded
    // as the agent for the person (contracts/access-token.md, "Run tokens").
    const tokenRes = await fetch(`${t.url}/internal/runs/${created.id}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    expect(tokenRes.status).toBe(200);
    const { token } = (await tokenRes.json()) as { token: string };
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
    expect(claims).toMatchObject({ sub: alex.userId, ws, act: { type: 'agent', id: 'opencode', name: 'OpenCode' } });
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    expect(claims.roots).toEqual({ [general.rootId]: ['list', 'read'], [marketing.rootId]: ['list', 'read', 'write'] });
    expect((await fetch(`${t.url}/internal/runs/${created.id}/storage-token`, { method: 'POST' })).status).toBe(401);

    await finish(created.id);
    const ended = await fetch(`${t.url}/internal/runs/${created.id}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    expect(ended.status).toBe(409);
    // Conflicts reported by the runner are kept with the run.
    expect((await run(created.id)).conflicts).toEqual([]);

    await t.redis.hset('otterflo:agents:available', 'opencode|e2e-worker', String(Date.now() - 1));
    await start(alex, await newTask('Another one'), { agent: 'opencode' }).expect(400);
  });

  it('keeps the files a run could not save because someone else changed them', async () => {
    const { runId } = await startedRun();
    await emit(runId, 'run.finished', {
      status: 'finished',
      summary: 'Drafted it. Not saved, because someone else changed it during the run: /Marketing/Projects/Spring launch/plan.md.',
      usage: ZERO,
      changedFiles: ['/Marketing/Projects/Spring launch/emails.md'],
      conflicts: ['/Marketing/Projects/Spring launch/plan.md', 'not a path'],
    });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
    expect(await run(runId)).toMatchObject({ changedFiles: ['/Marketing/Projects/Spring launch/emails.md'], conflicts: ['/Marketing/Projects/Spring launch/plan.md'] });
  });

  it('lists the tools rules cover, sandbox tools included, for one settings page', async () => {
    const rules = (await casey.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body;
    expect(rules.tools).toEqual(
      expect.arrayContaining([
        { tool: 'write_file', title: 'Write a file', source: 'otterflo', readOnly: false, group: { id: 'write', title: 'Write files' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] },
        { tool: 'shell', title: 'Run commands', source: 'sandbox', readOnly: false, group: { id: 'shell', title: 'Run shell commands' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] },
        { tool: 'edit', title: 'Edit files', source: 'sandbox', readOnly: false, group: { id: 'code', title: 'Edit code' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] },
        { tool: 'git_force_push', title: 'Rewrite a pushed branch', source: 'sandbox', readOnly: false, group: { id: 'git', title: 'GitHub' }, default: 'ask', takes: ['allowed', 'ask', 'off'] },
        { tool: 'grep', title: 'Search in files', source: 'sandbox', readOnly: true, follows: 'read', group: { id: 'read', title: 'Read files and tasks' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] },
      ]),
    );
    // By group, in the page's order: the sandbox's reading tools come with the other reading tools.
    expect(rules.tools.filter((tool: Json) => tool.source === 'sandbox').map((tool: Json) => tool.tool)).toEqual(['read', 'glob', 'grep', 'skill', 'shell', 'edit', 'git_push', 'git_force_push', 'use_secret', 'webfetch']);
    // Sandbox tools take rules like any other tool, and reach the run's rules, with every other sandbox tool's written out.
    await rule('shell', 'ask');
    await rule('webfetch', 'off');
    const { runId } = await startedRun();
    // A stored webfetch of Off turns the web tools Off too (contracts/web-tools.md, "Rules").
    expect((await contextOf(runId)).rules).toEqual({ shell: 'ask', webfetch: 'off', web_search: 'off', web_fetch: 'off', edit: 'allowed', read: 'allowed', git_push: 'allowed', git_force_push: 'ask' });
    await unrule('shell');
    await unrule('webfetch');
  });
});
