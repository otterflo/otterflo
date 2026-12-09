// Google sign-in's tokens at rest (contracts/product-api.md, "Auth"): the real Better Auth sign-in
// and callback routes, with the test playing Google's token endpoint (no network). New tokens are
// stored encrypted, the id token too; accounts holding plain tokens from before still sign in and
// link; and migration 1795413300300 clears those plain tokens.
import { symmetricDecrypt } from 'better-auth/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClearPlainGoogleTokens1795413300300 } from '../src/database/migrations/1795413300300-ClearPlainGoogleTokens.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;

const SECRET = 'e2e-secret-e2e-secret-e2e-secret-e2e-secret';
const GOOGLE = { GOOGLE_CLIENT_ID: 'acme-test.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'local-test-secret' };
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/** An id token as Google shapes one. Better Auth's code flow decodes it; it doesn't check its signature. */
function idToken(claims: Json): string {
  const part = (value: Json) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: 'RS256', typ: 'JWT', kid: 'test' })}.${part({ iss: 'https://accounts.google.com', aud: GOOGLE.GOOGLE_CLIENT_ID, iat: now, exp: now + 3600, ...claims })}.c2lnbmF0dXJl`;
}

describe('Google sign-in tokens at rest (e2e)', () => {
  let t: TestApp;
  const realFetch = globalThis.fetch;
  /** What Google's token endpoint answers next. */
  let answer: Json = {};

  /** Signs in with Google as `person` through the real routes; answers the browser and where the callback sent it. */
  async function signInWithGoogle(person: { sub: string; email: string; name: string }, tokens: { access: string; refresh: string }) {
    const browser = t.browser();
    const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'google', callbackURL: `${WEB_ORIGIN}/welcome` }).expect(200);
    const authorize = new URL(started.body.url as string);
    expect(authorize.origin).toBe('https://accounts.google.com');
    answer = {
      access_token: tokens.access,
      refresh_token: tokens.refresh,
      id_token: idToken({ sub: person.sub, email: person.email, email_verified: true, name: person.name }),
      expires_in: 3599,
      token_type: 'Bearer',
      scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
    };
    const back = await browser.get(`/api/auth/callback/google?code=test-code&state=${encodeURIComponent(authorize.searchParams.get('state')!)}`).expect(302);
    return { browser, location: back.headers.location as string, idToken: answer.id_token as string };
  }
  const googleAccount = async (sub: string) =>
    (await t.db.query(`SELECT user_id, access_token, refresh_token, id_token FROM accounts WHERE provider_id = 'google' AND account_id = $1`, [sub])).rows[0] as Json;
  const decrypt = (data: string) => symmetricDecrypt({ key: SECRET, data });
  /** A Google account row as one was stored before encryption: plain tokens. */
  const plainAccount = (userId: string, sub: string) =>
    t.db.query(
      `INSERT INTO accounts (account_id, provider_id, user_id, access_token, refresh_token, id_token, scope)
       VALUES ($1, 'google', $2, 'ya29.old-plain-access', '1//old-plain-refresh', $3, 'openid,email,profile')`,
      [sub, userId, idToken({ sub, email: 'old@acme.example' })],
    );

  beforeAll(async () => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(TOKEN_ENDPOINT)) return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
      return realFetch(input, init);
    }) as typeof fetch;
    t = await startTestApp({ env: GOOGLE });
  });
  afterAll(async () => {
    globalThis.fetch = realFetch;
    await t?.close();
  });

  it('stores a new Google sign-in\'s access, refresh and id tokens encrypted, and signs the person in', async () => {
    expect((await t.browser().get('/v1/auth/providers').expect(200)).body).toEqual({ google: true, microsoft: false });
    const { browser, location, idToken: given } = await signInWithGoogle({ sub: '1098765432101', email: 'alex@acme.example', name: 'Alex Morgan' }, { access: 'ya29.alex-access', refresh: '1//alex-refresh' });
    expect(location).toBe(`${WEB_ORIGIN}/welcome`);
    expect((await browser.get('/v1/me').expect(200)).body.user).toMatchObject({ email: 'alex@acme.example', name: 'Alex Morgan' });

    const stored = await googleAccount('1098765432101');
    for (const column of ['access_token', 'refresh_token', 'id_token']) expect(stored[column], column).toMatch(/^[0-9a-f]+$/);
    expect(await decrypt(stored.access_token)).toBe('ya29.alex-access');
    expect(await decrypt(stored.refresh_token)).toBe('1//alex-refresh');
    expect(await decrypt(stored.id_token)).toBe(given);

    // Signing in again stores the new tokens, encrypted too.
    await signInWithGoogle({ sub: '1098765432101', email: 'alex@acme.example', name: 'Alex Morgan' }, { access: 'ya29.alex-second', refresh: '1//alex-second' });
    expect(await decrypt((await googleAccount('1098765432101')).access_token)).toBe('ya29.alex-second');
    // Disconnecting works as before (Settings · Account lists and unlinks accounts).
    expect(((await browser.get('/api/auth/list-accounts').expect(200)).body as Json[]).map((account) => account.providerId)).toEqual(['google']);
  });

  it('signs in an account holding plain tokens from before, which then holds encrypted ones', async () => {
    const dana = await t.signUp('Dana Brooks');
    await plainAccount(dana.userId, '2098765432102');
    const { browser, location } = await signInWithGoogle({ sub: '2098765432102', email: dana.email, name: 'Dana Brooks' }, { access: 'ya29.dana-access', refresh: '1//dana-refresh' });
    expect(location).toBe(`${WEB_ORIGIN}/welcome`);
    expect((await browser.get('/v1/me').expect(200)).body.user.id).toBe(dana.userId);
    const stored = await googleAccount('2098765432102');
    expect(await decrypt(stored.access_token)).toBe('ya29.dana-access');
    expect(stored.id_token).toMatch(/^[0-9a-f]+$/);
  });

  it('links Google to an account made with a password, by its verified email', async () => {
    const sam = await t.signUp('Sam Taylor');
    // Production verifies a password account's address first; Better Auth links only to a verified one.
    await t.db.query(`UPDATE users SET email_verified = true WHERE id = $1`, [sam.userId]);
    const { browser, location } = await signInWithGoogle({ sub: '3098765432103', email: sam.email, name: 'Sam Taylor' }, { access: 'ya29.sam-access', refresh: '1//sam-refresh' });
    expect(location).toBe(`${WEB_ORIGIN}/welcome`);
    expect((await browser.get('/v1/me').expect(200)).body.user.id).toBe(sam.userId);
    const stored = await googleAccount('3098765432103');
    expect(stored.user_id).toBe(sam.userId);
    expect(await decrypt(stored.refresh_token)).toBe('1//sam-refresh');
  });

  it('clears plain tokens from before with migration 1795413300300, keeps encrypted ones, and sign-in still works', async () => {
    const reese = await t.signUp('Reese Lane');
    await plainAccount(reese.userId, '4098765432104');
    const encrypted = await googleAccount('1098765432101');
    await new ClearPlainGoogleTokens1795413300300().up({ query: (sql: string, params?: unknown[]) => t.db.query(sql, params) } as never);
    expect(await googleAccount('4098765432104')).toMatchObject({ access_token: null, refresh_token: null, id_token: null });
    expect(await googleAccount('1098765432101')).toEqual(encrypted);
    // Password accounts are untouched.
    expect((await t.db.query(`SELECT count(*)::int AS n FROM accounts WHERE provider_id = 'credential' AND user_id = $1 AND password IS NOT NULL`, [reese.userId])).rows[0].n).toBe(1);

    const { location } = await signInWithGoogle({ sub: '4098765432104', email: reese.email, name: 'Reese Lane' }, { access: 'ya29.reese-access', refresh: '1//reese-refresh' });
    expect(location).toBe(`${WEB_ORIGIN}/welcome`);
    expect(await decrypt((await googleAccount('4098765432104')).access_token)).toBe('ya29.reese-access');
  });
});
