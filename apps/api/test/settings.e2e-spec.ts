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

  /** A workspace with an owner (Alex), an admin (Jordan) and two members (Sam, Drew). */
  async function workspace(name: string) {
    const alex = await t.signUp('Alex Morgan');
    const jordan = await t.signUp('Jordan Bailey');
    const sam = await t.signUp('Sam Taylor');
    const drew = await t.signUp('Drew Foster');
    const { id } = await t.createWorkspace(alex.agent, name);
    for (const [person, role] of [[jordan, 'admin'], [sam, 'member'], [drew, 'member']] as const) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [id, person.userId, role]);
    }
    return { id, alex, jordan, sam, drew };
  }

  it('gives every workspace a plan, null until billing exists', async () => {
    const alex = await t.signUp('Alex Morgan');
    const created = await alex.agent.post('/v1/workspaces').send({ name: 'Planned' }).expect(201);
    expect(created.body).toMatchObject({ role: 'owner', plan: null });
    const id = created.body.id as string;
    expect((await alex.agent.get(`/v1/workspaces/${id}`).expect(200)).body.plan).toBeNull();
    expect((await alex.agent.patch(`/v1/workspaces/${id}`).send({ name: 'Planned too' }).expect(200)).body.plan).toBeNull();
    const me = await alex.agent.get('/v1/me').expect(200);
    expect(me.body.workspaces).toEqual([{ id, name: 'Planned too', slug: created.body.slug, role: 'owner', plan: null, logo: null, color: null, lastActiveAt: expect.any(String), suspended: null }]);
  });

  it('says when each invitation was sent', async () => {
    const { id, alex } = await workspace('Invites');
    const before = Date.now();
    const sent = await alex.agent.post(`/v1/workspaces/${id}/invitations`).send({ email: 'jamie@example.com', role: 'member' }).expect(201);
    const createdAt = new Date(sent.body.createdAt).getTime();
    expect(createdAt).toBeGreaterThanOrEqual(before - 1_000);
    expect(createdAt).toBeLessThanOrEqual(Date.now());
    const listed = await alex.agent.get(`/v1/workspaces/${id}/invitations`).expect(200);
    expect(listed.body).toEqual([expect.objectContaining({ id: sent.body.id, createdAt: sent.body.createdAt })]);
  });

  it("shows who made each API key and which agent last used it; owners and admins see and revoke everyone's", async () => {
    const { id, alex, jordan, sam } = await workspace('Keys');
    const create = async (person: Person, name: string, workspaceId = id) =>
      (await person.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name }).expect(201)).body as { id: string; key: string };
    const alexKey = await create(alex, 'Laptop');
    const samKey = await create(sam, 'Codex');
    const jordanKey = await create(jordan, 'Nightly');
    const elsewhere = await create(alex, 'Elsewhere', (await t.createWorkspace(alex.agent, 'Other keys')).id);
    const keys = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${id}/api-keys${query}`).expect(200)).body as Key[];

    // By default, the caller's own keys.
    expect(await keys(alex)).toEqual([
      {
        id: alexKey.id,
        name: 'Laptop',
        start: alexKey.key.slice(0, 10),
        createdAt: expect.any(String),
        lastUsedAt: null,
        lastUsedBy: null,
        createdBy: { userId: alex.userId, name: 'Alex Morgan' },
      },
    ]);

    // Owners and admins see everyone's with scope=all, newest first, without secrets.
    const all = await keys(jordan, '?scope=all');
    expect(all.map((key) => [key.name, key.createdBy])).toEqual([
      ['Nightly', { userId: jordan.userId, name: 'Jordan Bailey' }],
      ['Codex', { userId: sam.userId, name: 'Sam Taylor' }],
      ['Laptop', { userId: alex.userId, name: 'Alex Morgan' }],
    ]);
    expect((await keys(alex, '?scope=all')).map((key) => key.id)).toEqual([jordanKey.id, samKey.id, alexKey.id]);
    for (const secret of [alexKey.key, samKey.key, jordanKey.key, elsewhere.key]) expect(JSON.stringify(all)).not.toContain(secret);

    // Members see their own, and only their own.
    expect((await keys(sam)).map((key) => key.id)).toEqual([samKey.id]);
    expect((await keys(sam, '?scope=mine')).map((key) => key.id)).toEqual([samKey.id]);
    expect((await sam.agent.get(`/v1/workspaces/${id}/api-keys?scope=all`).expect(403)).body.error.code).toBe('forbidden');
    await alex.agent.get(`/v1/workspaces/${id}/api-keys?scope=everyone`).expect(400);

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
    await sam.agent.delete(`/v1/workspaces/${id}/api-keys/${alexKey.id}`).expect(404);
    await jordan.agent.delete(`/v1/workspaces/${id}/api-keys/${samKey.id}`).expect(204);
    await t.browser().get('/v1/me').set('authorization', `Bearer ${samKey.key}`).expect(401);
    await alex.agent.delete(`/v1/workspaces/${id}/api-keys/${jordanKey.id}`).expect(204);
    await alex.agent.delete(`/v1/workspaces/${id}/api-keys/${elsewhere.id}`).expect(404);
    expect((await keys(alex, '?scope=all')).map((key) => key.id)).toEqual([alexKey.id]);
  });

  it('says who added each model provider', async () => {
    const { id, alex, jordan, sam } = await workspace('Providers');
    const path = `/v1/workspaces/${id}/model-providers`;
    const anthropic = await alex.agent.post(path).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    expect(anthropic.body.addedBy).toEqual({ userId: alex.userId, name: 'Alex Morgan' });
    const local = await jordan.agent
      .post(path)
      .send({ provider: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', models: ['llama3.3:70b'], label: 'Ollama' })
      .expect(201);
    expect(local.body.addedBy).toEqual({ userId: jordan.userId, name: 'Jordan Bailey' });
    const listed = async () => ((await sam.agent.get(path).expect(200)).body as Array<{ id: string; addedBy: unknown }>).map((p) => [p.id, p.addedBy]);
    expect(await listed()).toEqual([
      [anthropic.body.id, { userId: alex.userId, name: 'Alex Morgan' }],
      [local.body.id, { userId: jordan.userId, name: 'Jordan Bailey' }],
    ]);

    // Providers added before this was recorded, or whose adder was deleted, have none.
    await t.db.query(`UPDATE model_providers SET added_by = NULL WHERE id = $1`, [anthropic.body.id]);
    await t.db.query(`DELETE FROM users WHERE id = $1`, [jordan.userId]);
    expect(await listed()).toEqual([
      [anthropic.body.id, null],
      [local.body.id, null],
    ]);
  });

  it("shows owners and admins other people's own tool rules; members get no overrides", async () => {
    const { id, alex, jordan, sam, drew } = await workspace('Rules');
    const path = `/v1/workspaces/${id}/tool-rules`;
    const rule = (person: Person, tool: string, value: string) => person.agent.put(path).send({ tool, rule: value, personal: true }).expect(200);
    await rule(sam, 'write_file', 'allowed');
    await rule(sam, 'shell', 'ask');
    await rule(drew, 'webfetch', 'off');
    await rule(alex, 'read_file', 'off');
    await alex.agent.put(path).send({ tool: 'restore_version', rule: 'off' }).expect(200);

    const asOwner = (await alex.agent.get(path).expect(200)).body;
    expect(asOwner.personal.map((r: { tool: string }) => r.tool)).toEqual(['read_file']);
    expect(asOwner.overrides).toEqual([
      { tool: 'webfetch', rule: 'off', user: { userId: drew.userId, name: 'Drew Foster', image: null } },
      { tool: 'shell', rule: 'ask', user: { userId: sam.userId, name: 'Sam Taylor', image: null } },
      { tool: 'write_file', rule: 'allowed', user: { userId: sam.userId, name: 'Sam Taylor', image: null } },
    ]);
    const asAdmin = (await jordan.agent.get(path).expect(200)).body;
    expect(asAdmin.overrides.map((o: { tool: string; user: { name: string } }) => [o.user.name, o.tool])).toEqual([
      ['Alex Morgan', 'read_file'],
      ['Drew Foster', 'webfetch'],
      ['Sam Taylor', 'shell'],
      ['Sam Taylor', 'write_file'],
    ]);

    const asMember = (await sam.agent.get(path).expect(200)).body;
    expect(asMember).not.toHaveProperty('overrides');
    expect(asMember.personal.map((r: { tool: string }) => r.tool)).toEqual(['shell', 'write_file']);
    expect(asMember.workspace.map((r: { tool: string }) => r.tool)).toEqual(['restore_version']);

    // People who left are left out.
    await alex.agent.delete(`/v1/workspaces/${id}/members/${drew.userId}`).expect(204);
    expect((await alex.agent.get(path).expect(200)).body.overrides.map((o: { user: { userId: string } }) => o.user.userId)).toEqual([
      sam.userId,
      sam.userId,
    ]);
  });
});
