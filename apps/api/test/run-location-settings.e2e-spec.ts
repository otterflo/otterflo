// Where people's agents may run (contracts/run-locations.md, "What an admin can restrict"): an API
// key closes a kind of place, never opens one (contracts/product-api.md, "What an API key can't
// do"), and when two people change the settings at the same moment, a save changes what it was asked
// to change and nothing else.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe("a workspace's run location settings (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  const keys = new Map<Person, string>();

  const patch = (person: Person, body: Json) => person.agent.patch(`/v1/workspaces/${ws}/run-locations`).send(body);
  /** The same change with an API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json, person = alex) => patch(person, body).set('authorization', `Bearer ${keys.get(person)}`);
  const stored = async (): Promise<Json> => (await alex.agent.get(`/v1/workspaces/${ws}/run-locations`).expect(200)).body;
  const save = (allow: Json) => t.db.query(`INSERT INTO workspace_run_locations (workspace_id, allow) VALUES ($1, $2) ON CONFLICT (workspace_id) DO UPDATE SET allow = $2, keys_fallback = 'within_budget', otterflo_starts = '{}'`, [ws, allow]);

  /** Runs go to people's Macs, not to their servers or cloud machines. */
  const START = { allow: { mac: true, server: false, machine: false }, keysFallback: 'within_budget', otterfloStarts: { where: 'cloud', then: null }, defaultOrder: [{ where: 'cloud' }] };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, dana.userId]);
    for (const person of [alex, dana]) keys.set(person, (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await save(START.allow);
    expect(await stored()).toEqual(START);
  });

  describe('with an API key', () => {
    it.each<[string, Json]>([
      ["people's servers", { allow: { server: true } }],
      ['cloud machines', { allow: { machine: true } }],
      ['one kind of place with another closed', { allow: { mac: false, server: true } }],
      ['every kind of place', { allow: { mac: true, server: true, machine: true } }],
      ['a kind of place beside another setting', { keysFallback: 'never', allow: { machine: true } }],
    ])('refuses to open %s, and saves nothing', async (_, body) => {
      for (const person of [alex, dana]) {
        const refused = await patchWithKey(body, person);
        expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      }
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(alex, body).expect(200);
    });

    it('closes places, saves what is there, and changes the other settings', async () => {
      await patchWithKey(START).expect(200);
      expect(await stored()).toEqual(START);
      const next = { ...START, allow: { mac: false, server: false, machine: false }, keysFallback: 'never' };
      expect((await patchWithKey({ allow: { mac: false }, keysFallback: 'never' }).expect(200)).body).toEqual(next);
      expect(await stored()).toEqual(next);
      // Nobody has saved any yet: every kind of place is open, and a key closes one.
      await t.db.query('DELETE FROM workspace_run_locations WHERE workspace_id = $1', [ws]);
      await patchWithKey({ allow: { mac: true, server: false } }).expect(200);
      expect((await stored()).allow).toEqual({ mac: true, server: false, machine: true });
    });
  });

  describe('with an API key, for the runs Otterflo starts for everyone', () => {
    let server: string;
    let onServer: Json;
    const members = (open: boolean) => t.db.query('UPDATE runners SET members = $2 WHERE id = $1', [server, open]);
    beforeAll(async () => {
      // A new team server is for owners and admins until one of them opens it to members.
      server = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Build server' }).expect(201)).body.id;
      onServer = { otterfloStarts: { where: `runner:${server}`, then: null } };
    });
    beforeEach(() => members(false));

    it("doesn't send them to a team server that members can't send runs to", async () => {
      for (const body of [onServer, { otterfloStarts: { where: `runner:${server}`, then: 'cloud' } }, { ...onServer, allow: { mac: false } }]) {
        for (const person of [alex, dana]) {
          const refused = await patchWithKey(body, person);
          expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
        }
      }
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(alex, onServer).expect(200);
      expect(await stored()).toEqual({ ...START, ...onServer });
    });

    it('sends them to one that is open to members, leaves them where they are, and brings them back', async () => {
      await members(true);
      await patchWithKey(onServer).expect(200);
      await members(false);
      await patchWithKey({ ...onServer, keysFallback: 'never' }).expect(200);
      expect(await stored()).toEqual({ ...START, ...onServer, keysFallback: 'never' });
      await patchWithKey({ otterfloStarts: START.otterfloStarts }).expect(200);
      expect((await stored()).otterfloStarts).toEqual(START.otterfloStarts);
      expect((await patchWithKey(onServer)).status).toBe(403);
    });
  });

  describe('with another save at the same time', () => {
    const meanwhile = <T>(allow: Json, send: () => PromiseLike<T>): Promise<T> =>
      savedMeanwhile(t, `SELECT 1 FROM workspace_run_locations WHERE workspace_id = '${ws}' FOR UPDATE`, (db) => db.query(`UPDATE workspace_run_locations SET allow = $2 WHERE workspace_id = $1`, [ws, allow]), send);

    it('keeps a kind of place closed that was closed while another setting is saved', async () => {
      const closed = { mac: false, server: false, machine: false };
      expect((await meanwhile(closed, () => patch(alex, { keysFallback: 'never' }))).status).toBe(200);
      expect(await stored()).toEqual({ ...START, allow: closed, keysFallback: 'never' });
    });

    it('keeps one closed while another is opened, and refuses a key that finds it closed', async () => {
      const closed = { mac: false, server: false, machine: false };
      expect((await meanwhile(closed, () => patch(alex, { allow: { server: true } }))).status).toBe(200);
      expect((await stored()).allow).toEqual({ ...closed, server: true });
      await save(START.allow);
      const answer = await meanwhile(closed, () => patchWithKey({ allow: { mac: true } }));
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect((await stored()).allow).toEqual(closed);
    });

    it('keeps both of two first saves', async () => {
      for (let round = 0; round < 10; round++) {
        await t.db.query('DELETE FROM workspace_run_locations WHERE workspace_id = $1', [ws]);
        const answers = await Promise.all([patch(alex, { allow: { mac: false } }), patch(dana, { allow: { server: false } }), patch(alex, { keysFallback: 'never' })]);
        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
        expect({ round, ...(await stored()) }).toEqual({ round, ...START, allow: { mac: false, server: false, machine: true }, keysFallback: 'never' });
      }
    });
  });
});
