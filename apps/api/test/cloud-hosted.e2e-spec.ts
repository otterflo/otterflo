// Hosted Otterflo's use of Otterflo Cloud (contracts/cloud-services.md, "Hosted Otterflo"): the
// service token instead of a key, no link screen, plugins and IMAP mailboxes through the connect
// service. With the fake cloud: no request leaves the test.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { SERVICE_TOKEN } from './setup/test-env.js';

type Json = Record<string, any>;
const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('Otterflo Cloud on hosted Otterflo: the service token (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  const clients: Client[] = [];

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token', IMAP_PLUGIN: 'cloud' } });
    cloud = await cloudOf(t);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it('is linked from the start, with no key, link or unlink to show', async () => {
    const view = await eventually(async () => {
      const body = (await alex.agent.get('/v1/server/cloud').expect(200)).body;
      return body.status === 'linked' ? body : undefined;
    });
    expect(view).toMatchObject({ mode: 'hosted', status: 'linked', canManage: false, server: null, account: null, key: null, usage: null, links: null });
    expect(view.services.plugins).toMatchObject({ on: true, approved: true, state: 'ok' });
    expect((await t.db.query(`SELECT instance_id, key_source, key_sealed FROM cloud_links`)).rows[0]).toEqual({ instance_id: 'hosted', key_source: 'service', key_sealed: null });
    await alex.agent.post('/v1/server/cloud/link').send({}).expect(409);
    await alex.agent.put('/v1/server/cloud/key').send({ key: 'ofck_test_acme_0001abcd' }).expect(409);
    await alex.agent.delete('/v1/server/cloud').expect(409);
    const credentials = await fetch(`${t.url}/internal/cloud/storage-credentials`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE_TOKEN}` } });
    expect(credentials.status).toBe(409);
  });

  it('connects and uses accounts through the connect service, keyed under the hosted instance', async () => {
    const catalog = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body;
    expect(catalog.cloud).toEqual({ mode: 'hosted', ready: true, canLink: false });
    expect(catalog.entries.find((entry: Json) => entry.provider === 'imap')).toMatchObject({ via: 'cloud', available: true, authMethods: ['credentials'] });

    const flow = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send({ provider: 'gmail', owner: 'me' }).expect(201)).body;
    const tab = await t.browser().get(`${path(flow.url)}?account=alex%40acme.example`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    const done = (await alex.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body;
    expect(done).toMatchObject({ status: 'connected' });
    expect(cloud.fakeConnect.accounts.get(done.account.id)).toMatchObject({ instanceId: 'hosted', workspaceId: ws });
    expect(cloud.fake.instances.get('hosted')!.workspaces.has(ws)).toBe(true);

    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    const client = new Client({ name: 'claude-code', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    clients.push(client);
    const result = (await client.callTool({ name: 'run_plugin_api', arguments: { api: 'gmail.search', input: { query: 'trial' } } })) as { content: Array<{ text: string }> };
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ status: 'done', results: [{ output: { found: true } }] });
  });

  it('connects IMAP mailboxes through the connect service, and refuses Gmail over IMAP', async () => {
    const form = { owner: 'me', email: 'sales@acme.example', password: 'correct-app-password', imap: { host: 'imap.acme.example', port: 993, security: 'tls' } };
    expect((await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send({ ...form, dryRun: true }).expect(200)).body).toMatchObject({ dryRun: true, ok: true });
    const gmail = await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send({ ...form, email: 'alex@gmail.com', imap: { host: 'imap.gmail.com', port: 993, security: 'tls' } }).expect(400);
    expect(gmail.body.error).toMatchObject({ reason: 'use_oauth', message: 'Connect Gmail instead.' });
    const account = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send(form).expect(201)).body;
    expect(account).toMatchObject({ provider: 'imap', via: 'cloud', name: 'sales@acme.example', mail: null });
    expect(JSON.stringify(account)).not.toContain('correct-app-password');
    expect((await t.db.query(`SELECT password_sealed FROM plugin_accounts WHERE id = $1`, [account.id])).rows[0].password_sealed).toBeNull();
  });
});
