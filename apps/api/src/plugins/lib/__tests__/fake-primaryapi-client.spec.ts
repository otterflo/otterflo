import { describe, expect, it } from 'vitest';
import { FAKE_REFUSED_KEY, FakePrimaryApiClient } from '../fake-primaryapi-client.js';
import { PrimaryApiError } from '../primaryapi-client.js';

const KEY = 'pa_live_acme_0001';
const redirect = 'https://api.otterflo.example/v1/plugins/connect/return/state';

describe('the fake PrimaryAPI', () => {
  it('connects an invite and redirects with the connection, as PrimaryAPI does', async () => {
    const fake = new FakePrimaryApiClient('https://api.otterflo.example/v1/plugins/primaryapi/fake/consent');
    const invite = await fake.createInvite(KEY, 'gmail', { customId: 'of:a:w:b', redirectUrl: redirect, expiresInDays: 1 });
    expect(invite.continueUrl).toBe(`https://api.otterflo.example/v1/plugins/primaryapi/fake/consent/${invite.id}`);
    const back = new URL(fake.consent(invite.id, { account: 'hello@acme.example' }));
    expect(back.searchParams.get('status')).toBe('connected');
    const app = await fake.connectedApp(KEY, back.searchParams.get('connection_id')!);
    expect(app).toMatchObject({ provider: 'gmail', label: 'hello@acme.example', customId: 'of:a:w:b', inviteId: invite.id, status: 'active' });
    // Used once.
    expect(new URL(fake.consent(invite.id, {})).searchParams.get('error')).toBe('invite_unavailable');
  });

  it('keeps one connected app per account: a second connect updates it and takes a free customId', async () => {
    const fake = new FakePrimaryApiClient('https://x.example/c');
    const first = await fake.createInvite(KEY, 'gmail', { customId: 'one', redirectUrl: redirect, expiresInDays: 1 });
    const id = new URL(fake.consent(first.id, { account: 'same@acme.example' })).searchParams.get('connection_id');
    const second = await fake.createInvite(KEY, 'gmail', { customId: 'two', redirectUrl: redirect, expiresInDays: 1 });
    expect(new URL(fake.consent(second.id, { account: 'same@acme.example' })).searchParams.get('connection_id')).toBe(id);
    expect((await fake.connectedApp(KEY, id!))?.customId).toBe('two');
  });

  it('runs writes once per idempotency key, and refuses bad keys', async () => {
    const fake = new FakePrimaryApiClient('https://x.example/c');
    const invite = await fake.createInvite(KEY, 'gmail', { customId: 'c', redirectUrl: redirect, expiresInDays: 1 });
    const id = new URL(fake.consent(invite.id, {})).searchParams.get('connection_id')!;
    const first = await fake.run(KEY, 'gmail.send', { connection: id, to: ['a@acme.example'], subject: 's', text: 't' }, { idempotencyKey: 'k1', waitSeconds: 1 });
    const again = await fake.run(KEY, 'gmail.send', { connection: id, to: ['a@acme.example'], subject: 's', text: 't' }, { idempotencyKey: 'k1', waitSeconds: 1 });
    expect(again).toEqual(first);
    expect(fake.calls.filter((call) => call.sku === 'gmail.send')).toHaveLength(1);
    await expect(fake.checkKey(FAKE_REFUSED_KEY)).rejects.toBeInstanceOf(PrimaryApiError);
    await expect(fake.balance('nonsense')).rejects.toMatchObject({ status: 401 });
  });
});
