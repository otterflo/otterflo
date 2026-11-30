// Better Auth's rate limits counted in Redis (contracts/product-api.md, "Rate limits"), so every API
// instance shares one count: a count another instance made refuses here, and a count that isn't in
// Redis any more refuses nothing. Limits are on in production; this suite turns them on.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

const PREFIX = 'otterflo:auth-rate:';

describe("Better Auth's rate limits in Redis (e2e)", () => {
  let t: TestApp;
  const sendCode = (ip: string) =>
    t.browser().set('X-Forwarded-For', ip).post('/api/auth/email-otp/send-verification-otp').send({ email: 'alex@acme.example', type: 'sign-in' });
  const keysFor = async (ip: string) => {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [next, found] = await t.redis.scan(cursor, 'MATCH', `${PREFIX}*`, 'COUNT', 1000);
      cursor = next;
      keys.push(...found.filter((key) => key.includes(ip)));
    } while (cursor !== '0');
    return keys;
  };

  beforeAll(async () => {
    // Better Auth's limits alone: the email caps, on with them, are mail-caps.e2e-spec.ts's.
    t = await startTestApp({ env: { AUTH_RATE_LIMIT: 'on', MAIL_CODES_PER_ADDRESS_HOUR: '0', MAIL_CODES_PER_CLIENT_HOUR: '0' } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('counts email codes per address in Redis, and refuses past the limit with how long to wait', async () => {
    const ip = '198.51.100.71';
    for (const key of await keysFor(ip)) await t.redis.del(key);
    for (let i = 0; i < 3; i++) await sendCode(ip).expect(200);
    const refused = await sendCode(ip).expect(429);
    expect(Number(refused.headers['x-retry-after'])).toBeGreaterThan(0);
    const [key] = await keysFor(ip);
    expect(key).toBeDefined();
    expect(await t.redis.get(key!)).toBe('4');
    expect(await t.redis.pttl(key!)).toBeGreaterThan(0);
    // Another address has a count of its own.
    await sendCode('198.51.100.72').expect(200);
  });

  it("forgets nothing in memory: the count is Redis's alone", async () => {
    const ip = '198.51.100.73';
    for (let i = 0; i < 3; i++) await sendCode(ip).expect(200);
    await sendCode(ip).expect(429);
    for (const key of await keysFor(ip)) await t.redis.del(key);
    await sendCode(ip).expect(200);
  });

  it('refuses a count another instance made', async () => {
    const ip = '198.51.100.74';
    await sendCode(ip).expect(200);
    const [key] = await keysFor(ip);
    // As if another instance had sent two more.
    await t.redis.incrby(key!, 2);
    await sendCode(ip).expect(429);
  });
});
