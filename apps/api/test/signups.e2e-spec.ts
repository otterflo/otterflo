// Who may sign up (contracts/product-api.md, "Sign-ups"): with SIGNUP_MODE=invite only listed addresses
// and domains, server admins and people with a pending invitation make accounts, by a password, an
// email code or the company lookup before it; everyone else gets SIGNUP_INVITE_ONLY and no email.
// People with an account always sign in. Server admins keep a list of their own. Its accounts are on
// domains of its own: verified ones on acme.example would show up in other suites' suggestions.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

const DANA = `dana.${randomUUID().slice(0, 8)}@otterflo.example`;
const WAITLIST = 'https://otterflo.example/waitlist';

describe('sign-ups on an invite-only server (e2e)', () => {
  let t: TestApp;
  let outbox: Array<{ to: string; subject: string }>;
  let dana: { agent: ReturnType<TestApp['browser']>; userId: string };
  let ip = 1;
  // Each request from its own address, so Better Auth's limits never get in the way.
  const browser = () => t.browser().set('X-Forwarded-For', `203.0.113.${ip++ % 250}`);
  const signUp = (email: string, name = 'Sam Taylor') => browser().post('/api/auth/sign-up/email').send({ name, email, password: PASSWORD });
  const sendCode = (email: string) => browser().post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' });
  const codeFor = (email: string) =>
    eventually(async () => {
      const mail = outbox.filter((message) => message.to === email).at(-1);
      return mail ? /^(\d{6}) is your Otterflo code$/.exec(mail.subject)?.[1] : undefined;
    });
  const unique = (local: string, domain: string) => `${local}.${randomUUID().slice(0, 8)}@${domain}`;

  beforeAll(async () => {
    t = await startTestApp({
      env: {
        SIGNUP_MODE: 'invite',
        SIGNUP_ALLOWED_DOMAINS: 'example.com, allowed.example',
        SIGNUP_ALLOWED_EMAILS: 'alex.listed@elsewhere.example',
        SIGNUP_WAITLIST_URL: WAITLIST,
        SERVER_ADMIN_EMAILS: DANA,
      },
    });
    const { MailService } = await import('../src/mail/services/mail.service.js');
    outbox = t.app.get(MailService).outbox;
    const agent = browser();
    const res = await agent.post('/api/auth/sign-up/email').send({ name: 'Dana Brooks', email: DANA, password: PASSWORD }).expect(200);
    // A server admin's address is verified.
    await t.db.query(`UPDATE users SET email_verified = true WHERE id = $1`, [res.body.user.id]);
    dana = { agent, userId: res.body.user.id as string };
  });
  afterAll(async () => {
    await t?.close();
  });

  // An open server (the default) is every other suite's: onboarding.e2e-spec.ts checks its capabilities.
  it('says so to the sign-up page', async () => {
    expect((await t.browser().get('/v1/onboarding/capabilities').expect(200)).body.signup).toEqual({ mode: 'invite', waitlistUrl: WAITLIST });
  });

  it('lets listed domains and addresses sign up, and refuses everyone else with the waitlist', async () => {
    await signUp(unique('sam', 'allowed.example')).expect(200);
    await signUp('alex.listed@elsewhere.example', 'Alex Morgan').expect(200);
    const refused = await signUp(unique('sam', 'elsewhere.example')).expect(403);
    expect(refused.body).toMatchObject({ code: 'SIGNUP_INVITE_ONLY', message: 'Otterflo is invite-only for now. Join the waitlist at otterflo.example/waitlist.' });
    // A subdomain is another domain.
    await signUp(unique('sam', 'eu.allowed.example')).expect(403);
  });

  it('sends no code to an address that may not sign up, and makes no account from one', async () => {
    const stranger = unique('casey', 'elsewhere.example');
    expect((await sendCode(stranger).expect(403)).body.code).toBe('SIGNUP_INVITE_ONLY');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(outbox.some((message) => message.to === stranger)).toBe(false);
    expect((await t.db.query(`SELECT 1 FROM users WHERE email = $1`, [stranger])).rows).toEqual([]);

    // A listed address gets its code and an account.
    const listed = unique('sam', 'allowed.example');
    await sendCode(listed).expect(200);
    const agent = browser();
    await agent.post('/api/auth/sign-in/email-otp').send({ email: listed, otp: await codeFor(listed) }).expect(200);
    expect((await t.db.query(`SELECT 1 FROM users WHERE email = $1`, [listed])).rows).toHaveLength(1);
  });

  it('lets someone with a pending invitation sign up', async () => {
    const { id: workspaceId } = await t.createWorkspace(dana.agent, 'Invite only');
    const invited = unique('sam', 'invited.example');
    await signUp(invited).expect(403);
    await dana.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: invited, role: 'member' }).expect(201);
    await sendCode(invited).expect(200);
    await signUp(invited).expect(200);
  });

  it("keeps sign-in open to people who have an account, after they're off the list", async () => {
    const sam = unique('sam', 'later.example');
    const added = (await dana.agent.post('/v1/server/sign-ups/allowed').send({ value: sam, note: 'For a while' }).expect(201)).body as Json;
    await signUp(sam).expect(200);
    await dana.agent.delete(`/v1/server/sign-ups/allowed/${added.id}`).expect(204);
    await browser().post('/api/auth/sign-in/email').send({ email: sam, password: PASSWORD }).expect(200);
    await sendCode(sam).expect(200);
  });

  it('checks again as the account is made: a code sent while listed makes none once off the list', async () => {
    const sam = unique('sam', 'briefly.example');
    const added = (await dana.agent.post('/v1/server/sign-ups/allowed').send({ value: sam }).expect(201)).body as Json;
    await sendCode(sam).expect(200);
    const code = await codeFor(sam);
    await dana.agent.delete(`/v1/server/sign-ups/allowed/${added.id}`).expect(204);
    const refused = await browser().post('/api/auth/sign-in/email-otp').send({ email: sam, otp: code }).expect(403);
    expect(refused.body.code).toBe('SIGNUP_INVITE_ONLY');
    expect((await t.db.query(`SELECT 1 FROM users WHERE email = $1`, [sam])).rows).toEqual([]);
  });

  it('reads company sites only for addresses that may sign up', async () => {
    const refused = await browser().post('/v1/onboarding/lookups').send({ email: unique('casey', 'elsewhere.example') }).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'forbidden', reason: 'invite_only', message: expect.stringContaining('invite-only') });
    await browser().post('/v1/onboarding/lookups').send({ email: unique('casey', 'gmail.com') }).expect(403);
    await browser().post('/v1/onboarding/lookups').send({ email: unique('sam', 'allowed.example') }).expect(202);
  });

  it("keeps the server admins' list: theirs to read and change, nobody else's", async () => {
    const view = (await dana.agent.get('/v1/server/sign-ups').expect(200)).body as Json;
    expect(view).toMatchObject({
      mode: 'invite',
      waitlistUrl: WAITLIST,
      fromSettings: { emails: ['alex.listed@elsewhere.example'], domains: ['example.com', 'allowed.example'] },
      allowed: expect.any(Array),
    });

    const domain = `team-${randomUUID().slice(0, 8)}.example`;
    const added = (await dana.agent.post('/v1/server/sign-ups/allowed').send({ value: `@${domain.toUpperCase()}`, note: "Acme's team" }).expect(201)).body as Json;
    expect(added).toEqual({
      id: expect.any(String),
      kind: 'domain',
      value: domain,
      note: "Acme's team",
      addedBy: { userId: dana.userId, name: 'Dana Brooks' },
      createdAt: expect.any(String),
    });
    expect(((await dana.agent.get('/v1/server/sign-ups').expect(200)).body.allowed as Json[])[0]).toMatchObject({ id: added.id, value: domain });
    await signUp(`sam@${domain}`).expect(200);
    expect((await dana.agent.post('/v1/server/sign-ups/allowed').send({ value: domain }).expect(409)).body.error.code).toBe('conflict');
    expect((await dana.agent.post('/v1/server/sign-ups/allowed').send({ value: 'not a domain' }).expect(400)).body.error.code).toBe('invalid');
    await dana.agent.delete(`/v1/server/sign-ups/allowed/${added.id}`).expect(204);
    await dana.agent.delete(`/v1/server/sign-ups/allowed/${added.id}`).expect(404);
    await signUp(`casey@${domain}`).expect(403);

    // Anyone else, members and owners of workspaces included: 403. Signed out: 401.
    const sam = await t.signUp('Sam Taylor');
    await t.createWorkspace(sam.agent, 'Sam’s');
    expect((await sam.agent.get('/v1/server/sign-ups').expect(403)).body.error.code).toBe('forbidden');
    await sam.agent.post('/v1/server/sign-ups/allowed').send({ value: 'sneaky.example' }).expect(403);
    await t.browser().get('/v1/server/sign-ups').expect(401);
  });
});
