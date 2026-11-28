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
    const send = (await client.apis(WS, { provider: 'gmail' })).find((api) => api.api === 'gmail.send')!;
    expect(send).toMatchObject({ ability: 'send', writes: 'always', inputRoles: { to: 'recipients', subject: 'subject', text: 'body' } });
    expect(toApi({ api: 'x.y', provider: 'x', writes: 'always' })).toMatchObject({ ability: 'change', writes: 'always', writesIf: null });
  });

  it('starts a session that goes straight to consent, and reads its account by our own id', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'gmail', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/v1/plugins/connect/return/s' });
    expect(session.url).toBe(`https://otterflo.acme.example/v1/plugins/cloud/fake/consent/${session.id}`);
    const back = new URL(connect.consent(session.id, { account: 'hello@acme.example' }));
    expect(back.searchParams.get('status')).toBe('connected');
    expect(await client.session(WS, session.id)).toMatchObject({ status: 'connected', accountId: ACCOUNT, refreshed: false, error: null });
    expect(await client.account(WS, ACCOUNT)).toMatchObject({ accountId: ACCOUNT, provider: 'gmail', handle: 'hello@acme.example', status: 'active', accountKind: 'mailbox' });
  });

  it('calls with the account id, never twice for one idempotency key, and checks whether one input writes', async () => {
    const { client, connect } = setup();
    const session = await client.startSession(WS, { accountId: ACCOUNT, provider: 'slack', owner: 'workspace', reconnect: false, redirectUrl: 'https://otterflo.acme.example/r' });
    connect.consent(session.id, { account: 'Acme' });
    const first = await client.call(WS, { api: 'slack.channels', accountId: ACCOUNT, input: {} }, { idempotencyKey: 'of-1-0', waitSeconds: 25 });
    const again = await client.call(WS, { api: 'slack.channels', accountId: ACCOUNT, input: {} }, { idempotencyKey: 'of-1-0', waitSeconds: 25 });
    expect(first).toMatchObject({ status: 'done', output: { found: true }, items: 1 });
    expect(again).toEqual(first);
    expect(connect.calls).toHaveLength(1);
    expect((await client.check(WS, { api: 'slack.api_request', accountId: ACCOUNT, input: { method: 'conversations.history' } })).writes).toBe(false);
    expect((await client.check(WS, { api: 'slack.api_request', accountId: ACCOUNT, input: { method: 'chat.delete' } })).writes).toBe(true);
    await expect(client.call(WS, { api: 'slack.channels', accountId: ACCOUNT, input: { rateLimited: true } }, { idempotencyKey: 'of-2-0', waitSeconds: 25 })).rejects.toMatchObject({
      status: 429,
      code: 'account_rate_limited',
      details: { reason: 'provider_limit', retryAfterSeconds: 240 },
    });
  });

  it("uploads media to the service's own address", async () => {
    const { client, connect } = setup();
    const { uploadId } = await client.upload(WS, { name: 'release.png', size: 4, contentType: 'image/png' }, new Uint8Array([1, 2, 3, 4]));
    expect(connect.uploads.get(uploadId)).toMatchObject({ name: 'release.png', received: 4 });
  });
});
