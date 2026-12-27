// How far agents may go in a workspace (contracts/agent-runs.md, "Endpoints"; its helpers,
// contracts/agent-swarms.md, "Limits") and which ones are on: an API key lowers it, never raises it
// (contracts/product-api.md, "What an API key can't do"), and when two people change the settings at
// the same moment, a save changes what it was asked to change and nothing else.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe("a workspace's agent settings (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let ws: string;
  const keys = new Map<Person, string>();

  const withKey = <T extends { set(field: string, value: string): T }>(person: Person, request: T): T => request.set('authorization', `Bearer ${keys.get(person)}`);
  const patch = (person: Person, body: Json) => person.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send(body);
  /** The same change with an API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json, person = alex) => withKey(person, patch(person, body));
  const stored = async (): Promise<Json> =>
    (await t.db.query(`SELECT max_run_mode AS "maxRunMode", agent_posts AS "agentPosts", helpers, default_effort AS "defaultEffort" FROM agent_settings WHERE workspace_id = $1`, [ws])).rows[0];
  const row = () => `SELECT 1 FROM agent_settings WHERE workspace_id = '${ws}' FOR UPDATE`;

  /** Runs ask before changes at most, agents answer as they did, and a lead starts few helpers and on no one's own plan. */
  const START = { maxRunMode: 'ask_before_changes', agentPosts: false, helpers: { maxPerLead: 4, retries: 0, plans: 'off', routines: { maxPerLead: 1 } }, defaultEffort: 'low' };
  const save = (settings: Json) =>
    t.db.query(
      `INSERT INTO agent_settings (workspace_id, max_run_mode, agent_posts, helpers, default_effort) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id) DO UPDATE SET max_run_mode = $2, agent_posts = $3, helpers = $4, default_effort = $5, default_budget = NULL, run_budget_caps = NULL, disabled_agents = '[]'`,
      [ws, settings.maxRunMode, settings.agentPosts, settings.helpers, settings.defaultEffort],
    );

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
  beforeEach(() => save(START));

  describe('with an API key', () => {
    it.each<[string, Json]>([
      ['a higher mode', { maxRunMode: 'accept_edits' }],
      ['every mode', { maxRunMode: 'full_access' }],
      ['the mode back to its default, every mode', { maxRunMode: null }],
      ['agents that post', { agentPosts: true }],
      ['more helpers for a lead', { helpers: { maxPerLead: 5 } }],
      ['more helpers at once', { helpers: { maxAtOnce: 5 } }],
      ['helpers of helpers', { helpers: { maxDepth: 2 } }],
      ['another try', { helpers: { retries: 1 } }],
      ["more helpers for a routine's lead", { helpers: { routines: { maxPerLead: 2 } } }],
      ["more helpers at once for a routine's lead", { helpers: { routines: { maxAtOnce: 3 } } }],
      ["helpers on a person's own plan", { helpers: { plans: 'allowed' } }],
      ['one limit back to its default', { helpers: { retries: null } }],
      ["the routines' limits back to their defaults", { helpers: { routines: null } }],
      ['every limit back to its default', { helpers: null }],
      ['one limit lower and one higher', { helpers: { maxPerLead: 1, retries: 3 } }],
      ['a new effort with a higher mode', { defaultEffort: 'high', maxRunMode: 'auto' }],
    ])('refuses %s, and saves nothing', async (_, body) => {
      const refused = await patchWithKey(body);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(alex, body).expect(200);
    });

    it("refuses an admin's key, helpers turned on again, and settings nobody has saved yet", async () => {
      expect((await patchWithKey({ maxRunMode: 'auto' }, dana).expect(403)).body).toEqual(REFUSED);
      await patchWithKey({ helpers: { enabled: false } }).expect(200);
      expect((await patchWithKey({ helpers: { enabled: true } }).expect(403)).body).toEqual(REFUSED);
      expect((await patchWithKey({ helpers: { enabled: null } }).expect(403)).body).toEqual(REFUSED);
      await t.db.query('DELETE FROM agent_settings WHERE workspace_id = $1', [ws]);
      expect((await patchWithKey({ helpers: { maxPerLead: 9 } }).expect(403)).body).toEqual(REFUSED);
      expect(await stored()).toBeUndefined();
      await patchWithKey({ maxRunMode: 'auto' }).expect(200);
      expect(await stored()).toMatchObject({ maxRunMode: 'auto', helpers: null });
    });

    it('lowers what agents may do, saves what is there, and changes what doesn’t hold them back', async () => {
      await patchWithKey({ ...START }).expect(200);
      expect(await stored()).toEqual(START);
      const body = { helpers: { maxPerLead: 1, maxAtOnce: 1, enabled: false }, agentPosts: null, defaultEffort: 'high', defaultBudget: { maxCostCents: 2_000, maxMinutes: 60 }, runBudgetCaps: { member: 900 } };
      expect((await patchWithKey(body).expect(200)).body).toMatchObject({ defaultEffort: 'high', defaultBudget: { maxCostCents: 2_000 }, runBudgetCaps: { member: 900 } });
      expect(await stored()).toEqual({ ...START, helpers: { ...START.helpers, maxPerLead: 1, maxAtOnce: 1, enabled: false }, defaultEffort: 'high' });
      await save({ ...START, maxRunMode: null });
      await patchWithKey({ maxRunMode: 'full_access' }).expect(200);
      await patchWithKey({ maxRunMode: 'auto' }).expect(200);
      expect(await stored()).toMatchObject({ maxRunMode: 'auto' });
    });

    it('is judged by the mode it is then: one lowered meanwhile is not raised', async () => {
      await save({ ...START, maxRunMode: null });
      const lower = `UPDATE agent_settings SET max_run_mode = 'ask_before_changes' WHERE workspace_id = '${ws}'`;
      // Lower than the Full access it read, higher than what it finds.
      const answer = await savedMeanwhile(t, row(), (db) => db.query(lower), () => patchWithKey({ maxRunMode: 'auto' }));
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toMatchObject({ maxRunMode: 'ask_before_changes' });
    });
  });

  describe('which agents are on', () => {
    const turn = (person: Person, agent: string, enabled: boolean) => person.agent.patch(`/v1/workspaces/${ws}/agents/${agent}`).send({ enabled });
    const off = async (): Promise<string[]> => (await t.db.query(`SELECT disabled_agents AS off FROM agent_settings WHERE workspace_id = $1`, [ws])).rows[0].off;

    it('turns one off with an API key, never on', async () => {
      await withKey(alex, turn(alex, 'codex', false)).expect(200);
      for (const person of [alex, dana]) expect((await withKey(person, turn(person, 'codex', true)).expect(403)).body).toEqual(REFUSED);
      expect(await off()).toEqual(['codex']);
      // One that is on stays on.
      expect((await withKey(alex, turn(alex, 'opencode', true)).expect(200)).body).toMatchObject({ id: 'opencode', enabled: true });
      await turn(alex, 'codex', true).expect(200);
      expect(await off()).toEqual([]);
    });

    it('stays off when it was turned off while another one is, or while a key turns it on', async () => {
      const codexOff = `UPDATE agent_settings SET disabled_agents = '["codex"]' WHERE workspace_id = '${ws}'`;
      expect((await savedMeanwhile(t, row(), (db) => db.query(codexOff), () => turn(alex, 'opencode', false))).status).toBe(200);
      expect(await off()).toEqual(['codex', 'opencode']);
      await save(START);
      const answer = await savedMeanwhile(t, row(), (db) => db.query(codexOff), () => withKey(alex, turn(alex, 'codex', true)));
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect(await off()).toEqual(['codex']);
    });
  });

  describe('with another save at the same time', () => {
    it("keeps helpers turned off while another of their limits is set", async () => {
      const off = `UPDATE agent_settings SET helpers = '{"enabled":false}' WHERE workspace_id = '${ws}'`;
      expect((await savedMeanwhile(t, row(), (db) => db.query(off), () => patch(alex, { helpers: { retries: 1 } }))).status).toBe(200);
      expect((await stored()).helpers).toEqual({ enabled: false, retries: 1 });
    });

    it('keeps every one of five settings saved at once', async () => {
      const bodies: Json[] = [{ maxRunMode: 'ask_before_changes' }, { agentPosts: true }, { helpers: { enabled: false } }, { helpers: { retries: 1 } }, { defaultEffort: 'high' }];
      for (let round = 0; round < 20; round++) {
        await save({ maxRunMode: null, agentPosts: false, helpers: null, defaultEffort: null });
        const answers = await Promise.all(bodies.map((body, at) => patch(at % 2 ? alex : dana, body)));
        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);
        expect({ round, ...(await stored()) }).toEqual({ round, maxRunMode: 'ask_before_changes', agentPosts: true, helpers: { enabled: false, retries: 1 }, defaultEffort: 'high' });
      }
    });

    it('makes one row for a workspace without one', async () => {
      await t.db.query('DELETE FROM agent_settings WHERE workspace_id = $1', [ws]);
      const answers = await Promise.all([patch(alex, { maxRunMode: 'auto' }), patch(dana, { defaultEffort: 'low' }), patch(alex, { agentPosts: true })]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
      expect(await stored()).toEqual({ maxRunMode: 'auto', agentPosts: true, helpers: null, defaultEffort: 'low' });
    });
  });
});
