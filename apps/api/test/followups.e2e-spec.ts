// The agents list and the workspace's switch, the fast model, members' own runs, chats' active
// runs, coding agents' approvals that expire, next_task, Keep and Rewind on the server, move
// tickets, and the public sign-in methods. The test plays the runner where it needs one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type JwkSet, verifyJwt } from '../src/tokens/lib/jwt.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '240';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const AVAILABLE = 'otterflo:agents:available';

describe('follow-ups: agents, reviews, move tickets (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let dana: Person;
  let ws: string;
  let marketing: { id: string; rootId: string };
  let sales: { id: string; rootId: string };
  let storageUrl: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const agents = async (person: Person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/agents`).expect(200)).body as Json[];
  const agentEntry = async (id: string, person: Person = alex) => (await agents(person)).find((agent) => agent.id === id)!;
  const setAgent = (person: Person, id: string, enabled: boolean) => person.agent.patch(`/v1/workspaces/${ws}/agents/${id}`).send({ enabled });
  const newTask = async (title: string, extra: Json = {}) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title, ...extra }).expect(201)).body.id as string;
  const task = async (taskId: string) => (await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body;
  const start = (person: Person, taskId: string, body: Json = { agent: 'otterflo' }) => person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send(body);
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const waitForRun = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = (method: string, path: string) => fetch(`${t.url}/internal/runs${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const contextOf = async (runId: string): Promise<Json> => (await (await internal('GET', `/${runId}/context`)).json()) as Json;
  const settingsPath = () => `/v1/workspaces/${ws}/agent-settings`;
  const report = async (...fields: string[]) => {
    await t.redis.del(AVAILABLE);
    for (const field of fields) await t.redis.hset(AVAILABLE, field, String(Date.now() + 60_000));
  };

  /** The person's storage token, for the storage service (the mock one here). */
  const storageToken = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const storage = async (person: Person, method: string, path: string, body?: unknown, raw?: string) => {
    const res = await fetch(`${storageUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${await storageToken(person)}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Json };
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    casey = await join(await t.signUp('Casey Carter'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t.redis.del(AVAILABLE);
    await t?.close();
  });

  it('tells anyone, signed in or not, which sign-in methods there are', async () => {
    const res = await fetch(`${t.url}/v1/auth/providers`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ google: false, microsoft: false });
  });

  it('lists every agent: kind, logo, what this server can start and why not, models', async () => {
    await report();
    const list = await agents(casey);
    expect(list.find((agent) => agent.id === 'otterflo')).toEqual({
      id: 'otterflo',
      name: 'Otterflo',
      kind: 'builtin',
      logo: null,
      builtIn: true,
      available: true,
      unavailableReason: null,
      enabled: true,
      personalSignIn: false,
      // No provider added yet: the default model, served by the runner's development key, with today's price.
      models: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', price: { input: 2, output: 10 } }],
      modelProviders: ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'],
    });
    expect(list.find((agent) => agent.id === 'chatgpt')).toEqual({
      id: 'chatgpt',
      name: 'ChatGPT',
      kind: 'mcp',
      logo: 'chatgpt',
      builtIn: false,
      available: false,
      unavailableReason: null,
      enabled: true,
      personalSignIn: true,
      models: [],
      modelProviders: [],
    });
    const mcp = list.filter((agent) => agent.kind === 'mcp').map((agent) => agent.name);
    expect(mcp).toEqual([
      'ChatGPT', 'Claude', 'Gemini', 'Grok', 'Grok Bot', 'Muse', 'Kimi', 'DeepSeek', 'Manus', 'Perplexity Computer',
      'Cue', 'Replit Agent', 'Claude Duet', 'OpenClaw', 'Hermes Agent', 'NanoClaw', 'Paperclip',
    ]);
    expect(list.find((agent) => agent.id === 'claude-code')).toMatchObject({ kind: 'coding', logo: 'claude-code', modelProviders: ['anthropic'], available: false });

    // Why a coding agent can't start: no runner runs sandboxes, its image is on none, or it isn't verified.
    const reason = async (id: string) => (await agentEntry(id)).unavailableReason;
    expect(await reason('opencode')).toBe('no_sandbox');
    await report('sandbox:docker|runner-1');
    expect(await reason('opencode')).toBe('not_installed');
    await report('sandbox:docker|runner-1', 'opencode|runner-1', 'codex|runner-1');
    expect(await agentEntry('opencode')).toMatchObject({ available: true, unavailableReason: null });
    // Codex hasn't run a task end to end: its image alone doesn't turn it on.
    expect(await agentEntry('codex')).toMatchObject({ available: false, unavailableReason: 'unverified' });
    expect(await reason('cursor')).toBe('unverified');

    // Models follow the providers the workspace added, by what each agent can use.
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai', apiKey: 'sk-test-openai' }).expect(201);
    const withOpenai = await agents();
    expect(withOpenai.find((agent) => agent.id === 'codex')!.models[0]).toEqual({ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'openai', price: { input: 2, output: 10 } });
    expect(withOpenai.find((agent) => agent.id === 'claude-code')!.models).toEqual([]);
    // Auto first: with more than one model, the built-in agent can pick among them (contracts/model-routing.md, "Auto").
    expect(withOpenai.find((agent) => agent.id === 'otterflo')!.models.map((model: Json) => model.provider)).toEqual(['auto', 'openai', 'openai', 'openai', 'openai']);
    await t.db.query(`DELETE FROM model_providers WHERE workspace_id = $1`, [ws]);
  });

  it('turns agents on and off for the workspace: owners and admins, not the built-in or the default agent', async () => {
    await report('sandbox:docker|runner-1', 'opencode|runner-1');
    await setAgent(casey, 'opencode', false).expect(403);
    expect((await setAgent(alex, 'otterflo', false).expect(400)).body.error.message).toBe("Otterflo is the built-in agent, so it can't be turned off.");
    await setAgent(alex, 'otterflo', true).expect(200);
    await setAgent(alex, 'nobody', false).expect(404);
    await alex.agent.patch(`/v1/workspaces/${ws}/agents/opencode`).send({ enabled: 'no' }).expect(400);

    // A run already going carries on when its agent is turned off.
    const going = (await start(alex, await newTask('Going'), { agent: 'opencode' }).expect(201)).body;
    await emit(going.id, 'run.started', { run: going });
    await waitForRun(going.id, 'running');

    const off = (await setAgent(dana, 'opencode', false).expect(200)).body;
    expect(off).toMatchObject({ id: 'opencode', enabled: false, available: true });
    expect((await agentEntry('opencode', casey)).enabled).toBe(false);
    const turnedOff = 'OpenCode is turned off for this workspace. An owner or admin can turn it on in the agent settings.';
    expect((await start(alex, await newTask('Off'), { agent: 'opencode' }).expect(400)).body.error.message).toBe(turnedOff);
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    expect((await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hi', agent: { id: 'opencode' } }).expect(400)).body.error.message).toBe(turnedOff);
    expect((await alex.agent.patch(settingsPath()).send({ defaultAgent: 'opencode' }).expect(400)).body.error.message).toBe(turnedOff);
    expect((await run(going.id)).status).toBe('running');
    expect((await internal('GET', `/${going.id}/context`)).status).toBe(200);
    await emit(going.id, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await waitForRun(going.id, 'finished');

    // The default agent can't be turned off.
    await setAgent(alex, 'opencode', true).expect(200);
    await alex.agent.patch(settingsPath()).send({ defaultAgent: 'opencode' }).expect(200);
    expect((await setAgent(alex, 'opencode', false).expect(409)).body.error.message).toBe('OpenCode is the default agent. Choose another default agent first.');
    await alex.agent.patch(settingsPath()).send({ defaultAgent: null }).expect(200);
    expect((await alex.agent.patch(settingsPath()).send({ defaultAgent: 'chatgpt' }).expect(400)).body.error.message).toMatch(/works over MCP/);

    // For an assistant over MCP the switch only takes it out of pickers: tasks can still be assigned to it.
    expect((await setAgent(alex, 'chatgpt', false).expect(200)).body).toMatchObject({ kind: 'mcp', enabled: false });
    const assigned = await newTask('For ChatGPT', { assignee: 'agent:chatgpt' });
    expect((await task(assigned)).assignee).toMatchObject({ type: 'agent', id: 'chatgpt', name: 'ChatGPT' });
    await setAgent(alex, 'chatgpt', true).expect(200);
  });

  it("sends the runner each run's fast model and the approval timeout", async () => {
    const started = async (model?: Json) => (await start(alex, await newTask(`Fast ${randomUUID().slice(0, 6)}`), { agent: 'otterflo', ...(model ? { model } : {}) }).expect(201)).body;
    const first = await started();
    expect(await contextOf(first.id)).toMatchObject({
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      // Nothing chosen: the provider's small model.
      fastModel: { provider: 'anthropic', id: 'claude-haiku-5-5' },
      approvalTimeoutSeconds: 240,
    });
    expect((await alex.agent.get(settingsPath()).expect(200)).body.fastModel).toBeNull();
    await casey.agent.patch(settingsPath()).send({ fastModel: { provider: 'anthropic', id: 'claude-opus-5-5' } }).expect(403);
    const chosen = await alex.agent.patch(settingsPath()).send({ fastModel: { provider: 'anthropic', id: 'claude-opus-5-5' } }).expect(200);
    expect(chosen.body.fastModel).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' });
    expect((await contextOf((await started()).id)).fastModel).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' });
    // A fast model on another provider than the run's is not used: that provider's small model, else the run's model.
    expect((await contextOf((await started({ provider: 'openai', id: 'gpt-6.2-sol' })).id)).fastModel).toEqual({ provider: 'openai', id: 'gpt-6-luna' });
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', models: ['local-model'] }).expect(201);
    expect((await contextOf((await started({ provider: 'openai-compatible', id: 'local-model' })).id)).fastModel).toEqual({ provider: 'openai-compatible', id: 'local-model' });
    await alex.agent.patch(settingsPath()).send({ fastModel: { provider: 'nope', id: 'x' } }).expect(400);
    await alex.agent.patch(settingsPath()).send({ fastModel: null }).expect(200);
    await t.db.query(`DELETE FROM model_providers WHERE workspace_id = $1`, [ws]);
  });

  it('lets every member list the runs they started', async () => {
    const mine = (await start(casey, await newTask('Casey runs it')).expect(201)).body;
    await casey.agent.get(`/v1/workspaces/${ws}/runs`).expect(403);
    const own = (await casey.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me`).expect(200)).body as Json[];
    expect(own.map((item) => item.id)).toEqual([mine.id]);
    expect((await casey.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me&status=active`).expect(200)).body.map((item: Json) => item.id)).toEqual([mine.id]);
    expect((await casey.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me&status=finished`).expect(200)).body).toEqual([]);
    await casey.agent.get(`/v1/workspaces/${ws}/runs?startedBy=casey`).expect(400);
    // Alex's own list leaves Casey's run out; the whole list has it.
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/runs?startedBy=me`).expect(200)).body as Json[]).some((item) => item.id === mine.id)).toBe(false);
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/runs`).expect(200)).body as Json[]).some((item) => item.id === mine.id)).toBe(true);
    await casey.agent.post(`/v1/runs/${mine.id}/stop`).expect(202);
  });

  it('shows the run going in each chat', async () => {
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const chats = async () => (await casey.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[];
    expect((await chats()).find((chat) => chat.id === chatId)!.activeRun).toBeNull();
    const runId = (await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    expect((await chats()).find((chat) => chat.id === chatId)!.activeRun).toEqual({ id: runId, status: 'queued' });
    await emit(runId, 'run.started', {});
    await waitForRun(runId, 'running');
    expect((await casey.agent.get(`/v1/chats/${chatId}`).expect(200)).body.activeRun).toEqual({ id: runId, status: 'running' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Hi.', usage: ZERO, changedFiles: [] });
    await waitForRun(runId, 'finished');
    expect((await chats()).find((chat) => chat.id === chatId)!.activeRun).toBeNull();
  });

  it("expires a coding agent's approval nobody answered, unless the person just did", async () => {
    await report('sandbox:docker|runner-1', 'opencode|runner-1');
    const created = (await start(alex, await newTask('Ask twice'), { agent: 'opencode' }).expect(201)).body;
    await emit(created.id, 'run.started', { run: created });
    await waitForRun(created.id, 'running');
    const ask = async () => {
      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 240_000).toISOString();
      await emit(created.id, 'approval.requested', {
        approval: { id, runId: created.id, tool: 'shell', title: 'Run npm test', details: 'OpenCode wants to run npm test.', input: { command: 'npm test' }, requestedFor: alex.userId, createdAt: new Date().toISOString(), status: 'pending', expiresAt },
      });
      await waitForRun(created.id, 'waiting_approval');
      return { id, expiresAt };
    };

    const first = await ask();
    // The card says when it expires, like the calls the MCP server holds.
    const cards = (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
    expect(cards.find((card) => card.id === first.id)!.expiresAt).toBe(first.expiresAt);
    expect((await fetch(`${t.url}/internal/runs/${created.id}/approvals/${first.id}/expire`, { method: 'POST' })).status).toBe(401);
    expect((await internal('POST', `/${created.id}/approvals/not-an-id/expire`)).status).toBe(404);
    const expired = await internal('POST', `/${created.id}/approvals/${first.id}/expire`);
    expect(expired.status).toBe(200);
    expect(await expired.json()).toEqual({ status: 'expired', decision: null, message: null, expired: 1 });
    await waitForRun(created.id, 'running');
    expect((await t.db.query(`SELECT status FROM approvals WHERE id = $1`, [first.id])).rows[0].status).toBe('expired');
    expect((await alex.agent.post(`/v1/approvals/${first.id}`).send({ decision: 'allow_once' }).expect(409)).body.error.message).toMatch(/timed out/);

    // The person answered just before the runner gave up: their answer counts.
    const second = await ask();
    await alex.agent.post(`/v1/approvals/${second.id}`).send({ decision: 'deny', message: 'Not now.' }).expect(200);
    expect(await (await internal('POST', `/${created.id}/approvals/${second.id}/expire`)).json()).toEqual({ status: 'denied', decision: 'deny', message: 'Not now.', expired: 1 });
    await emit(created.id, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await waitForRun(created.id, 'finished');
  });

  it('skips tasks an agent run is working on in next_task', async () => {
    const busy = await newTask('Busy', { assignee: 'agent:chatgpt', priority: 'urgent' });
    const free = await newTask('Free', { assignee: 'agent:chatgpt', priority: 'low' });
    const working = (await start(alex, busy).expect(201)).body;
    // Someone hands the task to ChatGPT while the run works on it.
    await alex.agent.patch(`/v1/tasks/${busy}?workspaceId=${ws}`).send({ assignee: 'agent:chatgpt' }).expect(200);
    const client = new Client({ name: 'chatgpt', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${alex.key}` } } }));
    clients.push(client);
    const next = async () => JSON.parse(((await client.callTool({ name: 'next_task', arguments: {} })) as { content: Array<{ text: string }> }).content[0]!.text);
    expect((await next()).task.id).toBe(free);
    await alex.agent.post(`/v1/runs/${working.id}/stop`).expect(202);
    await waitForRun(working.id, 'stopped');
    expect((await next()).task.id).toBe(busy);
  });

  it('keeps Keep and Rewind per person and file, on the server', async () => {
    const created = await storage(alex, 'POST', `/v1/files?parentId=${marketing.rootId}&name=plan.md`, undefined, '# Plan');
    expect(created.status).toBe(201);
    const nodeId = created.body.node.id as string;
    expect((await storage(alex, 'PUT', `/v1/nodes/${nodeId}/content?baseVersion=1`, undefined, '# Plan v2')).status).toBe(200);
    const reviews = `/v1/workspaces/${ws}/file-reviews`;
    const claude = { id: 'claude-code', name: 'Claude Code' };

    const kept = await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 2, decision: 'kept', agent: claude }).expect(200);
    expect(kept.body).toEqual({ nodeId, version: 2, decision: 'kept', agent: claude, rewoundTo: null, decidedAt: expect.any(String) });
    // An older version changes nothing; the same version takes the new decision.
    expect((await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 1, decision: 'kept' }).expect(200)).body).toMatchObject({ version: 2, agent: claude });
    const rewound = await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 2, decision: 'rewound', agent: claude, rewoundTo: 1 }).expect(200);
    expect(rewound.body).toMatchObject({ version: 2, decision: 'rewound', rewoundTo: 1 });

    await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 3, decision: 'kept' }).expect(400);
    await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 2, decision: 'kept', rewoundTo: 1 }).expect(400);
    await alex.agent.put(`${reviews}/${nodeId}`).send({ version: 2, decision: 'maybe' }).expect(400);
    await alex.agent.put(`${reviews}/${randomUUID()}`).send({ version: 1, decision: 'kept' }).expect(404);
    await alex.agent.put(`${reviews}/${marketing.rootId}`).send({ version: 1, decision: 'kept' }).expect(400);

    // Reviews are each person's own.
    expect((await alex.agent.get(reviews).expect(200)).body).toEqual([rewound.body]);
    expect((await alex.agent.get(`${reviews}?nodeIds=${nodeId},${randomUUID()}`).expect(200)).body).toHaveLength(1);
    await alex.agent.get(`${reviews}?nodeIds=nope`).expect(400);
    expect((await casey.agent.get(reviews).expect(200)).body).toEqual([]);
    expect((await casey.agent.put(`${reviews}/${nodeId}`).send({ version: 1, decision: 'kept' }).expect(200)).body).toMatchObject({ version: 1 });
    expect((await alex.agent.get(reviews).expect(200)).body[0]).toMatchObject({ version: 2, decision: 'rewound' });
    // People review only files they can see: Casey isn't in Sales; Dana, an admin, sees every team folder.
    const salesFile = await storage(alex, 'POST', `/v1/files?parentId=${sales.rootId}&name=pipeline.md`, undefined, 'Deals');
    await casey.agent.put(`${reviews}/${salesFile.body.node.id}`).send({ version: 1, decision: 'kept' }).expect(404);
    await dana.agent.put(`${reviews}/${salesFile.body.node.id}`).send({ version: 1, decision: 'kept' }).expect(200);
  });

  it('gives a move ticket for a move between team folders the person can change, and storage takes only that move', async () => {
    const file = (await storage(alex, 'POST', `/v1/files?parentId=${marketing.rootId}&name=brief.md`, undefined, 'Brief')).body.node;
    const archive = (await storage(alex, 'POST', '/v1/nodes', { parentId: sales.rootId, name: 'Archive', kind: 'folder' })).body;
    const other = (await storage(alex, 'POST', `/v1/files?parentId=${marketing.rootId}&name=other.md`, undefined, 'Other')).body.node;
    const tickets = `/v1/workspaces/${ws}/move-tickets`;

    const issued = await alex.agent.post(tickets).send({ nodeId: file.id, parentId: archive.id }).expect(201);
    const jwks = (await (await fetch(`${t.url}/.well-known/jwks.json`)).json()) as JwkSet;
    const claims = verifyJwt(issued.body.ticket, jwks, { issuer: 'otterflo-api', audience: 'otterflo-storage:move' });
    expect(claims).toMatchObject({ sub: alex.userId, ws, node: file.id, fromRoot: marketing.rootId, to: archive.id, toRoot: sales.rootId });
    expect((claims.exp as number) - (claims.iat as number)).toBe(120);
    expect(Date.parse(issued.body.expiresAt)).toBe((claims.exp as number) * 1000);
    // It is not an access token.
    expect(() => verifyJwt(issued.body.ticket, jwks, { issuer: 'otterflo-api', audience: 'otterflo-storage' })).toThrow(/audience/);

    // The storage service needs the ticket, for exactly this move.
    expect(await storage(alex, 'PATCH', `/v1/nodes/${file.id}`, { parentId: archive.id })).toMatchObject({ status: 403, body: { error: { code: 'cross_root_move' } } });
    expect(await storage(alex, 'PATCH', `/v1/nodes/${other.id}`, { parentId: archive.id, moveTicket: issued.body.ticket })).toMatchObject({
      status: 403,
      body: { error: { code: 'invalid_move_ticket' } },
    });
    const moved = await storage(alex, 'PATCH', `/v1/nodes/${file.id}`, { parentId: archive.id, moveTicket: issued.body.ticket });
    expect(moved).toMatchObject({ status: 200, body: { rootId: sales.rootId, path: '/Sales/Archive/brief.md' } });

    // A signed-in person's own My files is theirs to move from: into a team folder with a ticket.
    const mine = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.myFilesRootId as string;
    const note = (await storage(alex, 'POST', `/v1/files?parentId=${mine}&name=note.md`, undefined, 'Note')).body.node;
    const out = await alex.agent.post(tickets).send({ nodeId: note.id, parentId: archive.id }).expect(201);
    expect(await storage(alex, 'PATCH', `/v1/nodes/${note.id}`, { parentId: archive.id, moveTicket: out.body.ticket })).toMatchObject({
      status: 200,
      body: { rootId: sales.rootId, path: '/Sales/Archive/note.md' },
    });
    // Another person's My files stays out of reach.
    await casey.agent.post(tickets).send({ nodeId: note.id, parentId: mine }).expect(404);

    // What the API refuses.
    expect((await alex.agent.post(tickets).send({ nodeId: other.id, parentId: marketing.rootId }).expect(400)).body.error.message).toMatch(/same team folder/);
    await alex.agent.post(tickets).send({ nodeId: marketing.rootId, parentId: archive.id }).expect(400);
    await alex.agent.post(tickets).send({ nodeId: other.id, parentId: file.id }).expect(400);
    await alex.agent.post(tickets).send({ nodeId: randomUUID(), parentId: archive.id }).expect(404);
    await alex.agent.post(tickets).send({ nodeId: 'nope', parentId: archive.id }).expect(400);
    // Casey can't change Sales, so its folder doesn't exist for him.
    await casey.agent.post(tickets).send({ nodeId: other.id, parentId: archive.id }).expect(404);
  });
});
