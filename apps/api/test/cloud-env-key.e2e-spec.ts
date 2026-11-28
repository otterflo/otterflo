// A server linked by its settings (contracts/cloud-services.md, "From the environment"):
// `OTTERFLO_CLOUD_KEY` wins, is never stored or returned, and Settings shows no link, rotate or
// unlink. With the fake cloud: no request leaves the test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const KEY = 'ofck_test_infra_0001wxyz';
const ADMIN_EMAIL = serverAdminEmail();

describe('Otterflo Cloud linked by the server’s settings (e2e)', () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof signUpWith>>;

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_KEY: KEY, SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    admin = await signUpWith(t, 'Jordan Bailey', ADMIN_EMAIL);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('is linked with the key from the environment, which is never stored or returned', async () => {
    const view = await eventually(async () => {
      const body = (await admin.agent.get('/v1/server/cloud').expect(200)).body;
      return body.status === 'linked' ? body : undefined;
    });
    expect(view).toMatchObject({ mode: 'self_hosted', canManage: true, key: { last4: 'wxyz', source: 'environment' }, linkedBy: null, linkedAt: null, account: { name: 'Fake infra' } });
    expect(JSON.stringify(view)).not.toContain(KEY);
    expect((await t.db.query(`SELECT key_sealed, key_source FROM cloud_links`)).rows[0]).toEqual({ key_sealed: null, key_source: 'environment' });
    const { fake } = await cloudOf(t);
    expect(fake.instanceOfKey(KEY)).toMatchObject({ webUrl: expect.any(String), apiUrl: 'http://api.otterflo.test' });
  });

  it('offers no other way to link, rotate or unlink', async () => {
    await admin.agent.post('/v1/server/cloud/link').send({}).expect(409);
    await admin.agent.put('/v1/server/cloud/key').send({ key: 'ofck_test_acme_0001abcd' }).expect(409);
    await admin.agent.post('/v1/server/cloud/key/rotate').expect(409);
    await admin.agent.delete('/v1/server/cloud').expect(409);
  });
});
