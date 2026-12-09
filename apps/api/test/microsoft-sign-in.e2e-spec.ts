// Sign in with Microsoft (contracts/product-api.md, "Auth"): the real Better Auth sign-in, link and
// callback routes, with the test playing Microsoft's token endpoint (no network). Microsoft's email
// is whatever a directory says, so it signs into or links to an existing account only when proven
// (xms_edov, or a personal account's verified primary address); anything else asks for an email
// code first. Accounts are keyed on tid:oid, tokens are stored encrypted, sign-ups pass the gate.
import { randomUUID } from 'node:crypto';
import { symmetricDecrypt } from 'better-auth/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MICROSOFT_CONSUMER_TENANT } from '../src/auth/lib/microsoft-sign-in.js';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Browser = ReturnType<TestApp['browser']>;

const SECRET = 'e2e-secret-e2e-secret-e2e-secret-e2e-secret';
const MICROSOFT = { MICROSOFT_CLIENT_ID: '6a1b2c3d-0000-4000-8000-00000000acme', MICROSOFT_CLIENT_SECRET: 'local-test-secret' };
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
/** Acme's own work tenant, whose admin verified acme.example. */
const ACME_TENANT = '3f1c2a4e-8b7d-4c6a-9e2f-1a2b3c4d5e6f';
/** Somebody else's tenant: its admin can make users with any email they like. */
const OTHER_TENANT = '7e7e7e7e-1111-4222-8333-944444444444';
const WELCOME = `${WEB_ORIGIN}/welcome`;
const SIGN_IN_PAGE = `${WEB_ORIGIN}/sign-in`;

