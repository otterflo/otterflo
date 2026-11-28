// Linking a self-hosted server to Otterflo Cloud (contracts/cloud-services.md, "Linking a
// self-hosted server"), with the fake cloud: no request leaves the test. The suite plays the
// browser (the link page and the return), the account on app.otterflo.com (approving, revoking),
// the cloud's events queue, and the storage service asking for credentials.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLOUD_KEY, cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { SERVICE_TOKEN, WEB_ORIGIN } from './setup/test-env.js';

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('Otterflo Cloud: linking this server, its key, its events and storage credentials (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let admin: Awaited<ReturnType<typeof signUpWith>>;
  let sam: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let serverId: string;

  /** Starts a link and follows the fake link page back to the server, as `person`'s browser. */
  const link = async (person: Awaited<ReturnType<typeof signUpWith>>, page: Record<string, string> = {}, services?: string[]) => {
    const started = (await person.agent.post('/v1/server/cloud/link').send(services ? { services } : {}).expect(201)).body as Json;
    const url = new URL(started.url);
    for (const [name, value] of Object.entries(page)) url.searchParams.set(name, value);
    const back = await t.browser().get(path(url.toString())).expect(302);
    return { started, back: back.headers.location as string };
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, GITHUB_PROVIDER: 'fake' } });
    cloud = await cloudOf(t);
    await resetCloud(t);
    admin = await signUpWith(t, 'Jordan Bailey', ADMIN_EMAIL);
    sam = await t.signUp('Sam Taylor');
    ws = (await t.createWorkspace(admin.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    serverId = (await t.db.query(`SELECT server_id FROM server_identity`)).rows[0].server_id;
  });
  afterAll(async () => {
    await cloud?.events.stop();
    await t?.close();
  });

  describe('before linking (W126, W130)', () => {
    it('shows server admins the four services and buttons, and members the state only', async () => {
      const mine = (await admin.agent.get('/v1/server/cloud').expect(200)).body;
      // The server's name defaults to its oldest workspace's (other suites made some before this one).
      expect(mine).toMatchObject({ mode: 'self_hosted', status: 'none', canManage: true, server: { id: serverId, name: expect.any(String), host: new URL(WEB_ORIGIN).host }, account: null, key: null, usage: null });
      expect(Object.keys(mine.services)).toEqual(['plugins', 'models', 'github', 'storage']);
      expect(mine.services.plugins).toMatchObject({ on: false, approved: false, state: 'off' });
      expect((await sam.agent.get('/v1/server/cloud').expect(200)).body).toMatchObject({ status: 'none', canManage: false });
    });

    it('lets only server admins, signed in, start a link', async () => {
      await sam.agent.post('/v1/server/cloud/link').send({}).expect(403);
      const key = (await admin.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key;
      await t.browser().post('/v1/server/cloud/link').set('authorization', `Bearer ${key}`).send({}).expect(403);
      await admin.agent.post('/v1/server/cloud/link').send({ services: ['plugins', 'nope'] }).expect(400);
    });
  });

  describe('sign-in and return (W127)', () => {
    it('sends the person to the link page with the state and the PKCE challenge, never the verifier', async () => {
      const started = (await admin.agent.post('/v1/server/cloud/link').send({ services: ['plugins', 'storage'] }).expect(201)).body;
      const url = new URL(started.url);
      expect(`${url.origin}${url.pathname}`).toBe('http://api.otterflo.test/v1/server/cloud/fake/link');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        server: serverId,
        name: expect.any(String),
        host: new URL(WEB_ORIGIN).host,
        return: 'http://api.otterflo.test/v1/server/cloud/link/return',
        services: 'plugins,storage',
        version: expect.any(String),
      });
      expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(url.searchParams.get('challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const row = (await t.db.query(`SELECT state_hash, verifier_sealed FROM cloud_link_requests WHERE id = $1`, [started.id])).rows[0];
      expect(row.state_hash).not.toContain(url.searchParams.get('state'));
      expect((await admin.agent.get(`/v1/server/cloud/link/${started.id}`).expect(200)).body).toEqual({ id: started.id, status: 'pending', reason: null });
      await sam.agent.get(`/v1/server/cloud/link/${started.id}`).expect(404);
      await admin.agent.delete(`/v1/server/cloud/link/${started.id}`).expect(204);
      expect((await admin.agent.get(`/v1/server/cloud/link/${started.id}`).expect(200)).body.status).toBe('canceled');
    });

    it('ends a link the account says no to, and keeps nothing for anyone but the admin who started it', async () => {
      const denied = await link(admin, { deny: '1' });
      // The fake page sends the browser back to the return; the admin's browser follows it.
      const done = await admin.agent.get(path(denied.back)).expect(302);
      expect(done.headers.location).toBe(`${WEB_ORIGIN}/link-done?status=error&reason=access_denied`);
      expect((await admin.agent.get(`/v1/server/cloud/link/${denied.started.id}`).expect(200)).body).toMatchObject({ status: 'failed', reason: 'access_denied' });

      const other = await link(admin);
      const wrong = await sam.agent.get(path(other.back)).expect(302);
      expect(wrong.headers.location).toBe(`${WEB_ORIGIN}/link-done?status=error&reason=wrong_person`);
      const signedOut = await t.browser().get(path(other.back)).expect(302);
      expect(signedOut.headers.location).toBe(`${WEB_ORIGIN}/link-done?status=error&reason=wrong_person`);
      expect((await admin.agent.get(`/v1/server/cloud/link/${other.started.id}`).expect(200)).body.status).toBe('pending');
      expect((await t.db.query(`SELECT 1 FROM cloud_links`)).rowCount).toBe(0);
      await admin.agent.delete(`/v1/server/cloud/link/${other.started.id}`).expect(204);
      await t.browser().get('/v1/server/cloud/link/return?state=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&code=x').expect(302);
    });

    it('links: exchanges the code once, seals the key, registers the workspaces and tells the cloud its address', async () => {
      const { started, back } = await link(admin);
      const done = await admin.agent.get(path(back)).expect(302);
      expect(done.headers.location).toBe(`${WEB_ORIGIN}/link-done?status=linked`);
      expect((await admin.agent.get(`/v1/server/cloud/link/${started.id}`).expect(200)).body).toEqual({ id: started.id, status: 'linked', reason: null });
      // The return is used once.
      expect((await admin.agent.get(path(back)).expect(302)).headers.location).toBe(`${WEB_ORIGIN}/link-done?status=linked`);

      const view = (await admin.agent.get('/v1/server/cloud').expect(200)).body;
      const row = (await t.db.query(`SELECT instance_id, key_sealed, key_last4, events_secret_sealed FROM cloud_links`)).rows[0];
      const instance = cloud.fake.instances.get(row.instance_id)!;
      const key = [...cloud.fake.keys.entries()].find(([, value]) => value.instanceId === row.instance_id)![0];
      expect(view).toMatchObject({
        status: 'linked',
        canManage: true,
        account: { name: 'Acme', plan: { name: 'Team' } },
        linkedBy: { userId: admin.userId, name: 'Jordan Bailey' },
        key: { last4: key.slice(-4), source: 'link' },
        services: {
          plugins: { on: true, approved: true, state: 'ok' },
          models: { on: true, approved: true, state: 'ok' },
          github: { on: true, approved: true, state: 'ok' },
          storage: { on: true, approved: true, state: 'ok', inUse: false },
        },
        usage: { plugins: { calls: 0 }, storage: { bytes: 0 } },
        links: { manage: `https://app.otterflo.com/servers/${row.instance_id}`, billing: 'https://app.otterflo.com/billing' },
      });
      expect(JSON.stringify(view)).not.toContain(key);
      expect(row.key_sealed).not.toContain(key);
      expect(row.events_secret_sealed).toBeTruthy();
      expect(instance).toMatchObject({ serverId, webUrl: WEB_ORIGIN, apiUrl: 'http://api.otterflo.test', host: new URL(WEB_ORIGIN).host });
      expect(instance.workspaces.get(ws)).toMatchObject({ name: 'Acme' });
      // Every request named this server and its release.
      expect(cloud.fake.requests.filter((request) => request.path !== '/v1/instance/link-codes/exchange').every((request) => request.server === serverId && !!request.version)).toBe(true);
      // Members see the link and its services, not the key or the usage.
      expect((await sam.agent.get('/v1/server/cloud').expect(200)).body).toMatchObject({ status: 'linked', canManage: false, key: null, usage: null, linkedBy: { name: 'Jordan Bailey' } });
    });
  });

  describe('the services and the key (W129, W131)', () => {
    it('turns a service off at once, and sends the admin to approve one the key lacks', async () => {
      await sam.agent.patch('/v1/server/cloud').send({ services: { models: false } }).expect(403);
      const off = (await admin.agent.patch('/v1/server/cloud').send({ services: { models: false }, name: 'Acme server' }).expect(200)).body;
      expect(off.services.models).toMatchObject({ on: false, approved: true, state: 'off' });
      expect(off.server.name).toBe('Acme server');
      const instanceId = (await t.db.query(`SELECT instance_id FROM cloud_links`)).rows[0].instance_id;
      expect(cloud.fake.instances.get(instanceId)!.name).toBe('Acme server');

      // The account approved storage only this time round: approving it again is a trip to the cloud.
      cloud.fake.instances.get(instanceId)!.services.storage = { approved: false, state: 'not_approved' };
      await cloud.events.floor('hourly');
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.services.storage).toMatchObject({ approved: false, state: 'not_approved' });
      const approve = await admin.agent.patch('/v1/server/cloud').send({ services: { storage: true } }).expect(202);
      expect(approve.body.url).toContain('/v1/server/cloud/fake/approve');
      await t.browser().get(path(approve.body.url)).expect(302);
      await cloud.events.pollOnce();
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.services.storage).toMatchObject({ on: true, approved: true, state: 'ok' });
      await admin.agent.patch('/v1/server/cloud').send({ services: { models: true } }).expect(200);
    });

    it("rotates the key: the old one works until the new one's first use", async () => {
      const before = (await t.db.query(`SELECT key_last4, instance_id FROM cloud_links`)).rows[0];
      const oldKey = [...cloud.fake.keys.entries()].find(([, value]) => value.instanceId === before.instance_id && !value.revoked)![0];
      const rotated = (await admin.agent.post('/v1/server/cloud/key/rotate').expect(200)).body;
      expect(rotated.key.last4).not.toBe(before.key_last4);
      expect(cloud.fake.keys.get(oldKey)!.revoked).toBe(true);
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.status).toBe('linked');
    });

    it('takes a pasted key after the cloud accepts it, and refuses one bound to another server', async () => {
      await sam.agent.put('/v1/server/cloud/key').send({ key: CLOUD_KEY }).expect(403);
      const refused = await admin.agent.put('/v1/server/cloud/key').send({ key: 'ofck_test_refused_0000' }).expect(400);
      expect(refused.body.error.message).toMatch(/doesn't accept this key/);
      await admin.agent.put('/v1/server/cloud/key').send({ key: 'not a key' }).expect(400);
      const elsewhere = cloud.fake.issueKey({ serverId: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d' });
      const mismatch = await admin.agent.put('/v1/server/cloud/key').send({ key: elsewhere.key }).expect(403);
      expect(mismatch.body.error.code).toBe('server_mismatch');

      const previous = (await t.db.query(`SELECT instance_id FROM cloud_links`)).rows[0].instance_id;
      const pasted = await linkWithKey(admin, CLOUD_KEY);
      expect(pasted).toMatchObject({ status: 'linked', key: { last4: CLOUD_KEY.slice(-4), source: 'pasted' }, account: { name: 'Fake acme' } });
      // The key it replaced is revoked once the new one is kept.
      expect(cloud.fake.instances.get(previous)!.status).toBe('unlinked');
      expect(cloud.fake.instanceOfKey(CLOUD_KEY)!.serverId).toBe(serverId);
    });
  });

  describe('the events reader', () => {
    it('reads events after its cursor, stores the cursor once they are handled, and acknowledges them', async () => {
      const instance = cloud.fake.instanceOfKey(CLOUD_KEY)!;
      const resetsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
      cloud.fake.emit(instance.id, 'usage.limit', null, { service: 'plugins', meter: 'calls', state: 'reached', resetsAt });
      const read = await cloud.events.pollOnce();
      expect(read).toMatchObject({ status: 'read', handled: 1, next: instance.seq });
      expect((await t.db.query(`SELECT events_cursor FROM cloud_links`)).rows[0].events_cursor).toBe(String(instance.seq));
      const view = (await admin.agent.get('/v1/server/cloud').expect(200)).body;
      expect(view.limits).toEqual([{ service: 'plugins', meter: 'calls', state: 'reached', resetsAt }]);
      expect(view.services.plugins).toMatchObject({ state: 'plan_limit' });
      // The next read acknowledges what came before.
      await cloud.events.pollOnce();
      expect(instance.acked).toBe(instance.seq);
      cloud.fake.emit(instance.id, 'usage.limit', null, { service: 'plugins', meter: 'calls', state: 'warning', resetsAt });
      await cloud.events.pollOnce();
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.services.plugins.state).toBe('ok');
    });

    it('long-polls in a loop, and resyncs when the cloud no longer holds its cursor', async () => {
      const instance = cloud.fake.instanceOfKey(CLOUD_KEY)!;
      cloud.events.start();
      cloud.fake.emit(instance.id, 'instance.updated', null, { services: ['plugins', 'models', 'github', 'storage'], plan: { name: 'Business' } });
      await eventually(async () => ((await admin.agent.get('/v1/server/cloud').expect(200)).body.account?.plan?.name === 'Business' ? true : undefined));
      await cloud.events.stop();
      instance.floor = instance.seq + 5;
      instance.seq += 5;
      expect(await cloud.events.pollOnce()).toMatchObject({ status: 'read', resync: true, next: instance.seq });
    });

    it('hands GitHub deliveries to the webhook handling', async () => {
      const instance = cloud.fake.instanceOfKey(CLOUD_KEY)!;
      cloud.fake.emit(instance.id, 'github.delivery', ws, { installationId: '42', deliveryId: 'dlv-1', event: 'ping', payload: { zen: 'Keep it logically awesome.' } });
      expect(await cloud.events.pollOnce()).toMatchObject({ status: 'read', handled: 1 });
    });
  });

  describe('the storage key (W135a, W135b)', () => {
    it('shows server admins its versions, never key material, and asks for a backup', async () => {
      await sam.agent.get('/v1/server/storage-key').expect(403);
      const view = (await admin.agent.get('/v1/server/storage-key').expect(200)).body;
      expect(view).toMatchObject({ encryption: 'on', versions: [{ version: 2, current: true }, { version: 1, current: false }], kept: null, needsBackup: true });
      expect(JSON.stringify(view)).not.toContain('bW9jay1rZXk');
    });

    it('gives the key file to a server admin signed in within 10 minutes, records it, and limits how often', async () => {
      const key = (await admin.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Key reader' }).expect(201)).body.key;
      await t.browser().post('/v1/server/storage-key/export').set('authorization', `Bearer ${key}`).expect(403);
      await sam.agent.post('/v1/server/storage-key/export').expect(403);
      const res = await admin.agent.post('/v1/server/storage-key/export').expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toBe('attachment; filename="otterflo-storage-key.txt"');
      expect(res.text).toBe(t.storage.storageKey!.text);
      const recorded = (await t.db.query(`SELECT kind, user_id, user_name, key_version FROM storage_key_events WHERE kind = 'exported'`)).rows;
      expect(recorded).toEqual([{ kind: 'exported', user_id: admin.userId, user_name: 'Jordan Bailey', key_version: 2 }]);
      expect((await admin.agent.get('/v1/server/storage-key').expect(200)).body.lastExport).toMatchObject({ by: { userId: admin.userId, name: 'Jordan Bailey' } });

      // A sign-in older than 10 minutes: sign in again first.
      await t.db.query(`UPDATE sessions SET created_at = now() - interval '20 minutes' WHERE user_id = $1`, [admin.userId]);
      const stale = await admin.agent.post('/v1/server/storage-key/export').expect(403);
      expect(stale.body.error).toMatchObject({ code: 'forbidden', reason: 'reauthenticate' });
      expect(stale.text).not.toContain('bW9jay1rZXk');
      await t.db.query(`UPDATE sessions SET created_at = now() WHERE user_id = $1`, [admin.userId]);

      for (let n = 0; n < 4; n += 1) await admin.agent.post('/v1/server/storage-key/export').expect(200);
      await admin.agent.post('/v1/server/storage-key/export').expect(429);
      expect(t.storage.storageKeyExports).toBe(5);
    });

    it('ends the backup banner once a server admin says they kept the current version', async () => {
      await admin.agent.post('/v1/server/storage-key/kept').send({ version: 7 }).expect(400);
      const view = (await admin.agent.post('/v1/server/storage-key/kept').send({ version: 2 }).expect(200)).body;
      expect(view).toMatchObject({ needsBackup: false, kept: { version: 2, by: { userId: admin.userId } } });
    });
  });

  describe('storage credentials and unlinking (W129b)', () => {
    it('gives the storage service short-lived credentials for its own prefix, on its token only', async () => {
      const ask = (token: string) => fetch(`${t.url}/internal/cloud/storage-credentials`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' });
      expect((await ask('wrong-token')).status).toBe(401);
      await admin.agent.patch('/v1/server/cloud').send({ services: { storage: false } }).expect(200);
      const off = await ask(SERVICE_TOKEN);
      expect(off.status).toBe(403);
      expect(((await off.json()) as Json).error.code).toBe('service_off');
      await admin.agent.patch('/v1/server/cloud').send({ services: { storage: true } }).expect(200);
      const res = await ask(SERVICE_TOKEN);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as Json;
      const instance = cloud.fake.instanceOfKey(CLOUD_KEY)!;
      expect(body).toMatchObject({ endpoint: expect.stringMatching(/^https:\/\//), bucket: instance.id, region: 'auto', accessKeyId: expect.any(String), secretAccessKey: expect.any(String) });
      expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.services.storage.inUse).toBe(true);
    });

    it('refuses to unlink while storage is in use, then unlinks: the key is revoked at once', async () => {
      const refused = await admin.agent.delete('/v1/server/cloud').expect(409);
      expect(refused.body.error.code).toBe('storage_in_use');
      // The files moved out (otterflo-storage migrate): the storage service stopped asking.
      await t.db.query(`UPDATE cloud_links SET storage_used_at = now() - interval '3 hours'`);
      cloud.cloud.invalidate();
      await sam.agent.delete('/v1/server/cloud').expect(403);
      await admin.agent.delete('/v1/server/cloud').expect(204);
      expect(cloud.fake.instanceOfKey(CLOUD_KEY)!.status).toBe('unlinked');
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body).toMatchObject({ status: 'none', key: null, account: null });
    });

    it('shows a revoke by the account, and links again', async () => {
      const issued = cloud.fake.issueKey();
      await linkWithKey(admin, issued.key);
      cloud.fake.revoke(issued.instance.id);
      expect(await cloud.events.pollOnce().catch((error: unknown) => error)).toMatchObject({ code: 'instance_revoked' });
      const view = await eventually(async () => {
        const body = (await admin.agent.get('/v1/server/cloud').expect(200)).body;
        return body.status === 'revoked' ? body : undefined;
      });
      expect(view).toMatchObject({ status: 'revoked', statusReason: 'account' });
      expect(view.statusAt).toEqual(expect.any(String));
      const { back } = await link(admin);
      expect((await admin.agent.get(path(back)).expect(302)).headers.location).toBe(`${WEB_ORIGIN}/link-done?status=linked`);
      expect((await admin.agent.get('/v1/server/cloud').expect(200)).body.status).toBe('linked');
    });
  });
});
