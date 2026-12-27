// The workspace's tool rules and each person's own (contracts/agent-runs.md, "Rule keys"): an API
// key makes them stricter, never looser (contracts/product-api.md, "What an API key can't do"). They
// are compared by what each tool gets before and after, so `*` counts too, and as they are stored at
// that moment.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
/** Rules by tool: the workspace's, and Sam's own. */
interface Rules {
  workspace?: Json;
  sam?: Json;
}
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe('tool rules (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  const keys = new Map<Person, string>();

  /** One change, as the web app sends it: a rule, or null to take it away. With `withKey`, the person's API key goes along, and their browser's cookie beside it changes nothing. */
  const change = (person: Person, tool: string, rule: string | null, { personal = false, withKey = false } = {}) => {
    const path = `/v1/workspaces/${ws}/tool-rules`;
    const request = rule ? person.agent.put(path).send({ tool, rule, personal }) : person.agent.delete(`${path}/${tool}?personal=${personal}`);
    return withKey ? request.set('authorization', `Bearer ${keys.get(person)}`) : request;
  };
  const workspaceRule = (tool: string, rule: string | null) => change(alex, tool, rule, { withKey: true });
  const ownRule = (tool: string, rule: string | null) => change(sam, tool, rule, { personal: true, withKey: true });

  const save = async ({ workspace = {}, sam: own = {} }: Rules) => {
    await t.db.query('DELETE FROM tool_rules WHERE workspace_id = $1', [ws]);
    for (const [userId, rules] of [[null, workspace], [sam.userId, own]] as const)
      for (const [tool, rule] of Object.entries(rules)) await t.db.query('INSERT INTO tool_rules (workspace_id, user_id, tool, rule) VALUES ($1, $2, $3, $4)', [ws, userId, tool, rule]);
  };
  const stored = async (): Promise<Required<Rules>> => {
    const { rows } = await t.db.query('SELECT user_id, tool, rule FROM tool_rules WHERE workspace_id = $1', [ws]);
    const of = (userId: string | null) => Object.fromEntries(rows.filter((row) => row.user_id === userId).map((row) => [row.tool, row.rule]));
    return { workspace: of(null), sam: of(sam.userId) };
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    for (const person of [alex, sam]) keys.set(person, (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(() => save({}));

  describe('with an API key', () => {
    it.each<[string, Rules, string, string | null]>([
      ['`*` on Always allow', {}, '*', 'allowed'],
      ['`*` from Ask to Always allow', { workspace: { '*': 'ask' } }, '*', 'allowed'],
      ['`*` from Off to Ask', { workspace: { '*': 'off' } }, '*', 'ask'],
      ['taking away an Off for `*`', { workspace: { '*': 'off' } }, '*', null],
      ['taking away an Ask for `*`', { workspace: { '*': 'ask' } }, '*', null],
      ['a tool from Ask to Always allow', { workspace: { delete_file: 'ask' } }, 'delete_file', 'allowed'],
      ['a tool from Off to Ask', { workspace: { delete_file: 'off' } }, 'delete_file', 'ask'],
      ['taking away an Off', { workspace: { create_routine: 'off' } }, 'create_routine', null],
      ['taking away an Ask', { workspace: { write_file: 'ask' } }, 'write_file', null],
      ['taking away an Off that `*` holds too', { workspace: { '*': 'off', write_file: 'off' } }, 'write_file', null],
      // It runs in Auto anyway, but asks in the stricter modes.
      ['Always allow for a tool that runs with no rule', {}, 'write_file', 'allowed'],
      ['an Ask for a tool that `*` keeps Off', { workspace: { '*': 'off' } }, 'write_file', 'ask'],
      ["the internet's Off taken away, which keeps web search Off too", { workspace: { webfetch: 'off' } }, 'webfetch', null],
      ["an Ask for finding files, which follows reading's Off", { workspace: { read: 'off' } }, 'glob', 'ask'],
      ["an Ask for finding files, which follows someone's own Off for reading", { sam: { read: 'off' } }, 'glob', 'ask'],
    ])("refuses, for the workspace: %s", async (_, start, tool, rule) => {
      await save(start);
      const refused = await workspaceRule(tool, rule);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual({ workspace: {}, sam: {}, ...start });
      // Signed in, the same change goes through.
      await change(alex, tool, rule).expect(rule ? 200 : 204);
    });

    it.each<[string, Rules, string, string | null]>([
      ["Always allow over the workspace's Ask", { workspace: { shell: 'ask' } }, 'shell', 'allowed'],
      ['Always allow where nobody set a rule', {}, 'delete_file', 'allowed'],
      ["Always allow, waiting for the workspace's Off to go", { workspace: { shell: 'off' } }, 'shell', 'allowed'],
      ['Off to Ask', { sam: { shell: 'off' } }, 'shell', 'ask'],
      ['taking away their Ask', { workspace: { shell: 'allowed' }, sam: { shell: 'ask' } }, 'shell', null],
      ['taking away their Off', { sam: { webfetch: 'off' } }, 'webfetch', null],
      // Under a `*` of Off, their own rule is what keeps finding files Off: without it, it follows reading again.
      ['taking away a rule that something looser follows', { workspace: { '*': 'off', read: 'allowed' }, sam: { glob: 'allowed' } }, 'glob', null],
    ])("refuses, for a person's own: %s", async (_, start, tool, rule) => {
      await save(start);
      const refused = await ownRule(tool, rule);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual({ workspace: {}, sam: {}, ...start });
      await change(sam, tool, rule, { personal: true }).expect(rule ? 200 : 204);
    });

    it.each<[string, Rules, string, string | null]>([
      ['an Ask for every tool with no rule', {}, '*', 'ask'],
      ['an Off for every tool with no rule', {}, '*', 'off'],
      ['`*` from Always allow to Ask', { workspace: { '*': 'allowed' } }, '*', 'ask'],
      ['`*` from Ask to Off', { workspace: { '*': 'ask' } }, '*', 'off'],
      ['taking away an Always allow for `*`', { workspace: { '*': 'allowed' } }, '*', null],
      ['an Ask', {}, 'write_file', 'ask'],
      ['an Off', { workspace: { write_file: 'allowed' } }, 'write_file', 'off'],
      ['an Off that `*` holds already', { workspace: { '*': 'off' } }, 'write_file', 'off'],
      ['taking away an Always allow', { workspace: { delete_file: 'allowed' } }, 'delete_file', null],
      ['the rule it has', { workspace: { delete_file: 'allowed' } }, 'delete_file', 'allowed'],
    ])('makes the workspace stricter, or leaves it: %s', async (_, start, tool, rule) => {
      await save(start);
      const answer = await workspaceRule(tool, rule).expect(rule ? 200 : 204);
      if (rule) expect(answer.body).toMatchObject({ tool, rule, personal: false });
      const { [tool]: _before, ...others } = start.workspace ?? {};
      expect(await stored()).toEqual({ workspace: rule ? { ...others, [tool]: rule } : others, sam: {} });
    });

    it("makes a person's own stricter, or leaves it", async () => {
      await save({ workspace: { shell: 'allowed' }, sam: { delete_file: 'allowed', write_file: 'ask' } });
      expect((await ownRule('shell', 'ask').expect(200)).body).toMatchObject({ tool: 'shell', rule: 'ask', personal: true });
      await ownRule('webfetch', 'off').expect(200);
      await ownRule('write_file', 'ask').expect(200);
      await ownRule('delete_file', null).expect(204);
      expect(await stored()).toEqual({ workspace: { shell: 'allowed' }, sam: { shell: 'ask', webfetch: 'off', write_file: 'ask' } });
      expect((await ownRule('delete_file', null).expect(404)).body.error.message).toBe('No rule for that tool.');
      expect((await workspaceRule('delete_file', null).expect(404)).body.error.message).toBe('No rule for that tool.');
    });

    it('still leaves the workspace to its owners and admins', async () => {
      const refused = (await change(sam, 'shell', 'off', { withKey: true }).expect(403)).body.error.message;
      expect(refused).toBe((await change(sam, 'shell', 'off').expect(403)).body.error.message);
      expect(refused).not.toBe(REFUSED.error.message);
    });
  });

  it('answers with the rule it set, also when somebody takes that rule away at the same moment', async () => {
    // Both start together, and which one is first differs from round to round.
    for (let round = 0; round < 25; round++) {
      const [set, removed] = await Promise.all([change(alex, 'shell', 'ask'), change(alex, 'shell', null)]);
      expect({ status: set.status, body: set.body }).toMatchObject({ status: 200, body: { tool: 'shell', rule: 'ask', personal: false } });
      expect([204, 404]).toContain(removed.status);
    }
  });

  describe('with an API key, while a person sets the same rule', () => {
    it('is judged by the rule they set', async () => {
      await save({ workspace: { shell: 'allowed' } });
      const hold = `SELECT 1 FROM tool_rules WHERE workspace_id = '${ws}' AND tool = 'shell' FOR UPDATE`;
      // Stricter than the Always allow that was there, looser than the Off it finds.
      const answer = await savedMeanwhile(t, hold, (db) => db.query(`UPDATE tool_rules SET rule = 'off' WHERE workspace_id = $1 AND tool = 'shell'`, [ws]), () => workspaceRule('shell', 'ask'));
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect((await stored()).workspace).toEqual({ shell: 'off' });
    });

    it('is judged by a rule that is only just there', async () => {
      const hold = `INSERT INTO tool_rules (workspace_id, user_id, tool, rule) VALUES ('${ws}', '${sam.userId}', 'shell', 'off')`;
      const answer = await savedMeanwhile(t, hold, async () => undefined, () => ownRule('shell', 'ask'));
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 403, body: REFUSED });
      expect((await stored()).sam).toEqual({ shell: 'off' });
    });
  });
});
