// Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): with both keys set, a code by
// email and a password sign-up need a token the widget made on the web app's host, checked with
// siteverify before any code or email goes out; siteverify unreachable, nothing goes out (503). A fake
// siteverify stands in for Cloudflare: no test calls it.
import { randomInt, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Outbox = Array<{ to: string; subject: string }>;

const SITE_KEY = '1x00000000000000000000AA';
const SECRET = 'e2e-turnstile-secret';
const unique = (name: string) => `${name}.${randomUUID().slice(0, 8)}@acme.example`;
const clientAddress = () => `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;

/** What the fake siteverify answers each token. */
function answerFor(token: string): { status: number; body: unknown } {
  const web = new URL(WEB_ORIGIN).hostname;
  if (token.startsWith('good')) return { status: 200, body: { success: true, hostname: web, 'error-codes': [] } };
  if (token === 'elsewhere') return { status: 200, body: { success: true, hostname: 'evil.example', 'error-codes': [] } };
  if (token === 'cloudflare-down') return { status: 502, body: { error: 'bad gateway' } };
  return { status: 200, body: { success: false, 'error-codes': ['invalid-input-response'] } };
}

describe('Turnstile on sign-up (e2e)', () => {
  let t: TestApp;
  let fake: Server;
  let outbox: Outbox;
  const seen: Array<Record<string, unknown>> = [];

  const sendCode = (email: string, from: string, token?: string) => {
    const req = t.browser().set('X-Forwarded-For', from);
    if (token !== undefined) req.set('x-turnstile-token', token);
    return req.post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });
  };
  const signUp = (email: string, token?: string) => {
    const req = t.browser().set('X-Forwarded-For', clientAddress());
    if (token !== undefined) req.set('x-turnstile-token', token);
    return req.post('/api/auth/sign-up/email').send({ name: 'Sam Taylor', email, password: PASSWORD });
  };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        seen.push(body);
        const answer = body.secret === SECRET ? answerFor(String(body.response)) : { status: 200, body: { success: false, 'error-codes': ['invalid-input-secret'] } };
        res.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const verifyUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/turnstile/v0/siteverify`;
    t = await startTestApp({ env: { TURNSTILE_SITE_KEY: SITE_KEY, TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_VERIFY_URL: verifyUrl } });
    const { MailService } = await import('../src/mail/services/mail.service.js');
    outbox = t.app.get(MailService).outbox;
  });
  afterAll(async () => {
    await t?.close();
    await new Promise((resolve) => fake?.close(resolve));
  });

  it('gives the web app the site key, never the secret', async () => {
    const capabilities = (await t.browser().get('/v1/onboarding/capabilities').expect(200)).body;
    expect(capabilities.turnstile).toEqual({ siteKey: SITE_KEY });
    expect(JSON.stringify(capabilities)).not.toContain(SECRET);
  });

  it('sends a code for a good token, checked with the secret and the client address', async () => {
    const alex = unique('alex');
    const from = clientAddress();
    await sendCode(alex, from, 'good-1').expect(200);
    expect(seen.at(-1)).toEqual({ secret: SECRET, response: 'good-1', remoteip: from });
    await eventually(async () => (outbox.some((mail) => mail.to === alex) ? true : undefined));
  });

  it('refuses a missing, refused or misplaced token with 400 TURNSTILE_FAILED, and sends nothing', async () => {
    const dana = unique('dana');
    const before = seen.length;
    const missing = await sendCode(dana, clientAddress()).expect(400);
    expect(missing.body).toEqual({ code: 'TURNSTILE_FAILED', message: expect.stringMatching(/^Confirm you're a person first/) });
    // No token, no call to siteverify.
    expect(seen.length).toBe(before);
    for (const token of ['made-up', 'elsewhere']) {
      const refused = await sendCode(dana, clientAddress(), token).expect(400);
      expect(refused.body).toEqual({ code: 'TURNSTILE_FAILED', message: "We couldn't confirm you're a person. Try again." });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(outbox.some((mail) => mail.to === dana)).toBe(false);
  });

  it('fails closed with 503 when siteverify is unreachable', async () => {
    const lee = unique('lee');
    const down = await sendCode(lee, clientAddress(), 'cloudflare-down').expect(503);
    expect(down.body).toEqual({ code: 'TURNSTILE_UNAVAILABLE', message: "We can't confirm you're a person right now. Try again in a minute." });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(outbox.some((mail) => mail.to === lee)).toBe(false);
  });

  it('checks a password sign-up the same way: no account without a good token', async () => {
    const sam = unique('sam');
    expect((await signUp(sam).expect(400)).body.code).toBe('TURNSTILE_FAILED');
    expect((await signUp(sam, 'refused').expect(400)).body.code).toBe('TURNSTILE_FAILED');
    expect((await t.db.query(`SELECT 1 FROM users WHERE email = $1`, [sam])).rowCount).toBe(0);
    await signUp(sam, 'good-2').expect(200);
    expect((await t.db.query(`SELECT 1 FROM users WHERE email = $1`, [sam])).rowCount).toBe(1);
  });

  it('leaves signing in with a password and other routes alone', async () => {
    const sam = unique('sam');
    await signUp(sam, 'good-3').expect(200);
    await t.browser().post('/api/auth/sign-in/email').send({ email: sam, password: PASSWORD }).expect(200);
  });

  it('lets the web app send the token across origins', async () => {
    const preflight = await t
      .browser()
      .options('/api/auth/email-otp/send-verification-otp')
      .set('Origin', WEB_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type, x-turnstile-token');
    expect(preflight.status).toBeLessThan(300);
    expect(String(preflight.headers['access-control-allow-headers'])).toContain('x-turnstile-token');
  });
});
