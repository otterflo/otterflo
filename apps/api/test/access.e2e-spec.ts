import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeJwt, type JwkSet, verifyJwt } from '../src/tokens/lib/jwt.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const verify = (token: string, jwks: JwkSet) =>
  verifyJwt(token, jwks, { issuer: 'otterflo-api', audience: 'otterflo-storage' });

describe('storage access tokens and API keys (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('mints tokens per the contract: every root for owners, General and their teams for members', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent);
    const marketing = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    const sales = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Sales', color: 'red' }).expect(201)).body;
    const teams = (await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body as Array<{ isGeneral: boolean; rootId: string }>;
    const generalRoot = teams.find((x) => x.isGeneral)!.rootId;
    const jwks = (await t.browser().get('/.well-known/jwks.json').expect(200)).body as JwkSet;

    const minted = await owner.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200);
    // A signed-in session's token also names the person's own My files (contracts/product-api.md, "My files and From chats").
    expect(minted.body).toEqual({ token: expect.any(String), expiresAt: expect.any(String), storageUrl: process.env.STORAGE_PUBLIC_URL, myFilesRootId: expect.any(String) });
    const myFiles = minted.body.myFilesRootId as string;
    const { header } = decodeJwt(minted.body.token);
    expect(header).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: jwks.keys[0]!.kid });
    const claims = verify(minted.body.token, jwks);
    expect(claims).toEqual({
      iss: 'otterflo-api',
      aud: 'otterflo-storage',
      sub: owner.userId,
      ws: workspaceId,
      name: 'Alex Morgan',
      roots: { '*': ['list', 'read', 'write'], [myFiles]: ['list', 'read', 'write'] },
      iat: expect.any(Number),
      exp: expect.any(Number),
      jti: expect.any(String),
    });
    expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    expect(new Date(minted.body.expiresAt).getTime()).toBe((claims.exp as number) * 1000);

    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams/${marketing.id}/members`).send({ userId: member.userId }).expect(204);
    const memberMinted = (await member.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body;
    expect(verify(memberMinted.token, jwks).roots).toEqual({
      [generalRoot]: ['list', 'read', 'write'],
      [marketing.rootId]: ['list', 'read', 'write'],
      [memberMinted.myFilesRootId]: ['list', 'read', 'write'],
    });
    expect(sales.rootId).toBeDefined();

    // Strangers get nothing.
    const stranger = await t.signUp('Jordan Bailey');
    await stranger.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(404);
  });

  it('rotates signing keys and keeps the old public key in the JWK Set', async () => {
    const { SigningKeysService } = await import('../src/tokens/services/signing-keys.service.js');
    const owner = await t.signUp();
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Rotating');
    const before = (await owner.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body.token;

    const newKid = await t.app.get(SigningKeysService).rotate();
    const jwks = (await t.browser().get('/.well-known/jwks.json').expect(200)).body as JwkSet;
    expect(jwks.keys.map((key) => key.kid)).toEqual([newKid, decodeJwt(before).header.kid]);

    const after = (await owner.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body.token;
    expect(decodeJwt(after).header.kid).toBe(newKid);
    expect(() => verify(before, jwks)).not.toThrow();
    expect(() => verify(after, jwks)).not.toThrow();
  });

  it('creates, lists and deletes API keys; a key works only in its workspace', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Keyed');
    const { id: otherWorkspaceId } = await t.createWorkspace(owner.agent, 'Elsewhere');

    const created = await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Claude Code' }).expect(201);
    expect(created.body).toEqual({ id: expect.any(String), name: 'Claude Code', key: expect.stringMatching(/^ofk_[A-Za-z0-9]{64}$/), createdAt: expect.any(String) });
    const key = created.body.key as string;

    const listed = await owner.agent.get(`/v1/workspaces/${workspaceId}/api-keys`).expect(200);
    expect(listed.body).toEqual([
      {
        id: created.body.id,
        name: 'Claude Code',
        start: key.slice(0, 10),
        createdAt: expect.any(String),
        lastUsedAt: null,
        lastUsedBy: null,
        createdBy: { userId: owner.userId, name: 'Alex Morgan' },
      },
    ]);
    expect(JSON.stringify(listed.body)).not.toContain(key);
    expect((await owner.agent.get(`/v1/workspaces/${otherWorkspaceId}/api-keys`).expect(200)).body).toEqual([]);

    // The key acts as its owner, in its workspace only.
    const bearer = { Authorization: `Bearer ${key}` };
    const me = await t.browser().get('/v1/me').set(bearer).expect(200);
    expect(me.body).toMatchObject({ user: { id: owner.userId }, activeWorkspaceId: workspaceId });
    expect(me.body.workspaces.map((w: { id: string }) => w.id)).toEqual([workspaceId]);
    await t.browser().get(`/v1/workspaces/${workspaceId}/teams`).set(bearer).expect(200);
    await t.browser().get(`/v1/workspaces/${otherWorkspaceId}/teams`).set(bearer).expect(404);
    await t.browser().post(`/v1/workspaces/${workspaceId}/api-keys`).set(bearer).send({ name: 'More' }).expect(403);
    await t.browser().post('/v1/workspaces').set(bearer).send({ name: 'From a key' }).expect(403);

    // Scripts with a key are attributed to the key.
    const scripted = await t.browser().post(`/v1/workspaces/${workspaceId}/storage-token`).set(bearer).expect(200);
    expect(decodeJwt(scripted.body.token).payload.act).toEqual({ type: 'agent', id: 'api-key', name: 'Claude Code' });

    await owner.agent.delete(`/v1/workspaces/${otherWorkspaceId}/api-keys/${created.body.id}`).expect(404);
    await owner.agent.delete(`/v1/workspaces/${workspaceId}/api-keys/${created.body.id}`).expect(204);
    const after = await t.browser().get('/v1/me').set(bearer).expect(401);
    expect(after.body.error.code).toBe('unauthorized');
  });

  it("stops a key working once its owner leaves the workspace", async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Leaving');
    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    const key = (await member.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Codex' }).expect(201)).body.key;
    await t.browser().get(`/v1/workspaces/${workspaceId}`).set({ Authorization: `Bearer ${key}` }).expect(200);
    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, member.userId]);
    await t.browser().get(`/v1/workspaces/${workspaceId}`).set({ Authorization: `Bearer ${key}` }).expect(404);
  });

  it('refuses changes from untrusted origins with a session cookie', async () => {
    const owner = await t.signUp();
    const res = await owner.agent.post('/v1/workspaces').set('Origin', 'https://evil.example').send({ name: 'Evil' }).expect(403);
    expect(res.body.error.code).toBe('forbidden');
  });
});
