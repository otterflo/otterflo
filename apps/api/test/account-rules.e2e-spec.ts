// What agents may do with a connected account, and who may use it (contracts/plugins.md, "Rules"
// and "Who can use it"): an API key makes both stricter, never looser ("With an API key"), and when
// two people change an account at the same moment, a save changes what it was asked to change and
// nothing else. On the fake Otterflo Cloud, with an app that has every kind of API: one that reads,
// one that only sometimes changes something, a post and a spend.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOUD_KEY, cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { answeredOrWaiting, savedMeanwhile } from './setup/two-saves.js';

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe("a connected account's rules and who may use it (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let general: Json;
  let sales: Json;
  let marketing: Json;
  let account: string;
  let key: string;

  const team = async (name: string): Promise<Json> => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color: 'orange' }).expect(201)).body;
  const patch = (person: Person, body: Json) => person.agent.patch(`/v1/plugins/accounts/${account}`).send(body);
  const keyOf = async (person: Person): Promise<string> => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key;
  /** The same change with Alex's API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json, withKey = key) => patch(alex, body).set('authorization', `Bearer ${withKey}`);
  /** Someone else in the workspace. */
  const join = async (name: string, role: string): Promise<Person> => {
    const person = await t.signUp(name);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  /** What is stored: its name, its rules and who may use it, as `Sales` or `Sales/Leads`. */
  const stored = async () => {
    const [row] = (await t.db.query(`SELECT "name", "rules", "api_rules" AS "apiRules" FROM plugin_accounts WHERE id = $1`, [account])).rows;
    const uses = await t.db.query(`SELECT concat_ws('/', t.name, x.subpath) AS "use" FROM plugin_account_access x JOIN teams t ON t.id = x.team_id WHERE x.account_id = $1 ORDER BY 1`, [account]);
    return { ...row, usedBy: uses.rows.map((entry: Json) => entry.use) } as { name: string; rules: Json; apiRules: Json; usedBy: string[] };
  };
  const save = (rules: Json, apiRules: Json) => t.db.query(`UPDATE plugin_accounts SET name = 'Acme app', rules = $2, api_rules = $3 WHERE id = $1`, [account, rules, apiRules]);

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    await resetCloud(t);
    const admin = await signUpWith(t, 'Jordan Hayes', ADMIN_EMAIL);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((one) => one.isGeneral)!;
    sales = await team('Sales');
    marketing = await team('Marketing');
    key = await keyOf(alex);
    await linkWithKey(admin, CLOUD_KEY, { models: false });
    account = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
        .send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: sales.id }], apiKey: 'sample-key-local-only-0001' })
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await save({ change: 'needs_approval' }, { 'sample-app.request': 'ask' });
    await patch(alex, { usedBy: [{ teamId: sales.id }] }).expect(200);
  });

  describe('with an API key', () => {
    /** Reading asks; changes run in Auto; posts ask; spend is off. The items are off, and any request asks. */
    const START = {
      name: 'Acme app',
      rules: { read: 'ask', change: 'needs_approval', post: 'ask', spend: 'off' },
      apiRules: { 'sample-app.items': 'off', 'sample-app.request': 'ask' },
      usedBy: ['Sales/Leads'],
    };
    beforeEach(async () => {
      await save(START.rules, START.apiRules);
      await patch(alex, { usedBy: [{ teamId: sales.id, folder: '/Sales/Leads' }] }).expect(200);
      expect(await stored()).toEqual(START);
    });

    it.each<[string, () => Json]>([
      ['one step more for an ability', () => ({ rules: { post: 'needs_approval' } })],
      ['an ability that runs', () => ({ rules: { change: 'allowed' } })],
      ['an ability that was off', () => ({ rules: { spend: 'ask' } })],
      ["an ability's rule taken away: reading runs", () => ({ rules: { read: null } })],
      ["an ability's Off taken away: it asks", () => ({ rules: { spend: null } })],
      ['a tool that was off', () => ({ apiRules: { 'sample-app.items': 'ask' } })],
      ["a tool's Off taken away: its ability asks", () => ({ apiRules: { 'sample-app.items': null } })],
      ["a tool's Ask taken away: its ability runs in Auto", () => ({ apiRules: { 'sample-app.request': null } })],
      ["a tool's Off taken away with its ability turned off: open that later, and it asks", () => ({ rules: { read: 'off' }, apiRules: { 'sample-app.items': null } })],
      ["a tool over its ability's Ask", () => ({ apiRules: { 'sample-app.create_post': 'needs_approval' } })],
      ['a stricter ability with its tool opened', () => ({ rules: { read: 'off' }, apiRules: { 'sample-app.items': 'ask' } })],
      ['a looser ability with its only tool kept', () => ({ rules: { post: 'allowed' }, apiRules: { 'sample-app.create_post': 'ask' } })],
      ['one ability stricter and one looser', () => ({ rules: { change: 'off', post: 'allowed' } })],
      ['a new name with a looser rule', () => ({ name: 'Acme posts', rules: { post: 'allowed' } })],
      ['its whole team', () => ({ usedBy: [{ teamId: sales.id }] })],
      ['another folder of its team', () => ({ usedBy: [{ teamId: sales.id, folder: '/Sales/Leads' }, { teamId: sales.id, folder: '/Sales/Contracts' }] })],
      ['another team', () => ({ usedBy: [{ teamId: sales.id, folder: '/Sales/Leads' }, { teamId: marketing.id }] })],
      ['everyone instead', () => ({ usedBy: [{ teamId: general.id }] })],
      ['a stricter rule with another team', () => ({ rules: { post: 'off' }, usedBy: [{ teamId: marketing.id }] })],
      ['its owner as it is, with another team', () => ({ owner: 'workspace', usedBy: [{ teamId: marketing.id }] })],
      ['its owner as it is and a smaller folder, with a looser rule', () => ({ owner: 'workspace', usedBy: [{ teamId: sales.id, folder: '/Sales/Leads/2026' }], rules: { post: 'allowed' } })],
    ])('refuses %s, and saves nothing', async (_, body) => {
      const refused = await patchWithKey(body());
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(alex, body()).expect(200);
    });

    it("refuses an admin's key, and someone's own key on their own account", async () => {
      const dana = await join('Dana Brooks', 'admin');
      const danasKey = await keyOf(dana);
      expect((await patchWithKey({ rules: { post: 'allowed' } }, danasKey).expect(403)).body).toEqual(REFUSED);
      const own = (await dana.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', apiKey: 'sample-key-local-only-0002' }).expect(201)).body;
      const change = (body: Json) => dana.agent.patch(`/v1/plugins/accounts/${own.id}`).set('authorization', `Bearer ${danasKey}`).send(body);
      expect((await change({ rules: { post: 'allowed' } }).expect(403)).body).toEqual(REFUSED);
      await change({ rules: { post: 'off' } }).expect(200);
    });

    it('renames it, and saves what it has', async () => {
      expect((await patchWithKey({ name: 'Acme posts' }).expect(200)).body).toMatchObject({ name: 'Acme posts' });
      await patchWithKey({ name: 'Acme app' }).expect(200);
      await patchWithKey({ rules: {}, apiRules: {} }).expect(200);
      await patchWithKey({ rules: START.rules, apiRules: START.apiRules, usedBy: [{ teamId: sales.id, folder: '/Sales/Leads' }] }).expect(200);
      expect(await stored()).toEqual(START);
    });

    it('makes it stricter', async () => {
      await patchWithKey({ rules: { read: 'off', change: 'ask' }, apiRules: { 'sample-app.create_post': 'off' }, usedBy: [{ teamId: sales.id, folder: '/Sales/Leads/2026' }] }).expect(200);
      expect(await stored()).toEqual({
        name: 'Acme app',
        rules: { read: 'off', change: 'ask', post: 'ask', spend: 'off' },
        apiRules: { 'sample-app.items': 'off', 'sample-app.request': 'ask', 'sample-app.create_post': 'off' },
        usedBy: ['Sales/Leads/2026'],
      });
    });

    it("leaves a tool's own rule when its ability gets the same one, and sets none that is its ability's anyway", async () => {
      await patchWithKey({ rules: { read: 'off' } }).expect(200);
      expect((await stored()).apiRules).toEqual(START.apiRules);
      await patchWithKey({ apiRules: { 'sample-app.create_post': 'ask' } }).expect(200);
      expect((await stored()).apiRules).toEqual(START.apiRules);
      // So reading opened again later doesn't open the items, which were off by themselves.
      await patch(alex, { rules: { read: 'ask' } }).expect(200);
      expect((await stored()).apiRules).toEqual(START.apiRules);
      // Nor a tool that asked by itself and that a key turned off, once changes are.
      await patchWithKey({ rules: { change: 'off' } }).expect(200);
      await patchWithKey({ apiRules: { 'sample-app.request': 'off' } }).expect(200);
      expect((await stored()).apiRules).toEqual({ 'sample-app.items': 'off', 'sample-app.request': 'off' });
    });

    it("refuses new rules while the app's tools can't be read, and still renames it", async () => {
      const { cloud } = await cloudOf(t);
      const link = async (status: string) => {
        await t.db.query(`UPDATE cloud_links SET status = $1`, [status]);
        cloud.invalidate();
      };
      await link('unreachable');
      try {
        expect((await patchWithKey({ rules: { change: 'off' } }).expect(403)).body).toEqual(REFUSED);
        await patchWithKey({ name: 'Acme posts', rules: { change: 'needs_approval' } }).expect(200);
        await patch(alex, { rules: { change: 'off' } }).expect(200);
        expect(await stored()).toMatchObject({ name: 'Acme posts', rules: { change: 'off' } });
      } finally {
        await link('linked');
      }
    });

    it('never brings back a team taken away at the same moment', async () => {
      const both = [{ teamId: sales.id, folder: '/Sales/Leads' }, { teamId: marketing.id }];
      await patch(alex, { usedBy: both }).expect(200);
      const db = await t.db.connect();
      try {
        // A save that wrote Sales again would wait here, with its teams taken away and not yet set.
        await db.query('BEGIN');
        await db.query('SELECT 1 FROM teams WHERE id = $1 FOR UPDATE', [sales.id]);
        const same = Promise.resolve(patchWithKey({ usedBy: both }));
        await answeredOrWaiting(t, same, 1);
        const removed = Promise.resolve(alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/plugins/sample-app`));
        await answeredOrWaiting(t, removed, 2);
        await db.query('COMMIT');
        expect([(await same).status, (await removed).status]).toEqual([200, 200]);
      } finally {
        await db.query('ROLLBACK').catch(() => undefined);
        db.release();
      }
      expect((await stored()).usedBy).toEqual(['Sales/Leads']);
      // Taken away before: with the key it isn't given again.
      expect((await patchWithKey({ usedBy: both }).expect(403)).body).toEqual(REFUSED);
    });
  });

  describe('with another save at the same time', () => {
    /** Alex's save, sent just before the row changes: it has read the account as it was. */
    const meanwhile = (body: Json, change: string) =>
      savedMeanwhile(t, `SELECT 1 FROM plugin_accounts WHERE id = '${account}' FOR UPDATE`, (db) => db.query(change), () => patch(alex, body));
    const set = (columns: string) => `UPDATE plugin_accounts SET ${columns} WHERE id = '${account}'`;

    it('keeps rules that were tightened while it is renamed', async () => {
      const answer = await meanwhile({ name: 'Acme campaigns' }, set(`rules = '{"change":"off"}', api_rules = '{"sample-app.items":"off"}'`));
      expect(answer.status).toBe(200);
      expect(await stored()).toMatchObject({ name: 'Acme campaigns', rules: { change: 'off' }, apiRules: { 'sample-app.items': 'off' } });
    });

    it("keeps an ability's and a tool's rule that were set while another one is", async () => {
      expect((await meanwhile({ rules: { post: 'off' } }, set(`rules = '{"change":"off"}', api_rules = '{"sample-app.items":"off"}'`))).status).toBe(200);
      expect(await stored()).toMatchObject({ rules: { change: 'off', post: 'off' }, apiRules: { 'sample-app.items': 'off' } });
      await save({}, {});
      expect((await meanwhile({ apiRules: { 'sample-app.create_post': 'off' } }, set(`rules = '{"spend":"off"}', api_rules = '{"sample-app.items":"ask"}'`))).status).toBe(200);
      expect(await stored()).toMatchObject({ rules: { spend: 'off' }, apiRules: { 'sample-app.items': 'ask', 'sample-app.create_post': 'off' } });
    });

    it('keeps the name and the rules it got while its teams are set', async () => {
      const answer = await meanwhile({ usedBy: [{ teamId: marketing.id }] }, set(`name = 'Acme posts', rules = '{"post":"off"}'`));
      expect(answer.status).toBe(200);
      expect(await stored()).toMatchObject({ name: 'Acme posts', rules: { post: 'off' }, usedBy: ['Marketing'] });
    });

    it("counts a key's rule from what it is then: Off set meanwhile is not opened", async () => {
      const answer = await savedMeanwhile(
        t,
        `SELECT 1 FROM plugin_accounts WHERE id = '${account}' FOR UPDATE`,
        (db) => db.query(set(`rules = '{"change":"off"}'`)),
        // Stricter than the Needs approval it read, looser than the Off it finds.
        () => patchWithKey({ rules: { change: 'ask' } }),
      );
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect((await stored()).rules).toEqual({ change: 'off' });
    });

    it('changes nothing of an account that became someone else’s own meanwhile', async () => {
      const riley = await join('Riley Moore', 'admin');
      const answer = await meanwhile({ rules: { post: 'allowed' }, usedBy: [{ teamId: marketing.id }] }, set(`owner_kind = 'person', owner_user_id = '${riley.userId}'`));
      try {
        expect(answer.status).toBe(404);
        expect(await stored()).toMatchObject({ rules: { change: 'needs_approval' }, usedBy: ['Sales'] });
      } finally {
        await t.db.query(`UPDATE plugin_accounts SET owner_kind = 'workspace', owner_user_id = NULL WHERE id = $1`, [account]);
      }
    });
  });
});