/** An id token as Microsoft shapes one. Better Auth's code flow decodes it; it doesn't check its signature. */
function idToken(claims: Json): string {
  const part = (value: Json) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${part({ ver: '2.0', aud: MICROSOFT.MICROSOFT_CLIENT_ID, iat: now, exp: now + 3600, ...claims })}.c2lnbmF0dXJl`;
}

interface Person {
  tid: string;
  oid?: string;
  email: string;
  name?: string;
  /** Extra claims: xms_edov, verified_primary_email, email_verified. */
  claims?: Json;
}

const unique = (local: string, domain: string) => `${local}.${randomUUID().slice(0, 8)}@${domain}`;

describe('Sign in with Microsoft (e2e)', () => {
  let t: TestApp;
  let outbox: Array<{ to: string; subject: string; text: string }>;
  const realFetch = globalThis.fetch;
  /** What Microsoft's token endpoint answers next. */
  let answer: Json = {};

  /** Plays Microsoft for one round trip that `start` began: the code, then the callback. */
  async function finish(browser: Browser, authorizeUrl: string, person: Person) {
    const authorize = new URL(authorizeUrl);
    expect(authorize.origin).toBe('https://login.microsoftonline.com');
    const oid = person.oid ?? randomUUID();
    answer = {
      access_token: `eyJ0eXAi.${oid}.access`,
      id_token: idToken({ iss: `https://login.microsoftonline.com/${person.tid}/v2.0`, tid: person.tid, oid, sub: `pairwise-${oid}`, email: person.email, name: person.name ?? 'Alex Morgan', ...person.claims }),
      expires_in: 3599,
      token_type: 'Bearer',
      scope: 'openid profile email User.Read',
    };
    const back = await browser.get(`/api/auth/callback/microsoft?code=test-code&state=${encodeURIComponent(authorize.searchParams.get('state')!)}`).expect(302);
    return { oid, location: back.headers.location as string, idToken: answer.id_token as string };
  }

  /** Signs in with Microsoft through the real routes, from a browser of its own (or `browser`). */
  async function signInWithMicrosoft(person: Person, browser: Browser = t.browser()) {
    const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'microsoft', callbackURL: WELCOME, errorCallbackURL: SIGN_IN_PAGE }).expect(200);
    return { browser, ...(await finish(browser, started.body.url as string, person)) };
  }

  /** Connects Microsoft from Settings › Account: a signed-in browser. */
  async function connectMicrosoft(browser: Browser, person: Person) {
    const started = await browser.post('/api/auth/link-social').send({ provider: 'microsoft', callbackURL: `${WEB_ORIGIN}/settings/account`, errorCallbackURL: `${WEB_ORIGIN}/settings/account` }).expect(200);
    return finish(browser, started.body.url as string, person);
  }

  /** Signs in with an email code, as the sign-up page does. */
  async function signInWithCode(email: string) {
    const browser = t.browser();
    await browser.post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' }).expect(200);
    const code = await eventually(async () => {
      const mail = outbox.filter((message) => message.to === email).at(-1);
      return mail ? /^(\d{6}) is your Otterflo code$/.exec(mail.subject)?.[1] : undefined;
    });
    const res = await browser.post('/api/auth/sign-in/email-otp').send({ email, otp: code }).expect(200);
    return { browser, userId: res.body.user.id as string };
  }

  /** A person with a password and a verified address (production verifies it before they sign in). */
  async function verifiedPerson(name: string) {
    const person = await t.signUp(name);
    await t.db.query(`UPDATE users SET email_verified = true WHERE id = $1`, [person.userId]);
    return person;
  }

  const microsoftAccounts = async (userId: string) =>
    (await t.db.query(`SELECT account_id, access_token, refresh_token, id_token FROM accounts WHERE provider_id = 'microsoft' AND user_id = $1`, [userId])).rows as Json[];
  const userByEmail = async (email: string) => (await t.db.query(`SELECT id, name, image, email_verified FROM users WHERE email = $1`, [email])).rows[0] as Json | undefined;
  const signedInAs = async (browser: Browser) => {
    const res = await browser.get('/v1/me');
    return res.status === 200 ? (res.body.user.id as string) : null;
  };
  const errorOf = (location: string) => new URL(location).searchParams.get('error');

  beforeAll(async () => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(TOKEN_ENDPOINT)) return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.includes('microsoft')) throw new Error(`The test reached Microsoft: ${url}`);
      return realFetch(input, init);
    }) as typeof fetch;
    // An invite-only server, so every Microsoft sign-up meets the gate: t.signUp's example.com and
    // the tenants' domains may sign up, nobody else.
    t = await startTestApp({ env: { ...MICROSOFT, SIGNUP_MODE: 'invite', SIGNUP_ALLOWED_DOMAINS: 'example.com, acme.example, outlook.example' } });
    const { MailService } = await import('../src/mail/services/mail.service.js');
    outbox = t.app.get(MailService).outbox;
  });
  afterAll(async () => {
    globalThis.fetch = realFetch;
    await t?.close();
  });

  it('is offered, and asks Microsoft only for sign-in scopes, letting the person pick the account', async () => {
    expect((await t.browser().get('/v1/auth/providers').expect(200)).body).toEqual({ google: false, microsoft: true });
    const started = await t.browser().post('/api/auth/sign-in/social').send({ provider: 'microsoft', callbackURL: WELCOME }).expect(200);
    const url = new URL(started.body.url as string);
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('scope')).toBe('openid profile email User.Read');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('client_id')).toBe(MICROSOFT.MICROSOFT_CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/auth\/callback\/microsoft$/);
  });

  describe('a new sign-up through the gate', () => {
    it('makes a verified account from a proven email, keyed on tid:oid, with its tokens encrypted and its name fitted', async () => {
      const email = unique('alex', 'acme.example');
      const longName = `  ${'Alex Morgan '.repeat(12)}`;
      const { browser, oid, location, idToken: given } = await signInWithMicrosoft({ tid: ACME_TENANT, email, name: longName, claims: { xms_edov: true } });
      expect(location).toBe(WELCOME);
      const user = await userByEmail(email);
      expect(user).toMatchObject({ email_verified: true, image: null });
      expect([...user!.name].length).toBeLessThanOrEqual(100);
      expect(user!.name.startsWith('Alex Morgan')).toBe(true);
      expect(await signedInAs(browser)).toBe(user!.id);

      const [account] = await microsoftAccounts(user!.id);
      expect(account!.account_id).toBe(`${ACME_TENANT}:${oid}`);
      expect(account!.refresh_token).toBeNull();
      for (const column of ['access_token', 'id_token']) expect(account![column], column).toMatch(/^[0-9a-f]+$/);
      expect(await symmetricDecrypt({ key: SECRET, data: account!.access_token })).toBe(`eyJ0eXAi.${oid}.access`);
      expect(await symmetricDecrypt({ key: SECRET, data: account!.id_token })).toBe(given);

      // The same Microsoft user signs in again, by tid:oid, even after their directory changed their email.
      const again = await signInWithMicrosoft({ tid: ACME_TENANT, oid, email: unique('renamed', 'acme.example'), claims: { xms_edov: true } });
      expect(again.location).toBe(WELCOME);
      expect(await signedInAs(again.browser)).toBe(user!.id);
      expect(((await again.browser.get('/api/auth/list-accounts').expect(200)).body as Json[]).map((a) => a.providerId)).toEqual(['microsoft']);
    });

    it('refuses an address the invite-only server does not take, and makes no account', async () => {
      const email = unique('casey', 'elsewhere.example');
      const { browser, location } = await signInWithMicrosoft({ tid: ACME_TENANT, email, claims: { xms_edov: true } });
      expect(location.startsWith(SIGN_IN_PAGE)).toBe(true);
      expect(errorOf(location)).toBe('SIGNUP_INVITE_ONLY');
      expect(await userByEmail(email)).toBeUndefined();
      expect(await signedInAs(browser)).toBeNull();
    });

    it('makes an unproven email an unverified account with no session and no link mailed; an email code confirms it and drops that Microsoft sign-in', async () => {
      const email = unique('jordan', 'acme.example');
      const before = outbox.length;
      const first = await signInWithMicrosoft({ tid: ACME_TENANT, email, name: 'Jordan Carter' });
      expect(errorOf(first.location)).toBe('email_not_verified');
      expect(await signedInAs(first.browser)).toBeNull();
      const user = await userByEmail(email);
      expect(user).toMatchObject({ email_verified: false });
      expect(await microsoftAccounts(user!.id)).toHaveLength(1);
      // No verification link for it: that would keep the Microsoft sign-in on the account.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(outbox.slice(before).filter((mail) => mail.to === email)).toEqual([]);

      // Signing in with Microsoft again still gives no session.
      const second = await signInWithMicrosoft({ tid: ACME_TENANT, oid: first.oid, email });
      expect(errorOf(second.location)).toBe('email_not_verified');

      // The inbox's owner proves it with a code: the account is verified, the unproven Microsoft
      // sign-in is gone, and Microsoft can be connected again from Settings.
      const owner = await signInWithCode(email);
      expect(owner.userId).toBe(user!.id);
      expect(await userByEmail(email)).toMatchObject({ email_verified: true });
      expect(await microsoftAccounts(user!.id)).toEqual([]);
      const linked = await connectMicrosoft(owner.browser, { tid: ACME_TENANT, oid: first.oid, email });
      expect(linked.location).toBe(`${WEB_ORIGIN}/settings/account`);
      expect((await microsoftAccounts(user!.id)).map((a) => a.account_id)).toEqual([`${ACME_TENANT}:${first.oid}`]);
    });
  });

  describe('an existing account with the same email', () => {
    it('links a proven email (xms_edov) and signs in to that account', async () => {
      const sam = await verifiedPerson('Sam Taylor');
      const { browser, oid, location } = await signInWithMicrosoft({ tid: ACME_TENANT, email: sam.email, name: 'Sam Taylor', claims: { xms_edov: true } });
      expect(location).toBe(WELCOME);
      expect(await signedInAs(browser)).toBe(sam.userId);
      expect((await microsoftAccounts(sam.userId)).map((a) => a.account_id)).toEqual([`${ACME_TENANT}:${oid}`]);
    });

    it('links a personal Microsoft account whose email is its verified primary address', async () => {
      const casey = await verifiedPerson('Casey Foster');
      const { browser, oid, location } = await signInWithMicrosoft({
        tid: MICROSOFT_CONSUMER_TENANT,
        email: casey.email,
        name: 'Casey Foster',
        claims: { verified_primary_email: [casey.email.toUpperCase()] },
      });
      expect(location).toBe(WELCOME);
      expect(await signedInAs(browser)).toBe(casey.userId);
      expect((await microsoftAccounts(casey.userId)).map((a) => a.account_id)).toEqual([`${MICROSOFT_CONSUMER_TENANT}:${oid}`]);
    });

    it("doesn't link an unproven email: it asks for an email code, after which Microsoft connects from Settings", async () => {
      const dana = await verifiedPerson('Dana Brooks');
      const { browser, oid, location } = await signInWithMicrosoft({ tid: ACME_TENANT, email: dana.email, name: 'Dana Brooks' });
      expect(location.startsWith(SIGN_IN_PAGE)).toBe(true);
      expect(errorOf(location)).toBe('account_not_linked');
      expect(await signedInAs(browser)).toBeNull();
      expect(await microsoftAccounts(dana.userId)).toEqual([]);

      // The code proves the inbox; signed in, Dana connects that same Microsoft account.
      const owner = await signInWithCode(dana.email);
      expect(owner.userId).toBe(dana.userId);
      await connectMicrosoft(owner.browser, { tid: ACME_TENANT, oid, email: dana.email });
      expect((await microsoftAccounts(dana.userId)).map((a) => a.account_id)).toEqual([`${ACME_TENANT}:${oid}`]);
      // From then on Microsoft signs Dana in, by tid:oid.
      const later = await signInWithMicrosoft({ tid: ACME_TENANT, oid, email: dana.email });
      expect(later.location).toBe(WELCOME);
      expect(await signedInAs(later.browser)).toBe(dana.userId);
    });

    it("can't be taken over by a tenant admin who set the victim's email on a user of their own", async () => {
      const alex = await verifiedPerson('Alex Morgan');
      // Every claim the attacker's directory controls says "verified"; none of them counts.
      const attacker = { tid: OTHER_TENANT, email: alex.email, name: 'Alex Morgan', claims: { email_verified: true, verified_primary_email: [alex.email], xms_edov: false } };
      const { browser, location } = await signInWithMicrosoft(attacker);
      expect(errorOf(location)).toBe('account_not_linked');
      expect(await signedInAs(browser)).toBeNull();
      expect(await microsoftAccounts(alex.userId)).toEqual([]);
      // A different-case address, or connecting from someone else's session, doesn't get around it.
      const { location: upper } = await signInWithMicrosoft({ ...attacker, email: alex.email.toUpperCase() });
      expect(errorOf(upper)).toBe('account_not_linked');
      const mallory = await verifiedPerson('Sam Taylor');
      const linked = await connectMicrosoft(mallory.agent, attacker);
      expect(errorOf(linked.location)).not.toBeNull();
      expect(await microsoftAccounts(alex.userId)).toEqual([]);
      expect(await microsoftAccounts(mallory.userId)).toEqual([]);
      // Alex still signs in with the password, to the same account.
      const res = await t.browser().post('/api/auth/sign-in/email').send({ email: alex.email, password: PASSWORD }).expect(200);
      expect(res.body.user.id).toBe(alex.userId);
    });

    it("can't pre-claim an address: an account made first with someone else's unproven email is the inbox owner's once they prove it", async () => {
      const email = unique('victim', 'acme.example');
      // The attacker's tenant sets the address before its owner ever uses Otterflo.
      const attacker = await signInWithMicrosoft({ tid: OTHER_TENANT, email, name: 'Not The Owner' });
      expect(errorOf(attacker.location)).toBe('email_not_verified');
      const made = await userByEmail(email);
      expect(await microsoftAccounts(made!.id)).toHaveLength(1);
      // No verification link can be had for it, signed in or not.
      expect((await t.browser().post('/api/auth/send-verification-email').send({ email }).expect(401)).body.code).toBe('UNAUTHORIZED');

      // The owner resets a password from the emailed link: the attacker's Microsoft sign-in goes.
      await t.browser().post('/api/auth/request-password-reset').send({ email, redirectTo: `${WEB_ORIGIN}/reset-password` }).expect(200);
      const token = await eventually(async () => {
        const mail = outbox.filter((message) => message.to === email).at(-1);
        return mail ? /reset-password\/([A-Za-z0-9_-]+)/.exec(mail.text)?.[1] : undefined;
      });
      await t.browser().post('/api/auth/reset-password').send({ token, newPassword: 'a-brand-new-horse-staple' }).expect(200);
      expect(await microsoftAccounts(made!.id)).toEqual([]);
      expect(await userByEmail(email)).toMatchObject({ email_verified: true });
      // The attacker's Microsoft user can't get back in: the address is the owner's now, and unproven.
      const retry = await signInWithMicrosoft({ tid: OTHER_TENANT, oid: attacker.oid, email });
      expect(errorOf(retry.location)).toBe('account_not_linked');
      expect(await signedInAs(retry.browser)).toBeNull();
    });
  });

  describe('Settings › Account', () => {
    it("lists Microsoft, disconnects it, and never takes away the last way to sign in", async () => {
      const email = unique('alex', 'outlook.example');
      const { browser } = await signInWithMicrosoft({ tid: MICROSOFT_CONSUMER_TENANT, email, claims: { verified_primary_email: email } });
      const accounts = (await browser.get('/api/auth/list-accounts').expect(200)).body as Json[];
      expect(accounts.map((a) => a.providerId)).toEqual(['microsoft']);
      // Microsoft is this account's only way in.
      const refused = await browser.post('/api/auth/unlink-account').send({ accountId: accounts[0]!.id }).expect(400);
      expect(refused.body.code).toBe('FAILED_TO_UNLINK_LAST_ACCOUNT');

      const sam = await verifiedPerson('Sam Taylor');
      const linked = await connectMicrosoft(sam.agent, { tid: ACME_TENANT, email: sam.email, claims: { xms_edov: true } });
      expect(linked.location).toBe(`${WEB_ORIGIN}/settings/account`);
      const samAccounts = (await sam.agent.get('/api/auth/list-accounts').expect(200)).body as Json[];
      const microsoft = samAccounts.find((a) => a.providerId === 'microsoft')!;
      await sam.agent.post('/api/auth/unlink-account').send({ accountId: microsoft.id }).expect(200);
      expect(await microsoftAccounts(sam.userId)).toEqual([]);
    });
  });
});
