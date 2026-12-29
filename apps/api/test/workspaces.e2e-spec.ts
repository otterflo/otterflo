import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

describe('workspaces and teams (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('serves health, the JWK Set and the OpenAPI document without auth', async () => {
    const http = t.browser();
    await http.get('/health').expect(200, { status: 'ok' });

    const jwks = await http.get('/.well-known/jwks.json').expect(200);
    expect(jwks.headers['cache-control']).toBe('public, max-age=60');
    expect(jwks.body.keys.length).toBeGreaterThan(0);
    for (const key of jwks.body.keys) {
      expect(key).toEqual({ kty: 'OKP', crv: 'Ed25519', alg: 'EdDSA', use: 'sig', kid: expect.any(String), x: expect.any(String) });
    }

    const doc = await http.get('/docs/openapi.json').expect(200);
    expect(doc.body.info.title).toBe('Otterflo API');
    expect(Object.keys(doc.body.paths)).toEqual(
      expect.arrayContaining(['/v1/me', '/v1/workspaces', '/v1/workspaces/{id}/teams', '/v1/workspaces/{id}/invitations']),
    );
    await http.get('/docs').expect(200);
  });

  it('answers in the contract error format', async () => {
    const http = t.browser();
    const unauthenticated = await http.get('/v1/me').expect(401);
    expect(unauthenticated.body).toEqual({ error: { code: 'unauthorized', message: expect.any(String) } });

    const { agent } = await t.signUp();
    const invalid = await agent.post('/v1/workspaces').send({ name: '', extra: 1 }).expect(400);
    expect(invalid.body.error.code).toBe('invalid');
    expect(invalid.body.error.message).toMatch(/name/);

    const badJson = await agent.post('/v1/workspaces').set('content-type', 'application/json').send('{"name":').expect(400);
    expect(badJson.body.error.code).toBe('invalid');

    await agent.get('/v1/workspaces/not-a-uuid').expect(404);
    const missing = await agent.get('/v1/workspaces/00000000-0000-4000-8000-000000000000').expect(404);
    expect(missing.body).toEqual({ error: { code: 'not_found', message: 'Workspace not found.' } });
  });

  it('creates a workspace with its storage workspace and General folder, and makes it active', async () => {
    const { agent, userId } = await t.signUp('Alex Morgan');
    const me0 = await agent.get('/v1/me').expect(200);
    expect(me0.body).toEqual({
      user: { id: userId, name: 'Alex Morgan', email: expect.any(String), image: null },
      workspaces: [],
      activeWorkspaceId: null,
      serverAdmin: false,
      view: 'simple',
    });

    const created = await agent.post('/v1/workspaces').send({ name: 'Acme Trading' }).expect(201);
    expect(created.body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Acme Trading',
      slug: expect.stringMatching(/^acme-trading/),
      role: 'owner',
      plan: null,
      logo: null,
      color: null,
      suspended: null,
      createdAt: expect.any(String),
    });
    const workspaceId = created.body.id as string;

    // The storage side exists, with the General folder as a share root.
    expect(t.storage.workspaces.has(workspaceId)).toBe(true);
    const roots = [...t.storage.nodes.values()].filter((n) => n.workspaceId === workspaceId && n.parentId === null);
    expect(roots.map((r) => r.name)).toEqual(['General']);

    const me = await agent.get('/v1/me').expect(200);
    expect(me.body.activeWorkspaceId).toBe(workspaceId);
    expect(me.body.workspaces).toEqual([{ id: workspaceId, name: 'Acme Trading', slug: created.body.slug, role: 'owner', plan: null, logo: null, color: null, lastActiveAt: null, suspended: null }]);

    const teams = await agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200);
    expect(teams.body).toEqual([
      // General starts saffron, with the house.
      { id: expect.any(String), name: 'General', key: 'GEN', color: 'saffron', icon: 'home', customIcon: null, rootId: roots[0]!.id, isGeneral: true, memberCount: 1, isMember: true },
    ]);

    const members = await agent.get(`/v1/workspaces/${workspaceId}/members`).expect(200);
    expect(members.body).toEqual([
      { userId, name: 'Alex Morgan', email: expect.any(String), image: null, role: 'owner', teamIds: [], lastActiveAt: expect.any(String) },
    ]);
  });

  it('keeps slugs unique and lets owners rename the workspace', async () => {
    const { agent } = await t.signUp();
    const first = await t.createWorkspace(agent, 'Acme Studio');
    const second = await t.createWorkspace(agent, 'Acme Studio');
    expect(second.slug).not.toBe(first.slug);

    const taken = await agent.post('/v1/workspaces').send({ name: 'Other', slug: first.slug }).expect(409);
    expect(taken.body.error.code).toBe('conflict');
    await agent.post('/v1/workspaces').send({ name: 'Other', slug: 'Not A Slug' }).expect(400);

    const renamed = await agent.patch(`/v1/workspaces/${second.id}`).send({ name: 'Acme Labs', slug: 'acme-labs-e2e' }).expect(200);
    expect(renamed.body).toMatchObject({ id: second.id, name: 'Acme Labs', slug: 'acme-labs-e2e', role: 'owner' });
    await agent.patch(`/v1/workspaces/${second.id}`).send({ slug: first.slug }).expect(409);
    // Neither can be taken away.
    await agent.patch(`/v1/workspaces/${second.id}`).send({ name: null }).expect(400);
    await agent.patch(`/v1/workspaces/${second.id}`).send({ slug: null }).expect(400);
    const fetched = await agent.get(`/v1/workspaces/${second.id}`).expect(200);
    expect(fetched.body.name).toBe('Acme Labs');
  });

  it('refuses Better Auth endpoints that would skip the storage service', async () => {
    const { agent } = await t.signUp();
    const res = await agent.post('/api/auth/organization/create').send({ name: 'Sneaky', slug: 'sneaky-e2e' }).expect(404);
    expect(res.body.message).toMatch(/POST \/v1\/workspaces/);
    const { id } = await t.createWorkspace(agent);
    await agent.post('/api/auth/organization/create-team').send({ name: 'Sneaky', organizationId: id }).expect(404);
  });

  it('manages teams and their folders, owners and admins only', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent);

    const created = await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      name: 'Marketing',
      key: 'MKT',
      color: 'violet',
      icon: 'megaphone',
      customIcon: null,
      rootId: expect.any(String),
      isGeneral: false,
      memberCount: 1,
      isMember: true,
    });
    const team = created.body as { id: string; rootId: string };
    expect(t.storage.nodes.get(team.rootId)?.name).toBe('Marketing');

    // Names are folder names: unique regardless of case.
    const duplicate = await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'marketing', color: 'red' }).expect(409);
    expect(duplicate.body.error.code).toBe('conflict');
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'a/b', color: 'red' }).expect(400);
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Sales', color: 'teal' }).expect(400);

    // Renaming a team renames its folder.
    const renamed = await owner.agent.patch(`/v1/workspaces/${workspaceId}/teams/${team.id}`).send({ name: 'Growth', color: 'orange' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'Growth', color: 'orange', rootId: team.rootId });
    expect(t.storage.nodes.get(team.rootId)?.name).toBe('Growth');

    // A member can read teams but not change them.
    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    const seen = await member.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200);
    expect(seen.body.map((x: { name: string; isMember: boolean; memberCount: number }) => [x.name, x.isMember, x.memberCount])).toEqual([
      ['General', true, 2],
      ['Growth', false, 1],
    ]);
    const denied = await member.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Sales', color: 'red' }).expect(403);
    expect(denied.body.error.code).toBe('forbidden');
    await member.agent.patch(`/v1/workspaces/${workspaceId}/teams/${team.id}`).send({ name: 'Mine' }).expect(403);

    // Team membership.
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams/${team.id}/members`).send({ userId: member.userId }).expect(204);
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams/${team.id}/members`).send({ userId: member.userId }).expect(204);
    let teams = await member.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200);
    expect(teams.body.find((x: { id: string }) => x.id === team.id)).toMatchObject({ isMember: true, memberCount: 2 });

    await owner.agent.delete(`/v1/workspaces/${workspaceId}/teams/${team.id}/members/${member.userId}`).expect(204);
    teams = await member.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200);
    expect(teams.body.find((x: { id: string }) => x.id === team.id)).toMatchObject({ isMember: false, memberCount: 1 });

    const general = teams.body.find((x: { isGeneral: boolean }) => x.isGeneral) as { id: string };
    const leaveGeneral = await owner.agent.delete(`/v1/workspaces/${workspaceId}/teams/${general.id}/members/${member.userId}`).expect(400);
    expect(leaveGeneral.body.error.code).toBe('invalid');

    // Only workspace members can join teams.
    const stranger = await t.signUp('Jordan Bailey');
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams/${team.id}/members`).send({ userId: stranger.userId }).expect(404);
    await stranger.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(404);
  });

  it('gives teams an icon from their name, or the one picked', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent);
    const teams = `/v1/workspaces/${workspaceId}/teams`;
    // The sample teams' icons.
    for (const [name, icon] of [
      ['Marketing', 'megaphone'],
      ['Sales', 'chart'],
      ['Development', 'code'],
      ['Customer data', 'data'],
      ['Customer success', 'support'],
      ['Book club', 'people'],
    ]) {
      expect((await owner.agent.post(teams).send({ name, color: 'red' }).expect(201)).body.icon).toBe(icon);
    }
    const picked = await owner.agent.post(teams).send({ name: 'Studio', color: 'violet', icon: 'design' }).expect(201);
    expect(picked.body.icon).toBe('design');
    const changed = await owner.agent.patch(`${teams}/${picked.body.id}`).send({ icon: 'money' }).expect(200);
    expect(changed.body).toMatchObject({ name: 'Studio', color: 'violet', icon: 'money' });
    await owner.agent.patch(`${teams}/${picked.body.id}`).send({ icon: 'rocket-ship' }).expect(400);
    await owner.agent.post(teams).send({ name: 'Ops', color: 'red', icon: 'nope' }).expect(400);
    // General can change its icon and color like any team.
    const general = (await owner.agent.get(teams).expect(200)).body.find((team: { isGeneral: boolean }) => team.isGeneral);
    expect((await owner.agent.patch(`${teams}/${general.id}`).send({ icon: 'briefcase', color: 'indigo' }).expect(200)).body).toMatchObject({ icon: 'briefcase', color: 'indigo' });
  });

  it('answers 503 storage_unavailable when the storage service is down', async () => {
    const { agent } = await t.signUp();
    await t.storage.stop();
    try {
      const res = await agent.post('/v1/workspaces').send({ name: 'Offline' }).expect(503);
      expect(res.body.error.code).toBe('storage_unavailable');
    } finally {
      await t.storage.start(Number(new URL(process.env.STORAGE_INTERNAL_URL!).port));
    }
    const me = await agent.get('/v1/me').expect(200);
    expect(me.body.workspaces).toEqual([]);
  });
});
