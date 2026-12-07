// Email caps (contracts/product-api.md, "Email caps"): sign-in codes per address and per client
// address an hour, invitations per workspace a day, and the deployment's daily ceiling, counted in
// Redis. Each run uses addresses and client addresses of its own, so runs never share a count.
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Outbox = Array<{ to: string; subject: string }>;

const unique = (name: string) => `${name}.${randomUUID().slice(0, 8)}@acme.example`;
const clientAddress = () => `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;

async function outboxOf(t: TestApp): Promise<Outbox> {
  const { MailService } = await import('../src/mail/services/mail.service.js');
  return t.app.get(MailService).outbox;
}

describe('email caps (e2e)', () => {
  let t: TestApp;
  let outbox: Outbox;
  const sendCode = (email: string, from: string) =>
    t.browser().set('X-Forwarded-For', from).post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });

  beforeAll(async () => {
    t = await startTestApp({ env: { MAIL_CODES_PER_ADDRESS_HOUR: '2', MAIL_CODES_PER_CLIENT_HOUR: '3', MAIL_INVITATIONS_PER_WORKSPACE_DAY: '2' } });
    outbox = await outboxOf(t);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('sends two codes an hour to one address, then answers 429 with when to try again', async () => {
    const alex = unique('alex');
    await sendCode(alex, clientAddress()).expect(200);
    await sendCode(alex.toUpperCase(), clientAddress()).expect(200);
    await eventually(async () => (outbox.filter((mail) => mail.to === alex).length === 2 ? true : undefined));

    const refused = await sendCode(alex, clientAddress()).expect(429);
    expect(refused.body).toEqual({ code: 'RATE_LIMITED', message: 'Too many codes went to this address. Try again in 60 minutes.' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(3500);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(outbox.filter((mail) => mail.to === alex)).toHaveLength(2);
  });

  it('sends three codes an hour asked for from one client address, whichever addresses', async () => {
    const from = clientAddress();
    for (const name of ['sam', 'dana', 'lee']) await sendCode(unique(name), from).expect(200);
    const casey = unique('casey');
    const refused = await sendCode(casey, from).expect(429);
    expect(refused.body.message).toBe('Too many codes were asked for from this network. Try again in 60 minutes.');
    // From another network the same address gets its code.
    await sendCode(casey, clientAddress()).expect(200);
  });

  it('counts password sign-ups and +tagged addresses against the same caps', async () => {
    const signUp = (email: string, from: string) =>
      t.browser().set('X-Forwarded-For', from).post('/api/auth/sign-up/email').send({ name: 'Alex Morgan', email, password: 'correct-horse-battery-staple' });
    // Per address: alex@ and alex+1@ are one address, so a third code is refused.
    const alex = unique('alex');
    const tagged = alex.replace('@', '+1@');
    await signUp(alex, clientAddress()).expect(200);
    await signUp(tagged, clientAddress()).expect(200);
    const refused = await sendCode(alex.replace('@', '+2@'), clientAddress()).expect(429);
    expect(refused.body.message).toBe('Too many codes went to this address. Try again in 60 minutes.');

    // Per client: three sign-ups from one network, then the fourth is refused, whichever way it asks.
    const from = clientAddress();
    for (const name of ['sam', 'dana', 'lee']) await signUp(unique(name), from).expect(200);
    const fourth = await signUp(unique('casey'), from).expect(429);
    expect(fourth.body.message).toBe('Too many codes were asked for from this network. Try again in 60 minutes.');
  });

  it("sends a signed-in person's verification link again, to their own address only, and counts it", async () => {
    const from = clientAddress();
    const sam = unique('sam');
    const browser = t.browser().set('X-Forwarded-For', from);
    await browser.post('/api/auth/sign-up/email').send({ name: 'Sam Taylor', email: sam, password: 'correct-horse-battery-staple' }).expect(200);
    const resend = (email: string) => browser.post('/api/auth/send-verification-email').set('X-Forwarded-For', from).send({ email, callbackURL: '/' });

    await resend(sam).expect(200);
    await eventually(async () => (outbox.some((mail) => mail.to === sam && mail.subject === 'Confirm your email for Otterflo') ? true : undefined));
    // Someone else's address: refused, nothing sent.
    const dana = unique('dana');
    await resend(dana).expect(400);
    // Signed out, nobody can make the API mail an address.
    const signedOut = await t.browser().set('X-Forwarded-For', clientAddress()).post('/api/auth/send-verification-email').send({ email: sam }).expect(401);
    expect(signedOut.body.message).toBe('Sign in to have the verification email sent again.');
    // The sign-up and the first resend were two of Sam's two an hour: the third is refused.
    const refused = await resend(sam).expect(429);
    expect(refused.body.message).toBe('Too many codes went to this address. Try again in 60 minutes.');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(outbox.filter((mail) => mail.to === dana)).toHaveLength(0);
  });

  it('counts one IPv6 /64 as one client address', async () => {
    const prefix = `2001:db8:${randomInt(1, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`;
    for (const host of ['1', '2', '3']) await sendCode(unique('sam'), `${prefix}::${host}`).expect(200);
    const refused = await sendCode(unique('dana'), `${prefix}:aaaa:bbbb:cccc:dddd`).expect(429);
    expect(refused.body.message).toBe('Too many codes were asked for from this network. Try again in 60 minutes.');
  });

  it('lets a workspace send two invitations a day, each workspace on its own', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Capped');
    const invite = (id: string, email: string) => owner.agent.post(`/v1/workspaces/${id}/invitations`).send({ email, role: 'member' });

    await invite(workspaceId, unique('sam')).expect(201);
    await invite(workspaceId, unique('dana')).expect(201);
    const lee = unique('lee');
    const refused = await invite(workspaceId, lee).expect(429);
    expect(refused.body.error).toMatchObject({
      code: 'rate_limited',
      reason: 'invitations',
      message: 'This workspace sent its 2 invitations for today. Try again tomorrow.',
    });
    expect(refused.body.error.retryAfter).toBeGreaterThan(86_000);
    // Nothing was made or sent for the refused one.
    expect((await t.db.query(`SELECT 1 FROM "workspace_invitations" WHERE "email" = $1`, [lee])).rowCount).toBe(0);
    expect(outbox.some((mail) => mail.to === lee)).toBe(false);

    const { id: other } = await t.createWorkspace(owner.agent, 'Another');
    await invite(other, lee).expect(201);
  });
});

describe('the daily email ceiling (e2e)', () => {
  let t: TestApp;
  let outbox: Outbox;
  const sendCode = (email: string) =>
    t.browser().set('X-Forwarded-For', clientAddress()).post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });

  beforeAll(async () => {
    t = await startTestApp({ env: { MAIL_DAILY_LIMIT: '3' } });
    outbox = await outboxOf(t);
    // The day's count is the deployment's: start this one from nothing. No other suite sets a ceiling.
    const { mailCapKeys } = await import('../src/mail/lib/mail-caps.js');
    await t.redis.del(mailCapKeys.day(new Date()));
  });
  afterAll(async () => {
    await t?.close();
  });

  it('stops codes and invitations once the day’s email is sent, until midnight UTC', async () => {
    // A password sign-up counts as a code (it mails its link in production): this one comes first.
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Quiet');
    const sent = [unique('alex'), unique('sam'), unique('dana')];
    for (const email of sent) await sendCode(email).expect(200);
    await eventually(async () => (sent.every((email) => outbox.some((mail) => mail.to === email)) ? true : undefined));

    const refused = await sendCode(unique('lee')).expect(429);
    expect(refused.body).toEqual({ code: 'RATE_LIMITED', message: "Otterflo can't send more email today. Try again tomorrow." });
    const midnight = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(Math.ceil((midnight - Date.now()) / 1000) + 1);

    const invitation = await owner.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: unique('casey'), role: 'member' }).expect(429);
    expect(invitation.body.error).toMatchObject({ code: 'rate_limited', reason: 'daily' });
  });
});
