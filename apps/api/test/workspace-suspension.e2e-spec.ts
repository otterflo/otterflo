// Suspended workspaces (contracts/product-api.md, "Suspended workspaces"): server admins stop a workspace's
// agents and keep its data. Its runs stop (held ones too), its sessions end, its cloud machines turn off;
// new runs, routines, webhooks, invitations and machines are refused, and so is every other change, plugin call
// and MCP tool call; members still read their files and sync; the host's command does the same from the
// database, and the sweep applies it. The test plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const DANA = `dana.${randomUUID().slice(0, 8)}@otterflo.example`;

describe('suspended workspaces (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: { agent: ReturnType<TestApp['browser']>; userId: string };
  let ws: string;
  let slug: string;
  let general: string;
  let hook: { id: string; hookId: string; secret: string };
  /** Made before the suspension: a task and two API keys. */
  let task: Json;
  let key: string;
  let revocable: string;

  const emit = (runId: string, type: string, data: Record<string, unknown> = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string): Promise<Json> => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  };
  const newChat = async () => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
  const send = (chatId: string) => alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Summarize the week.', agent: { id: 'otterflo' } });
  const controls = async (runId: string) =>
    ((await t.redis.xrange('otterflo:run-control', '-', '+')) as Array<[string, string[]]>)
      .map(([, fields]) => Object.fromEntries(fields.flatMap((_, i) => (i % 2 ? [] : [[fields[i], fields[i + 1]]]))))
      .filter((control) => control.runId === runId);
  const signed = async (body: string) => {
    const { signatureHeader } = await import('../src/routines/lib/signature.js');
    const bytes = Buffer.from(body);
    const res = await fetch(`${t.url}/v1/hooks/${hook.hookId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'otterflo-signature': signatureHeader(hook.secret, bytes, new Date()) },
      body: bytes,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const command = async (argv: string[]) => {
    const { parseCommand, runCommand } = await import('../src/workspaces/lib/suspension-command.js');
    const parsed = parseCommand(argv);
    if (parsed.kind === 'help') throw new Error('help');
    return runCommand(parsed, async (sql, params) => (await t.db.query(sql, params)).rows);
  };
  const sweep = async () => {
    const { SuspensionsService } = await import('../src/suspensions/services/suspensions.service.js');
    return t.app.get(SuspensionsService).applyAll();
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { SERVER_ADMIN_EMAILS: DANA, WORKSPACE_SANDBOX_LIMIT: '1', MACHINES: 'true' } });
    alex = await t.signUp('Alex Morgan');
    const made = await t.createWorkspace(alex.agent, `Acme ${randomUUID().slice(0, 6)}`);
    ws = made.id;
    slug = made.slug;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!.id as string;
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    const agent = t.browser();
    const res = await agent.post('/api/auth/sign-up/email').send({ name: 'Dana Brooks', email: DANA, password: PASSWORD }).expect(200);
    await t.db.query(`UPDATE users SET email_verified = true WHERE id = $1`, [res.body.user.id]);
    dana = { agent, userId: res.body.user.id as string };
    const routine = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'New leads', folder: { teamId: general }, instruction: 'Welcome the lead.', triggers: [{ kind: 'webhook' }] })
        .expect(201)
    ).body as Json;
    hook = { id: routine.id, hookId: routine.triggers[0].hookId, secret: routine.webhookSecret };
    task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general, title: 'Check the reports' }).expect(201)).body as Json;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    revocable = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Old script' }).expect(201)).body.id as string;
  });
  afterAll(async () => {
    await t?.close();
  });

  let working: string;
  let held: string;
  let machineId: string;

  it("suspends a workspace: server admins only; its runs stop, held ones too, its sessions end, its machines turn off", async () => {
    working = (await send(await newChat()).expect(201)).body.runId as string;
    await emit(working, 'run.started');
    await eventually(async () => ((await run(working)).status === 'running' ? true : undefined));
    held = (await send(await newChat()).expect(201)).body.runId as string;
    expect(await t.redis.zrange(`otterflo:runs:held:${ws}`, '0', '-1')).toEqual([held]);
    const session = (await run(working)).sessionId as string;
    machineId = (
      await t.db.query(`INSERT INTO machines (workspace_id, user_id, state, sign_in) VALUES ($1, $2, 'paused', 'signed_in') RETURNING id`, [ws, alex.userId])
    ).rows[0].id as string;

    // The workspace's own owner isn't a server admin here.
    expect((await alex.agent.post(`/v1/server/workspaces/${ws}/suspension`).send({ reason: 'x' }).expect(403)).body.error.code).toBe('forbidden');
    await dana.agent.post(`/v1/server/workspaces/${ws}/suspension`).send({ reason: '' }).expect(400);
    await dana.agent.post(`/v1/server/workspaces/${randomUUID()}/suspension`).send({ reason: 'x' }).expect(404);

    const suspended = (await dana.agent.post(`/v1/server/workspaces/${slug}/suspension`).send({ reason: ' Mining from its sandboxes ' }).expect(201)).body as Json;
    expect(suspended).toEqual({
      id: expect.any(String),
      workspace: { id: ws, name: expect.any(String), slug },
      reason: 'Mining from its sandboxes',
      suspendedAt: expect.any(String),
      suspendedBy: { userId: dana.userId, name: 'Dana Brooks' },
      source: 'web',
      liftedAt: null,
      liftedBy: null,
    });
    expect((await dana.agent.post(`/v1/server/workspaces/${ws}/suspension`).send({ reason: 'Again' }).expect(409)).body.error.code).toBe('conflict');

    // The working run: stopped as a person's Stop does, by Otterflo; its runner ends it.
    expect((await controls(working)).at(-1)).toMatchObject({ runId: working, type: 'stop' });
    await eventually(async () => ((await run(working)).status === 'stopped' ? true : undefined));
    const stopped = (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [working])).rows;
    expect(stopped.map((row) => row.data)).toEqual([{ by: { userId: 'otterflo', name: 'Otterflo' }, reason: 'workspace_suspended' }]);
    await finish(working);
    // The held one never started, and ends at once.
    await eventually(async () => ((await run(held)).finishedAt ? true : undefined));
    expect(await run(held)).toMatchObject({ status: 'stopped', summary: expect.stringMatching(/^Stopped before it started: .+ is suspended\.$/) });
    // Its session ended, its machine is off.
    expect((await t.db.query(`SELECT end_reason FROM agent_sessions WHERE id = $1`, [session])).rows[0].end_reason).toBe('suspended');
    expect((await t.db.query(`SELECT off_reason FROM machines WHERE id = $1`, [machineId])).rows[0].off_reason).toBe('suspended');
    // Doing it again (the sweep) sends nothing new.
    expect(await sweep()).toMatchObject({ runs: 0, sessions: 0 });
  });

  it('refuses new runs from every path, routines, webhooks, invitations and machines, and tells members without why', async () => {
    // In a chat made before (the held run's), a message is refused.
    const refused = (await send((await run(held)).chatId).expect(403)).body.error;
    expect(refused).toMatchObject({ code: 'workspace_suspended', message: expect.stringMatching(/ is suspended, so .*agents can't start runs.* Its files are as they were/) });
    expect((await alex.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(403)).body.error.code).toBe('workspace_suspended');

    // A routine's firing is skipped, not failed; a webhook is refused to its sender.
    const fired = (await alex.agent.post(`/v1/routines/${hook.id}/run`).expect(202)).body as Json;
    expect(fired).toMatchObject({ status: 'skipped', reason: 'suspended' });
    expect((await t.db.query(`SELECT state, consecutive_failures FROM routines WHERE id = $1`, [hook.id])).rows[0]).toMatchObject({ state: 'active' });
    expect(await signed('{"name":"Sam Taylor"}')).toMatchObject({ status: 403, body: { error: { code: 'workspace_suspended' } } });

    // Invitations: refused to members, the usual 404 to anyone else.
    expect((await alex.agent.post(`/v1/workspaces/${ws}/invitations`).send({ email: 'sam@acme.example', role: 'member' }).expect(403)).body.error.code).toBe('workspace_suspended');
    await dana.agent.post(`/v1/workspaces/${ws}/invitations`).send({ email: 'sam@acme.example', role: 'member' }).expect(404);
    // No machine set up while it lasts.
    await t.db.query(`DELETE FROM machines WHERE id = $1`, [machineId]);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/machines/mine`).expect(403)).body.error.code).toBe('workspace_suspended');

    // Members read as before, and see it, never why or by whom.
    expect((await alex.agent.get(`/v1/workspaces/${ws}`).expect(200)).body.suspended).toEqual({ since: expect.any(String) });
    const listed = ((await alex.agent.get('/v1/me').expect(200)).body.workspaces as Json[]).find((item) => item.id === ws)!;
    expect(listed.suspended).toEqual({ since: expect.any(String) });
    expect(JSON.stringify(listed)).not.toContain('Mining');
    await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200);
    await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
  });

  it('refuses every other change, plugin call and MCP tool call; reads, sync and taking access away still work', async () => {
    const change = /is suspended, so nothing in it can be changed here and its agents can't start runs or use tools\. Its files are as they were, and sync still works\.$/;
    // Changes over the API, a design export among them.
    for (const [path, body] of [
      [`/v1/workspaces/${ws}/chats`, {}],
      [`/v1/workspaces/${ws}/tasks`, { teamId: general, title: 'Another' }],
      [`/v1/workspaces/${ws}/api-keys`, { name: 'New script' }],
      [`/v1/workspaces/${ws}/designs/${randomUUID()}/export`, { format: 'png' }],
    ] as const) {
      const refused = await alex.agent.post(path).send(body);
      expect(refused.status, path).toBe(403);
      expect(refused.body.error).toMatchObject({ code: 'workspace_suspended', message: expect.stringMatching(change) });
    }
    // Someone outside it learns nothing.
    await dana.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(404);

    // Over MCP, outside any run: tools are listed, and every call (a plugin's too) answers why.
    const accept = 'application/json, text/event-stream';
    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } };
    const init = await t.browser().post('/mcp').set({ accept, authorization: `Bearer ${key}` }).send(initialize).expect(200);
    const headers = { accept, authorization: `Bearer ${key}`, 'mcp-session-id': init.headers['mcp-session-id'] as string, 'mcp-protocol-version': '2025-06-18' };
    const listed = await t.browser().post('/mcp').set(headers).send({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).expect(200);
    expect((listed.body.result.tools as Json[]).length).toBeGreaterThan(0);
    for (const [id, name, args] of [
      [3, 'list_files', { path: '/' }],
      [4, 'run_plugin_api', { api: 'notion.pages.create', input: {} }],
    ] as const) {
      const called = await t.browser().post('/mcp').set(headers).send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }).expect(200);
      expect(called.body).toMatchObject({ id, result: { isError: true, content: [{ type: 'text', text: expect.stringMatching(change) }] } });
    }

    // Reads and sync, as before; a key revoked, a run stopped.
    await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200);
    await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
    await alex.agent.delete(`/v1/workspaces/${ws}/api-keys/${revocable}`).expect(204);
  });

  it('lists suspensions for server admins, and resumes: nothing stopped starts again', async () => {
    const active = (await dana.agent.get('/v1/server/suspensions').expect(200)).body as Json[];
    expect(active.find((item) => item.workspace.id === ws)).toMatchObject({ reason: 'Mining from its sandboxes', liftedAt: null });
    await alex.agent.get('/v1/server/suspensions').expect(403);

    const lifted = (await dana.agent.delete(`/v1/server/workspaces/${ws}/suspension`).expect(200)).body as Json;
    expect(lifted).toMatchObject({ liftedAt: expect.any(String), liftedBy: { userId: dana.userId, name: 'Dana Brooks' } });
    await dana.agent.delete(`/v1/server/workspaces/${ws}/suspension`).expect(404);
    expect(((await dana.agent.get('/v1/server/suspensions?status=all').expect(200)).body as Json[]).some((item) => item.id === lifted.id)).toBe(true);
    expect((await alex.agent.get(`/v1/workspaces/${ws}`).expect(200)).body.suspended).toBeNull();

    expect((await run(held)).status).toBe('stopped');
    const again = (await send(await newChat()).expect(201)).body.runId as string;
    await alex.agent.post(`/v1/runs/${again}/stop`).expect(202);
    await eventually(async () => ((await run(again)).finishedAt ? true : undefined));
  });

  it("suspends from the host's command, which the sweep applies, and resumes from it", async () => {
    // A run that was working before.
    const going = (await send(await newChat()).expect(201)).body.runId as string;
    await emit(going, 'run.started');
    await eventually(async () => ((await run(going)).status === 'running' ? true : undefined));

    const done = await command(['workspaces', 'suspend', slug, '--reason', 'Spam from its webhooks', '--by', DANA]);
    expect(done.code).toBe(0);
    const [logged, record] = done.lines.map((line) => JSON.parse(line) as Json);
    expect(logged).toMatchObject({ event: 'workspace.suspended', workspaceId: ws, slug, source: 'host', reason: 'Spam from its webhooks', by: { userId: dana.userId } });
    expect(record).toMatchObject({ source: 'host', suspendedBy: { userId: dana.userId, name: 'Dana Brooks' } });
    expect(await command(['workspaces', 'suspend', ws, '--reason', 'Again'])).toMatchObject({ code: 1, error: expect.stringContaining('suspended already') });
    expect(await command(['workspaces', 'suspend', 'nobody-has-this-slug', '--reason', 'x'])).toMatchObject({ code: 1 });
    expect(await command(['workspaces', 'suspend', slug, '--reason', 'x', '--by', 'nobody@elsewhere.example'])).toMatchObject({ code: 1 });

    // Refused at once; the running run stops at the sweep.
    await send((await run(held)).chatId).expect(403);
    expect(await sweep()).toMatchObject({ runs: 1 });
    expect((await controls(going)).at(-1)).toMatchObject({ type: 'stop' });
    await finish(going);
    const listed = await command(['workspaces', 'suspensions']);
    expect(listed.lines.map((line) => JSON.parse(line).workspace.id)).toContain(ws);

    const resumed = await command(['workspaces', 'resume', slug]);
    expect(resumed.code).toBe(0);
    expect(JSON.parse(resumed.lines[1]!)).toMatchObject({ liftedBy: { userId: null, name: "the server's operator" } });
    expect(await command(['workspaces', 'resume', slug])).toMatchObject({ code: 1 });
    const after = (await send(await newChat()).expect(201)).body.runId as string;
    await alex.agent.post(`/v1/runs/${after}/stop`).expect(202);
  });
});
