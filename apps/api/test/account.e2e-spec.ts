// Settings · Account: the person's devices (GET /v1/me/devices), "More detail" (`view`, PATCH
// /v1/me/settings), and the Better Auth routes the other rows use through the API (name, password,
// sign-in methods, signing out other devices).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const SAFARI_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';
const FIREFOX_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0';

describe('Settings · Account (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const fresh = (label: string) => `${label}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;
  /** A new browser signed in as `email` from a browser with this user agent. */
  const signIn = async (email: string, userAgent: string, password = PASSWORD) => {
    const agent = t.browser();
    await agent.post('/api/auth/sign-in/email').set('User-Agent', userAgent).send({ email, password }).expect(200);
    return agent;
  };
  const devices = async (agent: ReturnType<TestApp['browser']>) => (await agent.get('/v1/me/devices').expect(200)).body as { count: number; devices: Json[] };

  it("lists the person's devices: one per browser, this one first, nobody else's, no tokens", async () => {
    const email = fresh('alex');
    const laptop = t.browser();
    const signedUp = await laptop.post('/api/auth/sign-up/email').set('User-Agent', CHROME_MAC).send({ name: 'Alex Morgan', email, password: PASSWORD }).expect(200);
    const userId = signedUp.body.user.id as string;
    // A second session in the same browser (another tab that signed in again), and a phone.
    const laptopAgain = await signIn(email, CHROME_MAC);
    const phone = await signIn(email, SAFARI_IPHONE);
    // Someone else's sessions never show.
    const jamie = t.browser();
    await jamie.post('/api/auth/sign-up/email').set('User-Agent', FIREFOX_WINDOWS).send({ name: 'Jamie Shaw', email: fresh('jamie'), password: PASSWORD }).expect(200);

    const fromLaptop = await devices(laptop);
    expect(fromLaptop).toEqual({
      count: 2,
      devices: [
        { name: 'Chrome on macOS', lastActiveAt: expect.any(String), current: true },
        { name: 'Safari on iPhone', lastActiveAt: expect.any(String), current: false },
      ],
    });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [userId])).rows[0].n).toBe(3);
    expect((await devices(laptopAgain)).devices.map((device) => [device.name, device.current])).toEqual([
      ['Chrome on macOS', true],
      ['Safari on iPhone', false],
    ]);
    expect((await devices(phone)).devices.map((device) => [device.name, device.current])).toEqual([
      ['Safari on iPhone', true],
      ['Chrome on macOS', false],
    ]);
    expect((await devices(jamie)).devices).toEqual([{ name: 'Firefox on Windows', lastActiveAt: expect.any(String), current: true }]);
    // No tokens, session ids or addresses.
    const { rows } = await t.db.query(`SELECT id, token, ip_address FROM sessions WHERE user_id = $1`, [userId]);
    const text = JSON.stringify(fromLaptop);
    for (const row of rows) for (const secret of [row.id, row.token, row.ip_address].filter(Boolean)) expect(text).not.toContain(secret);

    // A session that expired isn't a device any more.
    await t.db.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1 AND user_agent = $2`, [userId, SAFARI_IPHONE]);
    expect((await devices(laptop)).count).toBe(1);
  });

  it("needs no fresh sign-in; Better Auth's list-sessions is closed; signing out other devices stays on Better Auth", async () => {
    const email = fresh('sam');
    const laptop = t.browser();
    const signedUp = await laptop.post('/api/auth/sign-up/email').set('User-Agent', CHROME_MAC).send({ name: 'Sam Taylor', email, password: PASSWORD }).expect(200);
    const userId = signedUp.body.user.id as string;
    await signIn(email, SAFARI_IPHONE);
    await signIn(email, FIREFOX_WINDOWS);
    // Signed in two days ago: no fresh session needed.
    await t.db.query(`UPDATE sessions SET created_at = now() - interval '2 days' WHERE user_id = $1`, [userId]);
    expect((await devices(laptop)).count).toBe(3);
    // Better Auth's list-sessions would hand every session's token to the page: closed to browsers.
    const closed = await laptop.get('/api/auth/list-sessions').expect(404);
    expect(closed.body.message).toBe('Your devices are listed by GET /v1/me/devices.');

    await laptop.post('/api/auth/revoke-other-sessions').send({}).expect(200);
    expect(await devices(laptop)).toEqual({ count: 1, devices: [{ name: 'Chrome on macOS', lastActiveAt: expect.any(String), current: true }] });
  });

  it('answers 401 signed out and 403 to an API key', async () => {
    await t.browser().get('/v1/me/devices').expect(401);
    const owner = await t.signUp('Drew Foster');
    const { id } = await t.createWorkspace(owner.agent, 'Devices');
    const key = (await owner.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const refused = await t.browser().get('/v1/me/devices').set('authorization', `Bearer ${key}`).expect(403);
    expect(refused.body.error.code).toBe('forbidden');
  });

  it("serves the other Account rows through Better Auth's routes: name, password, sign-in methods", async () => {
    const email = fresh('dana');
    const dana = t.browser();
    await dana.post('/api/auth/sign-up/email').send({ name: 'Dana Brooks', email, password: PASSWORD }).expect(200);

    // Name.
    await dana.post('/api/auth/update-user').send({ name: 'Dana C. Brooks' }).expect(200);
    expect((await dana.get('/v1/me').expect(200)).body.user.name).toBe('Dana C. Brooks');

    // Sign-in methods: a password ("credential"), and whether the server offers Google.
    const accounts = (await dana.get('/api/auth/list-accounts').expect(200)).body as Json[];
    expect(accounts.map((account) => account.providerId)).toEqual(['credential']);
    expect((await t.browser().get('/v1/auth/providers').expect(200)).body).toEqual({ google: false, microsoft: false });

    // Password: the current one is needed; the new one signs in.
    await dana.post('/api/auth/change-password').send({ currentPassword: 'wrong-password-here', newPassword: 'a-brand-new-horse-staple' }).expect(400);
    await dana.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-horse-staple' }).expect(200);
    await signIn(email, CHROME_MAC, 'a-brand-new-horse-staple');
    await t.browser().post('/api/auth/sign-in/email').send({ email, password: PASSWORD }).expect(401);
  });

  describe('More detail', () => {
    type Person = Awaited<ReturnType<TestApp['signUp']>>;
    const view = async (person: Person) => (await person.agent.get('/v1/me').expect(200)).body.view as string;
    const settings = async (person: Person) => (await person.agent.get('/v1/me/settings').expect(200)).body as Json;
    const save = async (person: Person, change: Json) => (await person.agent.patch('/v1/me/settings').send(change).expect(200)).body as Json;
    const saved = async (person: Person) => (await t.db.query(`SELECT view FROM user_settings WHERE user_id = $1`, [person.userId])).rows;

    it('is off until a person turns it on, for themselves only', async () => {
      const alex = await t.signUp('Alex Morgan');
      const sam = await t.signUp('Sam Taylor');
      expect([await view(alex), await view(sam)]).toEqual(['simple', 'simple']);
      expect(await settings(alex)).toEqual({ suggestToColleagues: true, defaultEffort: null, view: 'simple' });

      expect(await save(alex, { view: 'detailed' })).toEqual({ suggestToColleagues: true, defaultEffort: null, view: 'detailed' });
      expect(await settings(alex)).toEqual({ suggestToColleagues: true, defaultEffort: null, view: 'detailed' });
      expect([await view(alex), await view(sam)]).toEqual(['detailed', 'simple']);
      expect(await save(alex, { view: 'simple' })).toMatchObject({ view: 'simple' });
      expect(await view(alex)).toBe('simple');
    });

    it('is saved alone, as the other settings are, and null goes back to never having chosen', async () => {
      const dana = await t.signUp('Dana Brooks');
      // Someone who saved another setting before there was this one: a row without it.
      await save(dana, { suggestToColleagues: false });
      expect(await saved(dana)).toEqual([{ view: null }]);
      expect(await view(dana)).toBe('simple');

      expect(await save(dana, { view: 'detailed' })).toEqual({ suggestToColleagues: false, defaultEffort: null, view: 'detailed' });
      expect(await save(dana, { defaultEffort: 'high' })).toEqual({ suggestToColleagues: false, defaultEffort: 'high', view: 'detailed' });
      expect(await save(dana, { suggestToColleagues: true })).toEqual({ suggestToColleagues: true, defaultEffort: 'high', view: 'detailed' });
      expect(await save(dana, { view: null })).toEqual({ suggestToColleagues: true, defaultEffort: 'high', view: 'simple' });
      expect(await saved(dana)).toEqual([{ view: null }]);
    });

    it('takes only the two views there are', async () => {
      const casey = await t.signUp('Casey Reed');
      for (const change of [{ view: 'wide' }, { view: 'DETAILED' }, { view: true }, { view: '' }, { view: ['simple'] }, { suggestToColleagues: false, view: 'wide' }]) {
        expect((await casey.agent.patch('/v1/me/settings').send(change).expect(400)).body.error.code).toBe('invalid');
      }
      expect(await saved(casey)).toEqual([]);
      // The database holds the same line.
      await save(casey, { view: 'detailed' });
      await expect(t.db.query(`UPDATE user_settings SET view = 'wide' WHERE user_id = $1`, [casey.userId])).rejects.toMatchObject({ code: '23514' });
    });

    it('is never on for an API key, whatever its person chose, and a key can neither read nor change it', async () => {
      const riley = await t.signUp('Riley Moore');
      const { id } = await t.createWorkspace(riley.agent, 'Acme');
      await save(riley, { view: 'detailed' });
      const { key } = (await riley.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Laptop' }).expect(201)).body as { key: string };
      const bearer = { authorization: `Bearer ${key}` };
      expect((await t.browser().get('/v1/me').set(bearer).expect(200)).body.view).toBe('simple');
      await t.browser().get('/v1/me/settings').set(bearer).expect(403);
      await t.browser().patch('/v1/me/settings').set(bearer).send({ view: 'simple' }).expect(403);
      expect(await view(riley)).toBe('detailed');
    });

    it('stays as chosen when a release from before it saves another setting', async () => {
      const blake = await t.signUp('Blake Parker');
      await save(blake, { view: 'detailed' });
      // What that release sends for `{ suggestToColleagues: false }`: it doesn't know the column.
      await t.db.query(
        `INSERT INTO "user_settings"("user_id", "suggest_to_colleagues", "default_effort", "updated_at") VALUES ($1, $2, DEFAULT, DEFAULT)
         ON CONFLICT ( "user_id" ) DO UPDATE SET "user_id" = EXCLUDED."user_id", "suggest_to_colleagues" = EXCLUDED."suggest_to_colleagues", "updated_at" = DEFAULT`,
        [blake.userId, false],
      );
      expect(await settings(blake)).toEqual({ suggestToColleagues: false, defaultEffort: null, view: 'detailed' });
    });
  });

  describe('fields people set themselves', () => {
    const userRow = async (email: string) => (await t.db.query(`SELECT name, image, email_verified FROM users WHERE email = $1`, [email])).rows[0];
    const refused = async (res: { body: Json }, message: RegExp) => {
      expect(res.body.code).toBe('INVALID_FIELD');
      expect(res.body.message).toMatch(message);
    };

    it('takes a trimmed name of 1 to 100 characters, and refuses anything else, on update-user', async () => {
      const email = fresh('drew');
      const drew = t.browser();
      await drew.post('/api/auth/sign-up/email').send({ name: 'Drew Foster', email, password: PASSWORD }).expect(200);
      const update = (body: Json) => drew.post('/api/auth/update-user').send(body);

      await update({ name: '  Drew M. Foster  ' }).expect(200);
      expect((await userRow(email)).name).toBe('Drew M. Foster');
      expect((await drew.get('/v1/me').expect(200)).body.user.name).toBe('Drew M. Foster');
      await update({ name: 'D'.repeat(100) }).expect(200);
      expect((await userRow(email)).name).toBe('D'.repeat(100));

      await refused(await update({ name: 'D'.repeat(101) }).expect(400), /at most 100 characters/);
      await refused(await update({ name: '   ' }).expect(400), /can't be empty/);
      await refused(await update({ name: '' }).expect(400), /can't be empty/);
      await refused(await update({ name: 42 }).expect(400), /must be text/);
      expect((await userRow(email)).name).toBe('D'.repeat(100));
    });

    it('takes a picture as an http(s) URL or null, and nothing it was not given, on update-user', async () => {
      const email = fresh('jesse');
      const jesse = t.browser();
      await jesse.post('/api/auth/sign-up/email').send({ name: 'Jesse Marsh', email, password: PASSWORD }).expect(200);
      const update = (body: Json) => jesse.post('/api/auth/update-user').send(body);

      await update({ image: 'https://example.com/jesse.png' }).expect(200);
      expect((await userRow(email)).image).toBe('https://example.com/jesse.png');
      for (const image of ['javascript:alert(1)', 'data:image/png;base64,AAAA', `https://example.com/${'a'.repeat(2048)}`, '']) {
        await refused(await update({ image }).expect(400), /image/);
      }
      expect((await userRow(email)).image).toBe('https://example.com/jesse.png');
      await update({ image: null }).expect(200);
      expect((await userRow(email)).image).toBeNull();

      // Fields Better Auth keeps for itself can't come in alongside.
      await refused(await update({ name: 'Jesse', emailVerified: true }).expect(400), /emailVerified can't be set here/);
      expect(await userRow(email)).toMatchObject({ name: 'Jesse Marsh', email_verified: false });
    });

    it('checks the same fields when someone signs up', async () => {
      const signUp = (body: Json) => t.browser().post('/api/auth/sign-up/email').send({ password: PASSWORD, ...body });
      await refused(await signUp({ name: 'J'.repeat(101), email: fresh('jamie') }).expect(400), /at most 100 characters/);
      await refused(await signUp({ name: '  ', email: fresh('jamie') }).expect(400), /can't be empty/);
      await refused(await signUp({ name: 'Jamie', email: fresh('jamie'), image: 'javascript:alert(1)' }).expect(400), /image/);
      await refused(await signUp({ name: 'Jamie', email: `${'j'.repeat(250)}@example.com` }).expect(400), /at most 254/);
      await refused(await signUp({ name: 'Jamie', email: fresh('jamie'), emailVerified: true }).expect(400), /emailVerified can't be set here/);

      const email = fresh('jamie');
      await signUp({ name: '  Jamie Shaw  ', email }).expect(200);
      expect(await userRow(email)).toMatchObject({ name: 'Jamie Shaw', image: null, email_verified: false });
    });
  });
});
