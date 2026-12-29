import { describe, expect, it } from 'vitest';
import { CloudClient } from '../../../cloud/lib/cloud-client.js';
import { FakeCloud } from '../../../cloud/lib/fake-cloud.js';
import { FakeConnect } from '../fake-connect-client.js';
import { HttpConnectClient, toApi } from '../live-connect-client.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WS = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
const ACCOUNT = '7c6d5e4f-3a2b-4c1d-8e9f-0a1b2c3d4e5f';

function setup() {
  const fake = new FakeCloud();
  const { key, instance } = fake.issueKey();
  // As `PUT /v1/instance` registers it: sign-ins return only under it.
  instance.apiUrl = 'https://otterflo.acme.example';
  const connect = new FakeConnect(fake, 'https://otterflo.acme.example/v1/plugins/cloud/fake/consent', 'https://api.otterflo.example');
  connect.attach();
  const cloud = new CloudClient({
    baseUrl: 'https://api.otterflo.example',
    transport: fake.transport,
    version: '2026.12.0',
    credentials: async () => ({ authorization: `Bearer ${key}`, serverId: SERVER }),
    ensureWorkspace: async (ws) => {
      instance.workspaces.set(ws, { name: 'Acme', slug: 'acme' });
    },
  });
  return { fake, connect, instance, client: new HttpConnectClient(cloud, async () => instance.id) };
}

