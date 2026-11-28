import { describe, expect, it } from 'vitest';
import { CloudClient } from '../cloud-client.js';
import { challengeOf, CloudError, newVerifier, ownerTag } from '../cloud-wire.js';
import { FAKE_REFUSED_KEY, FakeCloud } from '../fake-cloud.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const clientFor = (fake: FakeCloud, key: () => string | null, server = SERVER) =>
  new CloudClient({
    baseUrl: 'https://api.otterflo.example',
    transport: fake.transport,
    version: '2026.12.0',
    credentials: async () => {
      const value = key();
      return value ? { authorization: `Bearer ${value}`, serverId: server } : null;
    },
  });

describe('the fake cloud', () => {
  it('links with a one-time code and the PKCE verifier, and makes a new instance each time', async () => {
    const fake = new FakeCloud();
    const verifier = newVerifier();
    const params = new URLSearchParams({ server: SERVER, return: 'https://otterflo.acme.example/v1/server/cloud/link/return', state: 's', challenge: challengeOf(verifier), services: 'plugins,storage' });
    const back = new URL(fake.approveLink(params));
    const code = back.searchParams.get('code')!;
    const anyone = clientFor(fake, () => null);
    await expect(anyone.request({ method: 'POST', path: '/v1/instance/link-codes/exchange', body: { code, verifier: newVerifier(), serverId: SERVER }, auth: 'none' })).rejects.toMatchObject({ code: 'invalid_grant' });
    const answer = await anyone.request<{ key: string; instanceId: string; services: string[] }>({ method: 'POST', path: '/v1/instance/link-codes/exchange', body: { code, verifier, serverId: SERVER }, auth: 'none' });
    expect(answer.body.services).toEqual(['plugins', 'storage']);
    // Single use.
    await expect(anyone.request({ method: 'POST', path: '/v1/instance/link-codes/exchange', body: { code, verifier, serverId: SERVER }, auth: 'none' })).rejects.toMatchObject({ code: 'invalid_grant' });
    const second = new URL(fake.approveLink(params)).searchParams.get('code')!;
    expect(fake.linkCodes.get(second)!.instanceId).not.toBe(answer.body.instanceId);
  });

  it('binds a pasted key to the first server that uses it, and refuses the refused key', async () => {
    const fake = new FakeCloud();
    const key = 'ofck_test_acme_0001abcd';
    await expect(clientFor(fake, () => key).request({ method: 'GET', path: '/v1/instance' })).resolves.toMatchObject({ body: { serverId: SERVER, status: 'active' } });
    await expect(clientFor(fake, () => key, OTHER).request({ method: 'GET', path: '/v1/instance' })).rejects.toMatchObject({ status: 403, code: 'server_mismatch' });
    await expect(clientFor(fake, () => FAKE_REFUSED_KEY).request({ method: 'GET', path: '/v1/instance' })).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it("rotates: the old key works until the new one's first use", async () => {
    const fake = new FakeCloud();
    let key = fake.issueKey().key;
    const c = clientFor(fake, () => key);
    await c.request({ method: 'GET', path: '/v1/instance' });
    const old = key;
    const { body } = await c.request<{ key: string }>({ method: 'POST', path: '/v1/instance/keys', idempotencyKey: 'of-r' });
    await expect(clientFor(fake, () => old).request({ method: 'GET', path: '/v1/instance' })).resolves.toBeTruthy();
    key = body.key;
    await c.request({ method: 'GET', path: '/v1/instance' });
    await expect(clientFor(fake, () => old).request({ method: 'GET', path: '/v1/instance' })).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });

  it('answers the long poll when an event comes, and resyncs past the floor', async () => {
    const fake = new FakeCloud();
    const { key, instance } = fake.issueKey();
    const c = clientFor(fake, () => key);
    const waiting = c.request<{ events: Array<{ type: string; seq: number }>; next: number; resync: boolean }>({ method: 'GET', path: '/v1/instance/events', query: { after: 0, wait: 5 } });
    setTimeout(() => fake.emit(instance.id, 'instance.updated', null, { services: ['plugins'], plan: { name: 'Team' } }), 20);
    const { body } = await waiting;
    expect(body).toMatchObject({ events: [{ type: 'instance.updated', seq: 1 }], next: 1, resync: false });
    await expect(c.request({ method: 'GET', path: '/v1/instance/events', query: { after: 9 } })).resolves.toMatchObject({ body: { resync: true, next: 1 } });
  });

  it('unlinks: every key stops at once with instance_revoked', async () => {
    const fake = new FakeCloud();
    const { key } = fake.issueKey();
    const c = clientFor(fake, () => key);
    await c.request({ method: 'DELETE', path: '/v1/instance' });
    const error = await c.request({ method: 'GET', path: '/v1/instance' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudError);
    expect(error).toMatchObject({ status: 401, code: 'instance_revoked' });
  });
});

describe('owner tags', () => {
  it('tell two owners apart without naming anyone, and differ by workspace', () => {
    const secret = 'e2e-secret-e2e-secret-e2e-secret-e2e-secret';
    const ws = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
    const person = ownerTag(secret, ws, { kind: 'person', userId: SERVER });
    expect(ownerTag(secret, ws, { kind: 'workspace' })).toBe('workspace');
    expect(person).toMatch(/^person:[A-Za-z0-9_-]{32}$/);
    expect(person).not.toContain(SERVER);
    expect(ownerTag(secret, ws, { kind: 'person', userId: SERVER })).toBe(person);
    expect(ownerTag(secret, OTHER, { kind: 'person', userId: SERVER })).not.toBe(person);
  });
});
