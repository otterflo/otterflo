// A team server's "Members can send runs here" (contracts/run-locations.md, "Two kinds"): an API key
// closes it to members, never opens it (contracts/product-api.md, "What an API key can't do").
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe('a team server open to members (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  let server: string;
  const keys = new Map<Person, string>();

  const patch = (person: Person, body: Json) => person.agent.patch(`/v1/runners/${server}`).send(body);
  /** The same change with an API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json, person = alex) => patch(person, body).set('authorization', `Bearer ${keys.get(person)}`);
  const stored = async (): Promise<Json> => {
    const [{ name, members }] = (await alex.agent.get(`/v1/workspaces/${ws}/runners`).expect(200)).body;
    return { name, members };
  };
  const save = (members: boolean) => t.db.query(`UPDATE runners SET name = 'Build server', members = $2 WHERE id = $1`, [server, members]);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, dana.userId]);
    for (const person of [alex, dana]) keys.set(person, (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key);
    server = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'Build server' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await save(false);
  });

  it.each<[string, Json]>([
    ['by itself', { members: true }],
    ['beside a new name', { name: 'Build server 2', members: true }],
  ])("isn't opened with an API key %s", async (_, body) => {
    for (const person of [alex, dana]) {
      const refused = await patchWithKey(body, person);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
    }
    expect(await stored()).toEqual({ name: 'Build server', members: false });
    // Signed in, the same change goes through.
    await patch(alex, body).expect(200);
    expect(await stored()).toEqual({ name: 'Build server', ...body });
  });

  it('is closed and renamed with an API key', async () => {
    await patchWithKey({ name: 'Build server 2', members: false }).expect(200);
    await save(true);
    await patchWithKey({ name: 'Build server 2' }).expect(200);
    await patchWithKey({ members: true }).expect(200);
    expect(await stored()).toEqual({ name: 'Build server 2', members: true });
    await patchWithKey({ members: false }, dana).expect(200);
    expect(await stored()).toEqual({ name: 'Build server 2', members: false });
  });

  it("isn't opened again with an API key when it was closed at the same moment", async () => {
    await save(true);
    const refused = await savedMeanwhile(t, `SELECT 1 FROM runners WHERE id = '${server}' FOR UPDATE`, (db) => db.query('UPDATE runners SET members = false WHERE id = $1', [server]), () =>
      patchWithKey({ name: 'Build server 2', members: true }),
    );
    expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
    expect(await stored()).toEqual({ name: 'Build server', members: false });
  });
});