describe('the connect client against the fake connect service', () => {
  it('reads APIs with their ability, writes and input roles', async () => {
    const { client } = setup();
    const create = (await client.apis(WS, { provider: 'notion' })).find((api) => api.api === 'notion.pages.create')!;
    expect(create).toMatchObject({ ability: 'change', writes: 'always', inputRoles: { parent: 'target', properties: 'subject', children: 'body' } });
    // Notion's search is a POST that only reads.
    expect((await client.api(WS, 'notion.search'))).toMatchObject({ ability: 'read', writes: 'never' });
    expect(toApi({ api: 'x.y', provider: 'x', writes: 'always' })).toMatchObject({ ability: 'change', writes: 'always', writesIf: null });
  });

  it('starts a session that goes straight to consent, and reads its account by our own id', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/v1/plugins/connect/return/s' });
    expect(session.url).toBe(`https://otterflo.acme.example/v1/plugins/cloud/fake/consent/${session.id}`);
    const back = new URL(connect.consent(session.id, { account: 'hello@acme.example' }));
    expect(back.searchParams.get('status')).toBe('connected');
    expect(await client.session(WS, session.id)).toMatchObject({ status: 'connected', provider: 'notion', accountId: ACCOUNT, refreshed: false, error: null, adminConsentUrl: null, expiresAt: session.expiresAt });
    expect(await client.account(WS, ACCOUNT)).toMatchObject({ accountId: ACCOUNT, provider: 'notion', handle: 'hello@acme.example', status: 'active', accountKind: 'workspace', owner: 'workspace', authMethod: 'oauth2' });
    // The same account id again, without reconnect: refused. A return outside the registered address: refused.
    await expect(client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' })).rejects.toMatchObject({ status: 409 });
    await expect(client.startSession(WS, { accountId: '2b3c4d5e-6f7a-4b1c-8d2e-3f4a5b6c7d8e', provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://elsewhere.example/r' })).rejects.toMatchObject({ status: 400, code: 'invalid' });
    // Disconnected: the service still answers the account, `revoked`.
    await client.disconnect(WS, ACCOUNT);
    expect(await client.account(WS, ACCOUNT)).toMatchObject({ status: 'revoked', reason: 'disconnected' });
  });

  it('moves an account to another owner tag, keeping its id, and refuses a bad tag or a disconnected account', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/v1/plugins/connect/return/s' });
    connect.consent(session.id, { account: 'hello@acme.example' });
    const tag = 'person:AbC_-0123456789xyzAbC_-012345';
    expect(await client.changeOwner(WS, ACCOUNT, tag)).toMatchObject({ accountId: ACCOUNT, owner: tag, status: 'active' });
    expect(connect.ownerChanges).toEqual([{ accountId: ACCOUNT, owner: tag }]);
    await expect(client.changeOwner(WS, ACCOUNT, 'person:short')).rejects.toMatchObject({ status: 400 });
    await expect(client.changeOwner(WS, '2b3c4d5e-6f7a-4b1c-8d2e-3f4a5b6c7d8e', 'workspace')).rejects.toMatchObject({ status: 404 });
    await client.disconnect(WS, ACCOUNT);
    await expect(client.changeOwner(WS, ACCOUNT, 'workspace')).rejects.toMatchObject({ status: 409, details: { reason: 'account_revoked' } });
  });

  it('sends who asked, for the cloud’s confirmation page, and the cloud refuses anything else in it', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r', requestedBy: { name: 'Alex Morgan', email: 'alex@acme.example' } });
    expect(connect.sessions.get(session.id)?.requestedBy).toEqual({ name: 'Alex Morgan', email: 'alex@acme.example' });
    await expect(
      client.startSession(WS, { accountId: '2b3c4d5e-6f7a-4b1c-8d2e-3f4a5b6c7d8e', provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r', requestedBy: { name: '' } }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid' });
  });

  it('asks for the registered address first, and ends a pending session canceled', async () => {
    const { client, instance } = setup();
    instance.apiUrl = null;
    await expect(client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' })).rejects.toMatchObject({ status: 409 });
    instance.apiUrl = 'https://otterflo.acme.example';
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' });
    await client.endSession(WS, session.id);
    expect(await client.session(WS, session.id)).toMatchObject({ status: 'canceled', accountId: ACCOUNT, error: null });
  });

  it('calls with the account id, never twice for one idempotency key, and checks whether one input writes', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' });
    connect.consent(session.id, { account: 'Acme' });
    const first = await client.call(WS, { api: 'notion.search', accountId: ACCOUNT, input: { query: 'launch' } }, { idempotencyKey: 'of-1-0', waitSeconds: 25 });
    const again = await client.call(WS, { api: 'notion.search', accountId: ACCOUNT, input: { query: 'launch' } }, { idempotencyKey: 'of-1-0', waitSeconds: 25 });
    expect(first).toMatchObject({ status: 'done', output: { found: true }, items: 1 });
    expect(again).toEqual(first);
    expect(connect.calls).toHaveLength(1);
    expect((await client.check(WS, { api: 'notion.pages.update', accountId: ACCOUNT, input: { pageId: 'page_1' } })).writes).toBe(true);
    // An API that writes only sometimes: the check says whether this input does (a key-connected account of the fake's Sample App).
    const keyed = '5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a';
    await client.connectWithKey(WS, { accountId: keyed, provider: 'sample-app', owner: 'workspace', apiKey: 'sample-key-0123456789' });
    expect((await client.check(WS, { api: 'sample-app.request', accountId: keyed, input: { method: 'list.items' } })).writes).toBe(false);
    expect((await client.check(WS, { api: 'sample-app.request', accountId: keyed, input: { method: 'delete.items' } })).writes).toBe(true);
    // What a call would answer, as an error object, not a string; no count for APIs that count no results.
    expect(await client.check(WS, { api: 'sample-app.request', accountId: keyed, input: { method: 'delete.items', invalid: true } })).toMatchObject({ valid: false, problem: { code: 'invalid' }, items: { max: null } });
    // A call that writes needs an Idempotency-Key; the same key with another input is refused.
    await expect(client.call(WS, { api: 'notion.search', accountId: ACCOUNT, input: { other: 1 } }, { idempotencyKey: 'of-1-0', waitSeconds: 25 })).rejects.toMatchObject({ status: 409, code: 'conflict' });
    await expect(client.call(WS, { api: 'notion.search', accountId: ACCOUNT, input: { rateLimited: true } }, { idempotencyKey: 'of-2-0', waitSeconds: 25 })).rejects.toMatchObject({
      status: 429,
      code: 'account_rate_limited',
      details: { reason: 'provider_limit', retryAfterSeconds: 240 },
    });
  });

  it('reads who a failed session signed in as, and the account here that already holds it', async () => {
    const { client, connect } = setup();
    const first = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' });
    connect.consent(first.id, { account: 'hello@acme.example' });
    // The same mailbox under another owner: refused, naming the account that holds it.
    const other = await client.startSession(WS, { accountId: '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d', provider: 'notion', owner: 'person:abc', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' });
    connect.consent(other.id, { account: 'hello@acme.example' });
    expect(await client.session(WS, other.id)).toMatchObject({ status: 'failed', error: { code: 'bound_in_workspace', accountId: ACCOUNT, handle: 'hello@acme.example' } });
    // A reconnect as another account: refused, naming who signed in.
    const again = await client.startSession(WS, { accountId: ACCOUNT, provider: 'notion', owner: 'workspace', reconnect: true, redirectUrl: 'https://otterflo.acme.example/r' });
    connect.consent(again.id, { account: 'sam@acme.example' });
    expect(await client.session(WS, again.id)).toMatchObject({ status: 'failed', error: { code: 'wrong_account', handle: 'sam@acme.example', accountId: null } });
  });

  it("uploads media to the service's own address", async () => {
    const { client, connect } = setup();
    const { uploadId } = await client.upload(WS, { name: 'release.png', size: 4, contentType: 'image/png' }, new Uint8Array([1, 2, 3, 4]));
    expect(connect.uploads.get(uploadId)).toMatchObject({ name: 'release.png', received: 4 });
  });

  it("doesn't take an answer it can't read for one that found nothing", async () => {
    for (const text of ['<html>Welcome</html>', '', '{}']) {
      const cloud = new CloudClient({ baseUrl: 'https://api.otterflo.example', transport: async () => ({ status: 200, headers: {}, text }), version: '2026.12.0', credentials: async () => ({ authorization: 'Bearer k', serverId: SERVER }) });
      const client = new HttpConnectClient(cloud, async () => 'instance');
      await expect(client.call(WS, { api: 'notion.pages.create', accountId: ACCOUNT, input: {} }, { idempotencyKey: 'of-1', waitSeconds: 25 })).rejects.toMatchObject({ code: 'unreachable' });
      await expect(client.result(WS, 'call_1', {})).rejects.toMatchObject({ code: 'unreachable' });
    }
  });
});
