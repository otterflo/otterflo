// What agent runs may do on the MCP server, and who answers their approvals: a task run reaches
// its task's team only; a run token's sessions end with the run and its requests are counted
// like an API key's; a held call answers when the run ends; approvals are answered by the
// signed-in person only, never after they expire, and a decision that can't reach the run is
// put back; approval cards keep up to 64 KiB of input and store any text. The test plays the runner.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunStreamsService } from '../src/runs/services/run-streams.service.js';
import { allowKeyWrites, eventually, startTestApp, takeBackKeyWrites, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '20';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const ACCEPT = 'application/json, text/event-stream';
const LONE = '\u{1F44B}'.charAt(0); // half an emoji
const toFields = (flat: string[]) => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));
const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'opencode', version: '1' } } };

describe('what agent runs may do, and who answers their approvals (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let ws: string;
  let marketing: { id: string; rootId: string };
  let sales: { id: string; rootId: string };
  const clients: Client[] = [];

  const withKey = async (person: Awaited<ReturnType<TestApp['signUp']>>): Promise<Person> => ({
    ...person,
    key: (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string,
  });
  const newTask = async (teamId: string, title: string) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId, title }).expect(201)).body.id as string;
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const controls = async (runId: string) => (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, fields]) => toFields(fields)).filter((f) => f.runId === runId);
  const pending = async () => (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  const approvalRow = async (id: string) => (await t.db.query(`SELECT status, decision FROM approvals WHERE id = $1`, [id])).rows[0];
  const personalRules = async () => (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body.personal as Json[];

  const connect = async (token: string) => {
    const client = new Client({ name: 'opencode', version: '2.3.2' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text);
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const heldCard = (tool: string, runId: string) =>
    eventually(async () => (await pending()).find((card) => card.tool === tool && card.runId === runId && card.expiresAt));

  /** A Marketing task's run that has started, with its run token: in Ask before changes, so its writes ask. */
  const startedRun = async () => {
    const taskId = await newTask(marketing.id, `Task ${randomUUID().slice(0, 6)}`);
    const created = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', mode: 'ask_before_changes' }).expect(201)).body;
    await emit(created.id, 'run.started', { run: created });
    await eventually(async () => ((await run(created.id)).status === 'running' ? true : undefined));
    return { taskId, runId: created.id as string, token: (await contextOf(created.id)).mcp.token as string };
  };
  /** A card the runner asks for, stored. */
  const workerCard = async (runId: string, approval: Json = {}) => {
    const id = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id, tool: 'send_invoice', title: 'Send invoice', details: 'Otterflo wants to use Send invoice.', input: {}, ...approval } });
    await eventually(async () => ((await approvalRow(id)) ? true : undefined));
    return id;
  };

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = await withKey(owner);
    const member = await t.signUp('Casey Carter');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, member.userId]);
    casey = await withKey(member);
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it("keeps a task run to its task's team: its folder only, and its team's tasks", async () => {
    // Alex is an owner: her own key reaches every team. A key follows her rules, under which writes ask: allowed for this one.
    await allowKeyWrites(alex.agent, ws, ['write_file']);
    const person = await connect(alex.key);
    json(await call(person, 'write_file', { path: '/Sales/pipeline.md', content: 'Q4 numbers' }));
    await takeBackKeyWrites(alex.agent, ws, ['write_file']);
    const salesTask = await newTask(sales.id, 'Close the deal');
    const { taskId, token } = await startedRun();

    const agent = await connect(token);
    const listing = json(await call(agent, 'list_files', { path: '/', depth: 5 }));
    expect(listing.entries.length).toBeGreaterThan(0);
    expect(listing.entries.every((entry: Json) => entry.path === '/Marketing' || entry.path.startsWith('/Marketing/'))).toBe(true);
    expect(t.storage.seenAccess.at(-1)!.roots).toEqual({ [marketing.rootId]: ['list', 'read', 'write'] });
    expect(errorOf(await call(agent, 'read_file', { path: '/Sales/pipeline.md' }))).toMatch(/^No file at \/Sales\/pipeline\.md/);
    expect(json(await call(agent, 'search_files', { query: 'pipeline' })).matches).toEqual([]);

    expect(errorOf(await call(agent, 'list_tasks', { team: 'Sales' }))).toMatch(/works in the Marketing team only/);
    expect(json(await call(agent, 'list_tasks', {})).tasks.every((task: Json) => task.team === 'Marketing')).toBe(true);
    expect(errorOf(await call(agent, 'get_task', { id: salesTask }))).toMatch(new RegExp(`No task ${salesTask} in Marketing`));
    expect(json(await call(agent, 'get_task', { id: taskId })).id).toBe(taskId);

    // The same person's own key isn't kept to a team.
    expect(json(await call(person, 'get_task', { id: salesTask })).id).toBe(salesTask);
    expect((await call(person, 'read_file', { path: '/Sales/pipeline.md' })).content[1]!.text).toBe('Q4 numbers');
  });

  it("ends a run token's sessions with the run, and counts its requests like an API key's", async () => {
    const { runId, token } = await startedRun();
    const init = await t.browser().post('/internal/mcp').set({ accept: ACCEPT, authorization: `Bearer ${token}` }).send(initialize).expect(200);
    const sessionId = init.headers['mcp-session-id'] as string;
    const list = () =>
      t.browser()
        .post('/internal/mcp')
        .set({ accept: ACCEPT, authorization: `Bearer ${token}`, 'mcp-session-id': sessionId, 'mcp-protocol-version': '2025-06-18' })
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect(await t.redis.zrange(`otterflo:mcp:sessions:run:${runId}`, 0, '-1')).toEqual([sessionId]);
    // No longer than the token: a day plus the run's 30 minutes of budget, as for every run.
    const ttl = await t.redis.ttl(`otterflo:mcp:session:${sessionId}`);
    expect(ttl).toBeGreaterThan(24 * 3600);
    expect(ttl).toBeLessThanOrEqual(24 * 3600 + 30 * 60);

    // 600 requests a minute, as for an API key.
    const window = Math.floor(Date.now() / 60_000);
    const counters = [window, window + 1].map((w) => `otterflo:mcp:rate:run:${runId}:${w}`);
    for (const counter of counters) await t.redis.set(counter, '600', 'PX', 120_000);
    const limited = await list().expect(429);
    expect(limited.body.error).toEqual({ code: 'rate_limited', message: 'This run made too many requests. Try again in a minute.' });
    await t.redis.del(...counters);
    await list().expect(200);

    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await t.redis.exists(`otterflo:mcp:session:${sessionId}`)) === 0 ? true : undefined));
    expect(await t.redis.exists(`otterflo:mcp:sessions:run:${runId}`)).toBe(0);
    await list().expect(401);
  });

  it('answers a held call when the run ends', async () => {
    const { runId, token } = await startedRun();
    const agent = await connect(token);
    const held = call(agent, 'write_file', { path: '/Marketing/held.md', content: 'x' });
    const card = await heldCard('write_file', runId);
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    expect(await held).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'The run ended before anyone answered, so write_file did not run.' }],
      _meta: { otterflo: { approval: 'canceled' } },
    });
    expect((await approvalRow(card.id)).status).toBe('canceled');
  });

  it('takes answers from the signed-in person only: not with an API key', async () => {
    const { runId } = await startedRun();
    const approvalId = await workerCard(runId);
    const refused = await t.browser().post(`/v1/approvals/${approvalId}`).set('authorization', `Bearer ${alex.key}`).send({ decision: 'allow_once' }).expect(403);
    expect(refused.body.error).toEqual({ code: 'forbidden', message: 'Approvals are answered by a signed-in person, not an API key.' });
    // Someone else's key learns nothing of it.
    await t.browser().post(`/v1/approvals/${approvalId}`).set('authorization', `Bearer ${casey.key}`).send({ decision: 'allow_once' }).expect(404);
    expect((await approvalRow(approvalId)).status).toBe('pending');
    expect(await controls(runId)).toEqual([]);
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);
    expect((await controls(runId)).map((control) => [control.type, control.approvalId])).toEqual([['resume', approvalId]]);
  });

  it('refuses a card past its expiresAt with the expired 409, and leaves it as it was', async () => {
    const { runId } = await startedRun();
    const approvalId = await workerCard(runId, { expiresAt: new Date(Date.now() - 1_000).toISOString() });
    const late = await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'always_allow' }).expect(409);
    expect(late.body.error.message).toMatch(/^This approval timed out/);
    expect(await approvalRow(approvalId)).toEqual({ status: 'pending', decision: null });
    expect(await controls(runId)).toEqual([]);
    expect((await personalRules()).map((rule) => rule.tool)).not.toContain('send_invoice');
  });

  it("puts a decision back when it can't reach the run, without saving Always allow", async () => {
    const { runId } = await startedRun();
    const approvalId = await workerCard(runId);
    const streams = t.app.get(RunStreamsService);
    const appendEvent = streams.appendEvent.bind(streams);
    streams.appendEvent = async (...args: Parameters<RunStreamsService['appendEvent']>) => {
      if (args[1] === 'approval.resolved') throw new Error('Redis is down');
      return appendEvent(...args);
    };
    try {
      const failed = await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'always_allow' }).expect(503);
      expect(failed.body.error).toEqual({ code: 'unavailable', message: 'The agent queue is unavailable. Try again in a moment.' });
    } finally {
      streams.appendEvent = appendEvent;
    }
    expect(await approvalRow(approvalId)).toEqual({ status: 'pending', decision: null });
    expect((await personalRules()).map((rule) => rule.tool)).not.toContain('send_invoice');
    expect(await controls(runId)).toEqual([]);

    // Once the queue is back, the same answer goes through, and only then is the rule saved.
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'always_allow' }).expect(200);
    expect((await personalRules()).map((rule) => rule.tool)).toContain('send_invoice');
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/send_invoice?personal=true`).expect(204);
  });

  it("keeps a decision the run's events already have, when only the resume fails", async () => {
    const { runId } = await startedRun();
    const approvalId = await workerCard(runId);
    const streams = t.app.get(RunStreamsService);
    const resume = streams.resume.bind(streams);
    let tries = 0;
    streams.resume = async () => {
      tries++;
      throw new Error('Redis is down');
    };
    try {
      const failed = await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'deny', message: 'No.' }).expect(503);
      expect(failed.body.error.code).toBe('unavailable');
      expect(failed.body.error.message).toMatch(/^Your answer is saved/);
    } finally {
      streams.resume = resume;
    }
    expect(tries).toBe(3);
    expect(await approvalRow(approvalId)).toEqual({ status: 'denied', decision: 'deny' });
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT 1 FROM run_events WHERE run_id = $1 AND type = 'approval.resolved'`, [runId]);
      return rows.length ? true : undefined;
    });
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(409);
  });

  it('keeps up to 64 KiB of a held call\'s input, flags what it cut, and stores any text', async () => {
    const { runId, token } = await startedRun();
    const agent = await connect(token);

    const big = call(agent, 'write_file', { path: '/Marketing/big.md', content: 'line of text\n'.repeat(10_000) });
    const bigCard = await heldCard('write_file', runId);
    expect(bigCard.input).toMatchObject({ path: '/Marketing/big.md', inputTruncated: true });
    expect(Buffer.byteLength(JSON.stringify(bigCard.input))).toBeLessThanOrEqual(64 * 1024);
    expect(String(bigCard.input.content).length).toBeGreaterThan(60_000);
    await alex.agent.post(`/v1/approvals/${bigCard.id}`).send({ decision: 'deny' }).expect(200);
    expect((await big).isError).toBe(true);

    // NUL and half an emoji used to stop every run's events: Postgres refuses them.
    const content = 'y'.repeat(5_000);
    const odd = call(agent, 'write_file', { path: `/Marketing/x\u0000y${LONE}.md`, content });
    const oddCard = await heldCard('write_file', runId);
    expect(oddCard.title).toBe('Save xy�.md');
    expect(oddCard.details).toBe('Otterflo wants to save /Marketing/xy�.md.');
    expect(oddCard.input).toEqual({ path: '/Marketing/xy�.md', content });
    await alex.agent.post(`/v1/approvals/${oddCard.id}`).send({ decision: 'deny' }).expect(200);
    await odd;
    // The run's events carry on.
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  });

  it('takes Allowed or Off for webfetch, never Ask', async () => {
    const path = `/v1/workspaces/${ws}/tool-rules`;
    const refused = await alex.agent.put(path).send({ tool: 'webfetch', rule: 'ask' }).expect(400);
    expect(refused.body.error).toEqual({ code: 'invalid', message: "webfetch can only be Allowed or Off: a sandbox can't ask before each connection." });
    await casey.agent.put(path).send({ tool: 'webfetch', rule: 'ask', personal: true }).expect(400);
    await alex.agent.put(path).send({ tool: 'webfetch', rule: 'off' }).expect(200);
    await casey.agent.put(path).send({ tool: 'webfetch', rule: 'allowed', personal: true }).expect(200);
    await alex.agent.delete(`${path}/webfetch`).expect(204);
    await casey.agent.delete(`${path}/webfetch?personal=true`).expect(204);
  });
});
