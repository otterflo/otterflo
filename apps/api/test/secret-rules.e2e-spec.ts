// Which runs get a workspace's secrets (contracts/secrets.md): an API key replaces a value, gives a
// secret to fewer runs or takes it away, and never lets a secret reach a run it didn't reach before
// (contracts/product-api.md, "What an API key can't do"). When a secret is saved twice at the same
// moment, a save changes what it was asked to change and nothing else.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe("which runs get a workspace's secrets (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  let mountId: string;
  let nightly: string;
  let weekly: string;
  const keys = new Map<Person, string>();
  /** The secrets each test starts with, by what they are called here. */
  const ids: Record<string, string> = {};

  const path = () => `/v1/workspaces/${ws}/secrets`;
  const patch = (secret: string, body: Json, person = alex) => person.agent.patch(`${path()}/${ids[secret]}`).send(body);
  /** The same calls with an API key: the browser's cookie beside it changes nothing. */
  const bearer = (person = alex) => `Bearer ${keys.get(person)}`;
  const patchWithKey = (secret: string, body: Json, person = alex) => patch(secret, body, person).set('authorization', bearer(person));
  const deleteWithKey = (secret: string, person = alex) => person.agent.delete(`${path()}/${ids[secret]}`).set('authorization', bearer(person));
  /** What is stored, without what every save may change: the dates, and who saved. */
  const stored = async (): Promise<Json[]> =>
    ((await alex.agent.get(path()).expect(200)).body as Json[]).map(({ id, name, scope, uses, routines }) => ({
      secret: Object.keys(ids).find((key) => ids[key] === id),
      name,
      where: scope.path ?? scope.kind,
      uses,
      routines: routines && routines.map((routine: Json) => routine.id),
    }));
  const one = async (secret: string) => (await stored()).find((row) => row.secret === secret);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    dana = await t.signUp('Dana Brooks');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, dana.userId]);
    for (const person of [alex, dana]) keys.set(person, (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key);
    const team = async (name: string) => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color: 'indigo' }).expect(201)).body.id as string;
    const development = await team('Development');
    await team('Marketing');
    mountId = randomUUID();
    await t.db.query(
      `INSERT INTO repo_mounts (id, workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id)
       VALUES ($1, $2, $3, 'web', 'acme/web', '1001', 'main', '42')`,
      [mountId, ws, development],
    );
    const routine = async (name: string) =>
      (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name, folder: { teamId: development }, instruction: 'Import the orders.', triggers: [{ kind: 'schedule', cron: '0 3 * * 1', timeZone: 'UTC' }] })
          .expect(201)
      ).body.id as string;
    nightly = await routine('Nightly import');
    weekly = await routine('Weekly import');
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await t.db.query('DELETE FROM secrets WHERE workspace_id = $1', [ws]);
    const add = async (secret: string, body: Json) => {
      ids[secret] = (await alex.agent.post(path()).send({ value: `value-of-${secret}`, ...body }).expect(201)).body.id;
    };
    // The live key everywhere, and a test key for the web repo in its place.
    await add('live', { name: 'STRIPE_SECRET_KEY', scope: { kind: 'workspace' }, uses: ['tasks_that_change_it'] });
    await add('test', { name: 'STRIPE_SECRET_KEY', scope: { kind: 'repo', mountId }, uses: ['tasks_that_change_it', 'fixing_failed_checks'] });
    await add('orders', { name: 'ORDERS_DB_URL', scope: { kind: 'folder', path: '/Development' }, uses: ['routines'], routineIds: [nightly] });
  });

  describe('with an API key', () => {
    it.each<[string, string, () => Json]>([
      ['in the whole workspace', 'orders', () => ({ scope: { kind: 'workspace' } })],
      ['in another folder', 'orders', () => ({ scope: { kind: 'folder', path: '/Marketing' } })],
      ['in another kind of run', 'orders', () => ({ uses: ['routines', 'chats'] })],
      ['in every routine', 'orders', () => ({ routineIds: null })],
      ['in one more routine', 'orders', () => ({ routineIds: [nightly, weekly] })],
      ['in another routine', 'orders', () => ({ routineIds: [weekly] })],
      ['in every routine, by naming the runs again', 'orders', () => ({ uses: ['routines'], routineIds: null })],
      ['deeper, in more kinds of runs', 'orders', () => ({ scope: { kind: 'folder', path: '/Development/web' }, uses: ['routines', 'tasks_that_change_it'] })],
      ['in another folder beside a new name and value', 'orders', () => ({ name: 'IMPORT_DB_URL', value: 'another-value', scope: { kind: 'folder', path: '/Marketing' } })],
      ['where one with the same name took its place, by a new name', 'live', () => ({ name: 'STRIPE_LIVE_KEY' })],
      ['where another took its place, by renaming that one', 'test', () => ({ name: 'STRIPE_TEST_KEY' })],
      ['where another took its place, by giving that one to fewer runs', 'test', () => ({ uses: ['fixing_failed_checks'] })],
      ['where another took its place, by moving that one deeper', 'test', () => ({ scope: { kind: 'folder', path: '/Development/web/server' } })],
    ])('refuses to give agents a secret %s, and saves nothing', async (_, secret, body) => {
      const start = await stored();
      for (const person of [alex, dana]) {
        const refused = await patchWithKey(secret, body(), person);
        expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      }
      expect(await stored()).toEqual(start);
      // Signed in, the same change goes through.
      await patch(secret, body()).expect(200);
    });

    it("counts the agents a chat's agent starts, and a failed check fixed from a chat", async () => {
      // Alex's chats are offered it wherever in Development it is set. An agent one of them starts works
      // in its task's folder, and gets it in `web` only.
      await patch('orders', { scope: { kind: 'folder', path: '/Development/web' }, uses: ['chats'] }).expect(200);
      // A chat of someone who opens both teams that fixes a check gets the first of these two.
      await patch('test', { uses: ['fixing_failed_checks'] }).expect(200);
      await patch('live', { scope: { kind: 'folder', path: '/Marketing/site' }, uses: ['fixing_failed_checks'] }).expect(200);
      const start = await stored();
      for (const refused of [await patchWithKey('orders', { scope: { kind: 'folder', path: '/Development' } }), await deleteWithKey('test')]) {
        expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      }
      expect(await stored()).toEqual(start);
    });

    it('adds none', async () => {
      const start = await stored();
      for (const person of [alex, dana]) {
        const refused = await person.agent.post(path()).set('authorization', bearer(person)).send({ name: 'SENDGRID_API_KEY', value: 'another-value', scope: { kind: 'folder', path: '/Marketing' }, uses: ['chats'] });
        expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      }
      expect(await stored()).toEqual(start);
    });

    it('deletes one, unless another with its name would take its place', async () => {
      const start = await stored();
      const refused = await deleteWithKey('test');
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual(start);
      await deleteWithKey('orders', dana).expect(204);
      await deleteWithKey('live').expect(204);
      // Nothing is left to take its place.
      await deleteWithKey('test').expect(204);
      expect(await stored()).toEqual([]);
    });

    it('replaces a value, renames one, gives it to fewer runs, and saves what is there', async () => {
      const start = await stored();
      const sealed = async (secret: string) => (await t.db.query('SELECT value_sealed, updated_by FROM secrets WHERE id = $1', [ids[secret]])).rows[0];
      const before = await sealed('test');
      await patchWithKey('test', { value: 'a-new-value' }, dana).expect(200);
      expect(await sealed('test')).toEqual({ value_sealed: expect.not.stringContaining(before.value_sealed), updated_by: dana.userId });
      await patchWithKey('test', { name: 'STRIPE_SECRET_KEY', scope: { kind: 'repo', mountId }, uses: ['fixing_failed_checks', 'tasks_that_change_it'] }).expect(200);
      await patchWithKey('orders', { uses: ['routines'], routineIds: [nightly] }).expect(200);
      await patchWithKey('orders', {}).expect(200);
      expect(await stored()).toEqual(start);

      await patchWithKey('orders', { name: 'IMPORT_DB_URL', scope: { kind: 'folder', path: '/Development/imports' } }).expect(200);
      expect(await one('orders')).toEqual({ secret: 'orders', name: 'IMPORT_DB_URL', where: '/Development/imports', uses: ['routines'], routines: [nightly] });
      await patch('orders', { uses: ['routines', 'chats', 'tasks_that_change_it'], routineIds: [nightly, weekly] }).expect(200);
      await patchWithKey('orders', { uses: ['chats', 'routines'], routineIds: [weekly] }).expect(200);
      expect(await one('orders')).toMatchObject({ uses: ['routines', 'chats'], routines: [weekly] });
      await patchWithKey('orders', { uses: ['chats'] }).expect(200);
      expect(await one('orders')).toMatchObject({ uses: ['chats'], routines: null });
    });
  });

  describe('with another save at the same time', () => {
    const meanwhile = <T>(secret: string, change: string, values: unknown[], send: () => PromiseLike<T>): Promise<T> =>
      savedMeanwhile(t, `SELECT 1 FROM secrets WHERE id = '${ids[secret]}' FOR UPDATE`, (db) => db.query(`UPDATE secrets SET ${change} WHERE id = $1`, [ids[secret], ...values]), send);

    it('keeps the routines a secret was opened to while it is renamed', async () => {
      await patch('orders', { uses: ['chats'] }).expect(200);
      await meanwhile('orders', 'uses = $2, routine_ids = $3', [JSON.stringify(['routines', 'chats']), JSON.stringify([nightly])], () => patch('orders', { name: 'IMPORT_DB_URL' }).expect(200));
      expect(await one('orders')).toEqual({ secret: 'orders', name: 'IMPORT_DB_URL', where: '/Development', uses: ['routines', 'chats'], routines: [nightly] });
    });

    it('keeps the folder a secret was moved to while its value is replaced', async () => {
      const { rows } = await t.db.query('SELECT team_id FROM secrets WHERE id = $1', [ids.orders]);
      await meanwhile('orders', 'subpath = $2, scope_key = $3', ['imports', `folder:${rows[0].team_id}:imports`], () => patch('orders', { value: 'a-new-value' }).expect(200));
      expect(await one('orders')).toMatchObject({ where: '/Development/imports' });
      // One of its name fits where it was, and none where it is.
      const again = (folder: string) => alex.agent.post(path()).send({ name: 'ORDERS_DB_URL', value: 'another-value', scope: { kind: 'folder', path: folder }, uses: ['chats'] });
      expect((await again('/Development/imports')).status).toBe(409);
      expect((await again('/Development')).status).toBe(201);
    });

    it("doesn't let a key give back runs that were taken away", async () => {
      await patch('orders', { uses: ['routines', 'chats'] }).expect(200);
      const refused = await meanwhile('orders', 'uses = $2', [JSON.stringify(['routines'])], () => patchWithKey('orders', { name: 'IMPORT_DB_URL', uses: ['routines', 'chats'] }));
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await one('orders')).toEqual({ secret: 'orders', name: 'ORDERS_DB_URL', where: '/Development', uses: ['routines'], routines: [nightly] });
    });
  });
});
