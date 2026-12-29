// How far a routine's runs may go: its mode, whether they plan first, and the agents they may start
// (contracts/routines.md). An API key lowers them, never raises them (contracts/product-api.md,
// "What an API key can't do"), an agent changes a routine as its own mode lets it, and when a
// routine is saved twice at the same moment, a save changes what it was asked to change and nothing
// else.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const REFUSED = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };

describe("how far a routine's runs may go (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let key: string;
  let routine: string;
  const clients: Client[] = [];

  const patch = (body: Json) => alex.agent.patch(`/v1/routines/${routine}`).send(body);
  /** The same change with an API key: the browser's cookie beside it changes nothing. */
  const patchWithKey = (body: Json) => patch(body).set('authorization', `Bearer ${key}`);
  const stored = async (): Promise<Json> => {
    const { name, mode, planFirst, limits, budget } = (await alex.agent.get(`/v1/routines/${routine}`).expect(200)).body;
    return { name, mode, planFirst, maxHelpers: limits.maxHelpers, budget };
  };
  /** What `update_routine` answers an agent that calls with this key or run token. */
  const updateAs = async (credential: string, path: string, changes: Json): Promise<string> => {
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    const result = (await client.callTool({ name: 'update_routine', arguments: { id: routine, ...changes } })) as { content: Array<{ text: string }> };
    return result.content[0]!.text;
  };

  const START = { name: 'Weekly report', mode: 'accept_edits', planFirst: true, maxHelpers: 1, budget: { maxCostCents: 200, maxMinutes: 30 } };
  const save = (fields: Json) =>
    t.db.query(`UPDATE routines SET name = $2, mode = $3, plan_first = $4, max_helpers = $5, budget = $6 WHERE id = $1`, [routine, fields.name, fields.mode, fields.planFirst, fields.maxHelpers, fields.budget]);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key;
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    const made = await alex.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Weekly report', folder: { teamId: teams.find((team) => team.isGeneral)!.id }, instruction: 'Summarize the week.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
      .expect(201);
    routine = made.body.id;
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });
  beforeEach(async () => {
    await save(START);
    expect(await stored()).toEqual(START);
  });

  describe('with an API key', () => {
    it.each<[string, Json]>([
      ['a higher mode', { mode: 'auto' }],
      ['the highest mode', { mode: 'full_access' }],
      ['runs that no longer plan first', { planFirst: false }],
      ['more agents for its runs', { limits: { maxHelpers: 2 } }],
      ['a higher mode beside a new name', { name: 'Renamed', mode: 'auto' }],
      ['a higher mode with fewer agents', { mode: 'full_access', limits: { maxHelpers: 0 } }],
      ['a lower mode without planning', { mode: 'ask_before_changes', planFirst: false }],
    ])('refuses %s, and saves nothing', async (_, body) => {
      const refused = await patchWithKey(body);
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual(START);
      // Signed in, the same change goes through.
      await patch(body).expect(200);
    });

    it("doesn't take a mode back that it lowered", async () => {
      await patchWithKey({ mode: 'ask_before_changes' }).expect(200);
      expect((await patchWithKey({ mode: 'accept_edits' })).status).toBe(403);
      expect((await stored()).mode).toBe('ask_before_changes');
    });

    it('lowers what its runs may do, saves what is there, and changes the rest', async () => {
      await patchWithKey({ mode: START.mode, planFirst: true, limits: { maxHelpers: 1 } }).expect(200);
      expect(await stored()).toEqual(START);
      await patchWithKey({ name: 'Weekly digest', instruction: 'Digest the week.', mode: 'ask_before_changes', limits: { maxHelpers: 0 }, budget: { maxMinutes: 60 } }).expect(200);
      const lowered = { name: 'Weekly digest', mode: 'ask_before_changes', planFirst: true, maxHelpers: 0, budget: { maxCostCents: 200, maxMinutes: 60 } };
      expect(await stored()).toEqual(lowered);
      await patch({ planFirst: false }).expect(200);
      await patchWithKey({ planFirst: true }).expect(200);
      expect(await stored()).toEqual(lowered);
    });
  });

  describe('with update_routine', () => {
    beforeAll(async () => {
      // Routine changes ask by default: allowed here, so the calls run without a card.
      await allowKeyWrites(alex.agent, ws, ['update_routine']);
    });

    it('refuses a higher mode with an API key, and lowers one', async () => {
      expect(await updateAs(key, '/mcp', { mode: 'auto' })).toContain(REFUSED.error.message);
      expect(await stored()).toEqual(START);
      expect(JSON.parse(await updateAs(key, '/mcp', { mode: 'ask_before_changes', name: 'Weekly digest' })).routine).toMatchObject({ name: 'Weekly digest', mode: 'ask_before_changes' });
    });

    it("raises it to an agent's own mode in a chat, and for a connected agent", async () => {
      const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Plans' }).expect(201)).body;
      const { runId } = (await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Let the report run in Auto.', agent: { id: 'otterflo' } }).expect(201)).body;
      const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      expect(await updateAs(context.mcp.token, '/internal/mcp', { mode: 'full_access' })).toMatch(/^This routine runs in Full access, more than Auto/);
      // Its person is asked first (contracts/routines.md, "A routine's own rules").
      const raised = updateAs(context.mcp.token, '/internal/mcp', { mode: 'auto' });
      const card = await eventually(async () => (await t.db.query(`SELECT id FROM approvals WHERE run_id = $1 AND status = 'pending'`, [runId])).rows[0]?.id as string | undefined);
      await alex.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once' }).expect(200);
      expect(JSON.parse(await raised).routine).toMatchObject({ mode: 'auto' });

      await save(START);
      const { RoutinesService } = await import('../src/routines/services/routines.service.js');
      const agent = { id: 'claude-code', name: 'Claude Code' };
      const connected = {
        userId: alex.userId,
        name: 'Alex Morgan',
        email: alex.email,
        image: null,
        activeWorkspaceId: ws,
        apiKey: { id: 'connection:1', name: agent.name, workspaceId: ws },
        connection: { id: '1', agent, device: null, mode: 'auto' as const },
      };
      expect(await t.app.get(RoutinesService).update(connected, routine, { mode: 'auto' })).toMatchObject({ mode: 'auto' });
    });
  });

  describe('with another save at the same time', () => {
    const meanwhile = async <T>(fields: Json, send: () => PromiseLike<T>): Promise<T> => {
      const { ROUTINE_LOCK } = await import('../src/routines/lib/routine-lock.js');
      return savedMeanwhile(t, `SELECT pg_advisory_xact_lock(${ROUTINE_LOCK}, hashtext('${routine}'))`, (db) => db.query(`UPDATE routines SET mode = $2, budget = $3 WHERE id = $1`, [routine, fields.mode, fields.budget]), send);
    };

    it("doesn't let a key put back a mode that was lowered", async () => {
      const lowered = { mode: 'ask_before_changes', budget: START.budget };
      const refused = await meanwhile(lowered, () => patchWithKey({ name: 'Weekly digest', mode: START.mode }));
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 403, body: REFUSED });
      expect(await stored()).toEqual({ ...START, ...lowered });
    });

    it('keeps a limit that was set while another is saved', async () => {
      const lowered = { mode: 'ask_before_changes', budget: { maxCostCents: 100, maxMinutes: 30 } };
      await meanwhile(lowered, () => patch({ name: 'Weekly digest', budget: { maxMinutes: 60 } }).expect(200));
      expect(await stored()).toEqual({ ...START, ...lowered, name: 'Weekly digest', budget: { maxCostCents: 100, maxMinutes: 60 } });
    });
  });
});
