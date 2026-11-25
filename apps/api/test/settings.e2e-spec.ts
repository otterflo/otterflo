// What the settings screens read: workspace plans, when invitations went out, who made each
// API key and which agent last used it, who added model providers, and other people's tool rules.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Key = { id: string; name: string; lastUsedAt: string | null; lastUsedBy: { id: string; name: string } | null; createdBy: { userId: string; name: string } };

const ACCEPT = 'application/json, text/event-stream';
const initialize = (client: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client, version: '1' } },
});

describe('settings screens (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  /** A workspace with an owner (Priya), an admin (Alex) and two members (Sam, Lee). */
  async function workspace(name: string) {
    const priya = await t.signUp('Priya Shah');
    const alex = await t.signUp('Alex Kim');
    const sam = await t.signUp('Sam Lee');
    const lee = await t.signUp('Lee Park');
    const { id } = await t.createWorkspace(priya.agent, name);
    for (const [person, role] of [[alex, 'admin'], [sam, 'member'], [lee, 'member']] as const) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [id, person.userId, role]);
    }
    return { id, priya, alex, sam, lee };
  }

  it('gives every workspace a plan, null until billing exists', async () => {
    const priya = await t.signUp('Priya Shah');
    const created = await priya.agent.post('/v1/workspaces').send({ name: 'Planned' }).expect(201);
    expect(created.body).toMatchObject({ role: 'owner', plan: null });
    const id = created.body.id as string;
    expect((await priya.agent.get(`/v1/workspaces/${id}`).expect(200)).body.plan).toBeNull();
    expect((await priya.agent.patch(`/v1/workspaces/${id}`).send({ name: 'Planned too' }).expect(200)).body.plan).toBeNull();
    const me = await priya.agent.get('/v1/me').expect(200);
    expect(me.body.workspaces).toEqual([{ id, name: 'Planned too', slug: created.body.slug, role: 'owner', plan: null, logo: null, color: null, lastActiveAt: expect.any(String) }]);
  });

  it('says when each invitation was sent', async () => {
    const { id, priya } = await workspace('Invites');
    const before = Date.now();
    const sent = await priya.agent.post(`/v1/workspaces/${id}/invitations`).send({ email: 'kai@example.com', role: 'member' }).expect(201);
    const createdAt = new Date(sent.body.createdAt).getTime();
    expect(createdAt).toBeGreaterThanOrEqual(before - 1_000);
    expect(createdAt).toBeLessThanOrEqual(Date.now());
    const listed = await priya.agent.get(`/v1/workspaces/${id}/invitations`).expect(200);
    expect(listed.body).toEqual([expect.objectContaining({ id: sent.body.id, createdAt: sent.body.createdAt })]);
  });

  it("shows who made each API key and which agent last used it; owners and admins see and revoke everyone's", async () => {
    const { id, priya, alex, sam } = await workspace('Keys');
    const create = async (person: Person, name: string, workspaceId = id) =>
      (await person.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name }).expect(201)).body as { id: string; key: string };
    const priyaKey = await create(priya, 'Laptop');
    const samKey = await create(sam, 'Codex');
    const alexKey = await create(alex, 'Nightly');
    const elsewhere = await create(priya, 'Elsewhere', (await t.createWorkspace(priya.agent, 'Other keys')).id);
    const keys = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${id}/api-keys${query}`).expect(200)).body as Key[];

    // By default, the caller's own keys.
    expect(await keys(priya)).toEqual([
      {
        id: priyaKey.id,
        name: 'Laptop',
        start: priyaKey.key.slice(0, 10),
        createdAt: expect.any(String),
        lastUsedAt: null,
        lastUsedBy: null,
        createdBy: { userId: priya.userId, name: 'Priya Shah' },
      },
    ]);

    // Owners and admins see everyone's with scope=all, newest first, without secrets.
    const all = await keys(alex, '?scope=all');
    expect(all.map((key) => [key.name, key.createdBy])).toEqual([
      ['Nightly', { userId: alex.userId, name: 'Alex Kim' }],
      ['Codex', { userId: sam.userId, name: 'Sam Lee' }],
      ['Laptop', { userId: priya.userId, name: 'Priya Shah' }],
    ]);
    expect((await keys(priya, '?scope=all')).map((key) => key.id)).toEqual([alexKey.id, samKey.id, priyaKey.id]);
    for (const secret of [priyaKey.key, samKey.key, alexKey.key, elsewhere.key]) expect(JSON.stringify(all)).not.toContain(secret);

    // Members see their own, and only their own.
    expect((await keys(sam)).map((key) => key.id)).toEqual([samKey.id]);
    expect((await keys(sam, '?scope=mine')).map((key) => key.id)).toEqual([samKey.id]);
    expect((await sam.agent.get(`/v1/workspaces/${id}/api-keys?scope=all`).expect(403)).body.error.code).toBe('forbidden');
    await priya.agent.get(`/v1/workspaces/${id}/api-keys?scope=everyone`).expect(400);

    // The agent that last used a key comes from its MCP client; plain REST clears it.
    const lastUse = async () => (await keys(sam)).find((key) => key.id === samKey.id)!;
    await t.browser().post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${samKey.key}` }).send(initialize('claude-code')).expect(200);
    expect((await lastUse()).lastUsedBy).toEqual({ id: 'claude-code', name: 'Claude Code' });
    expect(await eventually(async () => (await lastUse()).lastUsedAt ?? undefined)).toEqual(expect.any(String));
    await t.browser().get('/v1/me').set('authorization', `Bearer ${samKey.key}`).expect(200);
    expect((await lastUse()).lastUsedBy).toBeNull();
    const codex = await t.browser().post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${samKey.key}` }).send(initialize('codex-mcp-client')).expect(200);
    expect((await lastUse()).lastUsedBy).toEqual({ id: 'codex', name: 'Codex' });
    // Later calls in the session are the same client.
    await t.browser().get('/v1/me').set('authorization', `Bearer ${samKey.key}`).expect(200);
    await t.browser()
      .post('/mcp')
      .set({ accept: ACCEPT, authorization: `Bearer ${samKey.key}`, 'mcp-session-id': codex.headers['mcp-session-id'], 'mcp-protocol-version': '2025-06-18' })
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      .expect(200);
    expect((await lastUse()).lastUsedBy).toEqual({ id: 'codex', name: 'Codex' });

    // Members can't revoke other people's keys; owners and admins can revoke any.
    await sam.agent.delete(`/v1/workspaces/${id}/api-keys/${priyaKey.id}`).expect(404);
    await alex.agent.delete(`/v1/workspaces/${id}/api-keys/${samKey.id}`).expect(204);
    await t.browser().get('/v1/me').set('authorization', `Bearer ${samKey.key}`).expect(401);
    await priya.agent.delete(`/v1/workspaces/${id}/api-keys/${alexKey.id}`).expect(204);
    await priya.agent.delete(`/v1/workspaces/${id}/api-keys/${elsewhere.id}`).expect(404);
    expect((await keys(priya, '?scope=all')).map((key) => key.id)).toEqual([priyaKey.id]);
  });

  it('says who added each model provider', async () => {
    const { id, priya, alex, sam } = await workspace('Providers');
    const path = `/v1/workspaces/${id}/model-providers`;
    const anthropic = await priya.agent.post(path).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    expect(anthropic.body.addedBy).toEqual({ userId: priya.userId, name: 'Priya Shah' });
    const local = await alex.agent
      .post(path)
      .send({ provider: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', models: ['llama3.3:70b'], label: 'Ollama' })
      .expect(201);
    expect(local.body.addedBy).toEqual({ userId: alex.userId, name: 'Alex Kim' });
    const listed = async () => ((await sam.agent.get(path).expect(200)).body as Array<{ id: string; addedBy: unknown }>).map((p) => [p.id, p.addedBy]);
    expect(await listed()).toEqual([
      [anthropic.body.id, { userId: priya.userId, name: 'Priya Shah' }],
      [local.body.id, { userId: alex.userId, name: 'Alex Kim' }],
    ]);

    // Providers added before this was recorded, or whose adder was deleted, have none.
    await t.db.query(`UPDATE model_providers SET added_by = NULL WHERE id = $1`, [anthropic.body.id]);
    await t.db.query(`DELETE FROM users WHERE id = $1`, [alex.userId]);
    expect(await listed()).toEqual([
      [anthropic.body.id, null],
      [local.body.id, null],
    ]);
  });

  it("shows owners and admins other people's own tool rules; members get no overrides", async () => {
    const { id, priya, alex, sam, lee } = await workspace('Rules');
    const path = `/v1/workspaces/${id}/tool-rules`;
    const rule = (person: Person, tool: string, value: string) => person.agent.put(path).send({ tool, rule: value, personal: true }).expect(200);
    await rule(sam, 'write_file', 'allowed');
    await rule(sam, 'shell', 'ask');
    await rule(lee, 'webfetch', 'off');
    await rule(priya, 'read_file', 'off');
    await priya.agent.put(path).send({ tool: 'restore_version', rule: 'off' }).expect(200);

    const asOwner = (await priya.agent.get(path).expect(200)).body;
    expect(asOwner.personal.map((r: { tool: string }) => r.tool)).toEqual(['read_file']);
    expect(asOwner.overrides).toEqual([
      { tool: 'webfetch', rule: 'off', user: { userId: lee.userId, name: 'Lee Park', image: null } },
      { tool: 'shell', rule: 'ask', user: { userId: sam.userId, name: 'Sam Lee', image: null } },
      { tool: 'write_file', rule: 'allowed', user: { userId: sam.userId, name: 'Sam Lee', image: null } },
    ]);
    const asAdmin = (await alex.agent.get(path).expect(200)).body;
    expect(asAdmin.overrides.map((o: { tool: string; user: { name: string } }) => [o.user.name, o.tool])).toEqual([
      ['Lee Park', 'webfetch'],
      ['Priya Shah', 'read_file'],
      ['Sam Lee', 'shell'],
      ['Sam Lee', 'write_file'],
    ]);

    const asMember = (await sam.agent.get(path).expect(200)).body;
    expect(asMember).not.toHaveProperty('overrides');
    expect(asMember.personal.map((r: { tool: string }) => r.tool)).toEqual(['shell', 'write_file']);
    expect(asMember.workspace.map((r: { tool: string }) => r.tool)).toEqual(['restore_version']);

    // People who left are left out.
    await priya.agent.delete(`/v1/workspaces/${id}/members/${lee.userId}`).expect(204);
    expect((await priya.agent.get(path).expect(200)).body.overrides.map((o: { user: { userId: string } }) => o.user.userId)).toEqual([
      sam.userId,
      sam.userId,
    ]);
  });
});
