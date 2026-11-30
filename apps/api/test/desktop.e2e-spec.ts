// Desktop sign-in (contracts/desktop.md, "Signing in"): the browser's grant, the app's token
// exchange with PKCE, the new session as a bearer token, and the agent and device labels on its
// storage tokens, down to the versions and change events they make.
import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

const DEVICE = "Alex's Mac";
const APP_UA = 'Otterflo/0.4.0 (macOS)';

const newVerifier = () => randomBytes(48).toString('base64url');
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const claimsOf = (jwt: string): Json => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

let addresses = 0;
/** A client address of its own, so the per-address limits never mix tests up (TRUST_PROXY is loopback). */
const newAddress = () => {
  addresses += 1;
  return `10.77.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

describe('Desktop sign-in (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  /** The browser says yes: POST /v1/desktop/grants. */
  const grant = (browser: ReturnType<TestApp['browser']>, body: Json, address = newAddress()) =>
    browser.post('/v1/desktop/grants').set('X-Forwarded-For', address).send(body);

  /** The app trades the code: POST /v1/desktop/token, with no session. */
  const exchange = (body: Json, address = newAddress()) =>
    request(t.url).post('/v1/desktop/token').set('User-Agent', APP_UA).set('X-Forwarded-For', address).send(body);

  /** A person signed in in a browser, and the app signed in as them on DEVICE. */
  async function signedInApp(name = 'Alex Morgan') {
    const person = await t.signUp(name);
    const verifier = newVerifier();
    const granted = await grant(person.agent, { challenge: challengeOf(verifier), device: DEVICE }).expect(201);
    const token = await exchange({ code: granted.body.code, verifier }).expect(200);
    return { ...person, token: token.body.token as string };
  }
  const bearer = (token: string) => `Bearer ${token}`;

  it('trades a grant and its verifier for a session of its own on the device, once', async () => {
    const { agent: browser, userId, email } = await t.signUp('Alex Morgan');
    const verifier = newVerifier();
    const challenge = challengeOf(verifier);

    const granted = await grant(browser, { challenge, device: `  ${DEVICE}  ` }).expect(201);
    expect(granted.body).toEqual({ code: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expiresAt: expect.any(String) });
    const lifetime = new Date(granted.body.expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(100_000);
    expect(lifetime).toBeLessThanOrEqual(121_000);
    // Only the code's hash is kept, with the challenge and the trimmed device name.
    const { rows } = await t.db.query(`SELECT * FROM desktop_grants WHERE user_id = $1`, [userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code_hash: sha256(granted.body.code), challenge, device: DEVICE, used_at: null });
    expect(JSON.stringify(rows)).not.toContain(granted.body.code);

    const before = Number((await t.db.query(`SELECT count(*) AS n FROM sessions WHERE user_id = $1`, [userId])).rows[0].n);
    const answer = await exchange({ code: granted.body.code, verifier }).expect(200);
    expect(answer.body).toEqual({
      token: expect.stringMatching(/^ofd_[A-Za-z0-9]+\.[A-Za-z0-9_-]+$/),
      expiresAt: expect.any(String),
      user: { id: userId, name: 'Alex Morgan', email },
    });
    expect(new Date(answer.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600_000);
    // A new Better Auth session, for this device, with the app's user agent.
    const sessions = await t.db.query(`SELECT * FROM sessions WHERE user_id = $1 ORDER BY created_at`, [userId]);
    expect(sessions.rows).toHaveLength(before + 1);
    expect(sessions.rows.at(-1)).toMatchObject({ desktop_device: DEVICE, user_agent: `Otterflo/0.4.0 (macOS; ${DEVICE})` });
    expect(sessions.rows.slice(0, -1).every((row) => row.desktop_device === null)).toBe(true);
    expect((await t.db.query(`SELECT used_at FROM desktop_grants WHERE user_id = $1`, [userId])).rows[0].used_at).not.toBeNull();

    // The code works once.
    const again = await exchange({ code: granted.body.code, verifier }).expect(400);
    expect(again.body.error.code).toBe('invalid_grant');
    // And the link works once: the same challenge can't be granted again.
    const twice = await grant(browser, { challenge, device: DEVICE }).expect(409);
    expect(twice.body.error.code).toBe('conflict');
  });

  it('answers invalid_grant for a wrong verifier (which spends the code), an expired code and a made-up one', async () => {
    const { agent: browser, userId } = await t.signUp('Jamie Shaw');

    // A wrong verifier: refused, and the code is spent, so the right one is refused after it.
    const verifier = newVerifier();
    const wrongOne = await grant(browser, { challenge: challengeOf(verifier), device: DEVICE }).expect(201);
    for (const wrong of [newVerifier(), verifier.slice(0, 42), `${verifier}!`, challengeOf(verifier)]) {
      const refused = await exchange({ code: wrongOne.body.code, verifier: wrong }).expect(400);
      expect(refused.body.error.code).toBe('invalid_grant');
    }
    expect((await exchange({ code: wrongOne.body.code, verifier }).expect(400)).body.error.code).toBe('invalid_grant');

    // An expired code.
    const late = newVerifier();
    const expiring = await grant(browser, { challenge: challengeOf(late), device: DEVICE }).expect(201);
    await t.db.query(`UPDATE desktop_grants SET expires_at = now() - interval '1 second' WHERE code_hash = $1`, [sha256(expiring.body.code)]);
    expect((await exchange({ code: expiring.body.code, verifier: late }).expect(400)).body.error.code).toBe('invalid_grant');

    // Codes nobody made, and malformed ones.
    for (const code of [randomBytes(32).toString('base64url'), 'short', `${'a'.repeat(43)}'; --`]) {
      expect((await exchange({ code, verifier }).expect(400)).body.error.code).toBe('invalid_grant');
    }
    // A body that isn't one.
    expect((await exchange({ code: expiring.body.code }).expect(400)).body.error.code).toBe('invalid');
    expect((await exchange({ code: 1, verifier }).expect(400)).body.error.code).toBe('invalid');

    // None of it made a session.
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND desktop_device IS NOT NULL`, [userId]);
    expect(rows[0].n).toBe(0);
  });

  it('grants only to a person in a browser, for a link that fits', async () => {
    const { agent: browser, token } = await signedInApp('Sam Taylor');
    const challenge = challengeOf(newVerifier());
    const address = newAddress();

    // Signed out.
    await request(t.url).post('/v1/desktop/grants').set('X-Forwarded-For', address).send({ challenge, device: DEVICE }).expect(401);
    // The app's own session can't grant itself more sessions.
    const fromApp = await request(t.url)
      .post('/v1/desktop/grants')
      .set('Authorization', bearer(token))
      .set('X-Forwarded-For', newAddress())
      .send({ challenge, device: DEVICE })
      .expect(403);
    expect(fromApp.body.error.code).toBe('forbidden');
    // Nor can an API key.
    const ws = await t.createWorkspace(browser, 'Acme');
    const key = await browser.post(`/v1/workspaces/${ws.id}/api-keys`).send({ name: 'Scripts' }).expect(201);
    await request(t.url)
      .post('/v1/desktop/grants')
      .set('Authorization', bearer(key.body.key))
      .set('X-Forwarded-For', newAddress())
      .send({ challenge, device: DEVICE })
      .expect(403);
    // From another site, the browser's cookie doesn't count (CSRF).
    const crossSite = await browser
      .post('/v1/desktop/grants')
      .set('Origin', 'https://acme.example')
      .set('X-Forwarded-For', newAddress())
      .send({ challenge, device: DEVICE })
      .expect(403);
    expect(crossSite.body.error.code).toBe('forbidden');

    // Links that don't fit.
    for (const body of [
      { challenge: 'not-a-challenge', device: DEVICE },
      { challenge: `${challenge.slice(0, 42)}=`, device: DEVICE },
      { challenge, device: '' },
      { challenge, device: '   ' },
      { challenge, device: 'M'.repeat(65) },
      { challenge, device: 'Alex\nMac' },
      { challenge, device: `Alex${String.fromCodePoint(0x202e)}caM` },
      { challenge, device: 42 },
      { challenge },
      { challenge, device: DEVICE, redirect: 'https://acme.example' },
    ]) {
      const refused = await grant(browser, body).expect(400);
      expect(refused.body.error.code).toBe('invalid');
    }
    // 64 characters is fine, counted as characters, not bytes.
    await grant(browser, { challenge, device: 'é'.repeat(64) }).expect(201);
  });

  it("uses the app's session as a bearer token, and only that session", async () => {
    const { agent: browser, userId, token } = await signedInApp('Alex Morgan');

    // The product API.
    const me = await request(t.url).get('/v1/me').set('Authorization', bearer(token)).expect(200);
    expect(me.body.user.id).toBe(userId);
    // Better Auth's own routes.
    const session = await request(t.url).get('/api/auth/get-session').set('Authorization', bearer(token)).expect(200);
    expect(session.body.user.id).toBe(userId);
    expect(session.body.session.desktopDevice).toBe(DEVICE);
    // Settings › Account › Devices names it after the device, from either side.
    const fromApp = await request(t.url).get('/v1/me/devices').set('Authorization', bearer(token)).expect(200);
    expect(fromApp.body.devices[0]).toMatchObject({ name: `the Otterflo app on ${DEVICE}`, current: true });
    const fromBrowser = await browser.get('/v1/me/devices').expect(200);
    expect(fromBrowser.body.devices.map((device: Json) => [device.name, device.current])).toContainEqual([`the Otterflo app on ${DEVICE}`, false]);
    expect(JSON.stringify(fromBrowser.body)).not.toContain(token.slice(4, 20));

    // A token with a changed MAC, or a browser session's own token, never works as a bearer token.
    const [body, mac] = token.slice(4).split('.') as [string, string];
    const flipped = `ofd_${body}.${mac[0] === 'A' ? 'B' : 'A'}${mac.slice(1)}`;
    await request(t.url).get('/v1/me').set('Authorization', bearer(flipped)).expect(401);
    const { rows } = await t.db.query(`SELECT token FROM sessions WHERE user_id = $1 AND desktop_device IS NULL LIMIT 1`, [userId]);
    const browserToken = rows[0].token as string;
    for (const stolen of [browserToken, `ofd_${browserToken}.${mac}`]) {
      await request(t.url).get('/v1/me').set('Authorization', bearer(stolen)).expect(401);
      await request(t.url).get('/api/auth/get-session').set('Authorization', bearer(stolen)).expect((res) => expect(res.body?.user).toBeFalsy());
    }
    // A bad desktop token never falls back to the browser's cookie.
    await browser.get('/v1/me').set('Authorization', bearer(flipped)).expect(401);
    await browser.get('/v1/me').expect(200);
    // And the bearer token wins over a cookie.
    const both = await t.signUp('Jamie Shaw');
    expect((await both.agent.get('/v1/me').set('Authorization', bearer(token)).expect(200)).body.user.id).toBe(userId);

    // Signing in never hands the session token to the page.
    const signIn = await t.browser().post('/api/auth/sign-in/email').send({ email: both.email, password: 'correct-horse-battery-staple' }).expect(200);
    expect(signIn.headers['set-auth-token']).toBeUndefined();

    // Signing out is Better Auth's sign-out with the token: the app's session ends, the browser's stays.
    await request(t.url).post('/api/auth/sign-out').set('Authorization', bearer(token)).send({}).expect(200);
    await request(t.url).get('/v1/me').set('Authorization', bearer(token)).expect(401);
    await browser.get('/v1/me').expect(200);
    const left = await t.db.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND desktop_device IS NOT NULL`, [userId]);
    expect(left.rows[0].n).toBe(0);
  });

  it('labels storage tokens with the agent and device for desktop sessions only', async () => {
    const { agent: browser, token } = await signedInApp('Alex Morgan');
    const ws = await t.createWorkspace(browser, 'Acme');
    const mint = (auth: { bearer?: string; browser?: boolean }, body?: Json) => {
      const req = auth.browser ? browser.post(`/v1/workspaces/${ws.id}/storage-token`) : request(t.url).post(`/v1/workspaces/${ws.id}/storage-token`);
      if (auth.bearer) req.set('Authorization', bearer(auth.bearer));
      return body === undefined ? req : req.send(body);
    };

    // The app, labeled: Claude Code on the device.
    const labeled = await mint({ bearer: token }, { agent: 'claude-code', device: DEVICE }).expect(200);
    expect(claimsOf(labeled.body.token)).toMatchObject({ act: { type: 'agent', id: 'claude-code', name: 'Claude Code' }, dev: DEVICE, roots: { '*': ['list', 'read', 'write'] } });
    // A Codex run's edits on this Mac (2026-11-28): Codex on the device.
    const codex = await mint({ bearer: token }, { agent: 'codex', device: DEVICE }).expect(200);
    expect(claimsOf(codex.body.token)).toMatchObject({ act: { type: 'agent', id: 'codex', name: 'Codex' }, dev: DEVICE });
    // An Antigravity chat run's edits on this Mac (2026-11-28, stream AG): Antigravity on the device.
    const antigravity = await mint({ bearer: token }, { agent: 'antigravity', device: DEVICE }).expect(200);
    expect(claimsOf(antigravity.body.token)).toMatchObject({ act: { type: 'agent', id: 'antigravity', name: 'Antigravity' }, dev: DEVICE });
    // The device alone: the person on the device. No labels: as before.
    const deviceOnly = claimsOf((await mint({ bearer: token }, { device: DEVICE }).expect(200)).body.token);
    expect(deviceOnly.dev).toBe(DEVICE);
    expect(deviceOnly.act).toBeUndefined();
    for (const plain of [await mint({ bearer: token }, {}).expect(200), await mint({ bearer: token }).expect(200), await mint({ browser: true }).expect(200)]) {
      const claims = claimsOf(plain.body.token);
      expect([claims.act, claims.dev]).toEqual([undefined, undefined]);
    }

    // Ordinary sessions and API keys can't label: 400.
    const key = await browser.post(`/v1/workspaces/${ws.id}/api-keys`).send({ name: 'Scripts' }).expect(201);
    for (const body of [{ agent: 'claude-code' }, { device: DEVICE }, { agent: 'claude-code', device: DEVICE }]) {
      expect((await mint({ browser: true }, body).expect(400)).body.error.code).toBe('invalid');
      expect((await mint({ bearer: key.body.key }, body).expect(400)).body.error.code).toBe('invalid');
    }
    // Labels that don't fit, even from the app: only Claude Code, Codex and Antigravity, and a device name that fits.
    for (const body of [
      { agent: 'opencode' },
      { agent: 'Codex' },
      { agent: 'constructor' },
      { agent: 'api-key' },
      { agent: '' },
      { device: '' },
      { device: 'M'.repeat(65) },
      { device: 'Alex\u0000Mac' },
      { agent: 'claude-code', device: DEVICE, runId: '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b' },
    ]) {
      expect((await mint({ bearer: token }, body).expect(400)).body.error.code).toBe('invalid');
    }
    // A label grants nothing: someone else's workspace stays closed.
    const other = await t.signUp('Jamie Shaw');
    const theirs = await t.createWorkspace(other.agent, 'Larkspur');
    await request(t.url)
      .post(`/v1/workspaces/${theirs.id}/storage-token`)
      .set('Authorization', bearer(token))
      .send({ agent: 'claude-code', device: DEVICE })
      .expect((res) => expect([403, 404]).toContain(res.status));
  });

  it('records the device and the agent on the version and in the change feed', async () => {
    const { agent: browser, userId, token } = await signedInApp('Alex Morgan');
    const ws = await t.createWorkspace(browser, 'Acme');
    const teams = await browser.get(`/v1/workspaces/${ws.id}/teams`).expect(200);
    const general = (teams.body as Json[]).find((team) => team.name === 'General')!.rootId as string;

    const storageToken = async (body: Json) => {
      const minted = await request(t.url).post(`/v1/workspaces/${ws.id}/storage-token`).set('Authorization', bearer(token)).send(body).expect(200);
      return { token: minted.body.token as string, storageUrl: minted.body.storageUrl as string };
    };
    const claude = await storageToken({ agent: 'claude-code', device: DEVICE });
    const person = await storageToken({ device: DEVICE });
    const storage = request(claude.storageUrl);

    // Claude Code on the device makes a file and a second version; the person on the device a third.
    const made = await storage
      .post(`/v1/files?parentId=${general}&name=notes.md`)
      .set('Authorization', bearer(claude.token))
      .set('Content-Type', 'text/markdown')
      .send('# Notes')
      .expect(201);
    const nodeId = made.body.node.id as string;
    await storage
      .put(`/v1/nodes/${nodeId}/content?baseVersion=1`)
      .set('Authorization', bearer(claude.token))
      .set('Content-Type', 'text/markdown')
      .send('# Notes\n\nBy Claude Code.')
      .expect(200);
    await storage
      .put(`/v1/nodes/${nodeId}/content?baseVersion=2`)
      .set('Authorization', bearer(person.token))
      .set('Content-Type', 'text/markdown')
      .send('# Notes\n\nChecked.')
      .expect(200);

    const claudeOnMac = { userId, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: null, device: DEVICE };
    const alexOnMac = { userId, name: 'Alex Morgan', agent: null, runId: null, device: DEVICE };
    const versions = await storage.get(`/v1/nodes/${nodeId}/versions`).set('Authorization', bearer(claude.token)).expect(200);
    expect(versions.body.versions.map((version: Json) => [version.version, version.createdBy])).toEqual([
      [3, alexOnMac],
      [2, claudeOnMac],
      [1, claudeOnMac],
    ]);

    // The change feed (the Redis Stream the storage service writes) says the same. Other suites share
    // the stream, and the activity suite adds an entry that isn't JSON on purpose, so skip those.
    const entries = await t.redis.xrange('otterflo:changes', '-', '+');
    const events = entries
      .flatMap(([, fields]) => {
        try {
          return [JSON.parse(fields[fields.indexOf('event') + 1] ?? '') as Json];
        } catch {
          return [];
        }
      })
      .filter((event) => event?.nodeId === nodeId);
    expect(events.map((event) => [event.kind, event.version, event.by])).toEqual([
      ['create', 1, claudeOnMac],
      ['update', 2, claudeOnMac],
      ['update', 3, alexOnMac],
    ]);
  });

  it('limits each route to 3 requests every 10 seconds from one address', async () => {
    const address = newAddress();
    const verifier = newVerifier();
    for (let i = 0; i < 3; i += 1) await exchange({ code: randomBytes(32).toString('base64url'), verifier }, address).expect(400);
    const limited = await exchange({ code: randomBytes(32).toString('base64url'), verifier }, address).expect(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(limited.headers['retry-after'])).toBeLessThanOrEqual(10);
    // Another address is counted on its own.
    await exchange({ code: randomBytes(32).toString('base64url'), verifier }).expect(400);

    const { agent: browser } = await t.signUp('Sam Taylor');
    const grantsFrom = newAddress();
    for (let i = 0; i < 3; i += 1) await grant(browser, { challenge: challengeOf(newVerifier()), device: DEVICE }, grantsFrom).expect(201);
    const tooMany = await grant(browser, { challenge: challengeOf(newVerifier()), device: DEVICE }, grantsFrom).expect(429);
    expect(tooMany.body.error.code).toBe('rate_limited');
    expect(tooMany.headers['retry-after']).toBeDefined();
  });
});
