// A routine's own rules end to end (contracts/routines.md, "A routine's own rules"): an agent that
// would give a routine more than people gave it asks its person on a card, every time, with the
// tool's rule on Allowed: in a chat's run and from the person's own computer, by a change, by a
// second routine with the same name, or by turning on what someone else paused. Off stays off, less
// never asks, and a card lets through what it said and nothing more.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// How long a call waits for its card: one test waits it out.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '6';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };

const TOOLS = ['create_routine', 'update_routine'];
const textOf = (result: ToolResult) => result.content[0]?.text ?? '';
/** The JSON-RPC messages of an answer, JSON or Server-Sent Events. */
const messagesOf = (text: string): Json[] =>
  text.startsWith('{')
    ? [JSON.parse(text)]
    : text
        .split('\n\n')
        .map((block) => block.split('\n').flatMap((line) => (line.startsWith('data:') ? [line.slice(5).trim()] : [])).join(''))
        .filter(Boolean)
        .map((data) => JSON.parse(data) as Json);

describe('an agent asks before it gives a routine more (e2e)', () => {
  let t: TestApp;
  let alex: Person; // workspace owner
  let dana: Person; // admin
  let casey: Person; // member, in Marketing: the agents here work for her
  let sam: Person; // member, in Support
  let ws: string;
  let marketing: Json;
  let support: Json;
  const clients: Client[] = [];

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  /** A routine with little of everything: Ask before changes, $1.00 and 10 minutes a run, 3 runs a day. */
  const made = async (body: Json = {}, person: Person = casey) => {
    const res = await person.agent.post(`/v1/workspaces/${ws}/routines`).send({
      name: 'Weekly bug digest',
      folder: { teamId: marketing.id },
      instruction: 'Write the digest.',
      mode: 'ask_before_changes',
      budget: { maxCostCents: 100, maxMinutes: 10 },
      limits: { maxRunsPerDay: 3 },
      triggers: [{ kind: 'schedule', cron: '0 9 * * 1' }],
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const get = async (id: string, person: Person = casey) => (await person.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const patch = async (id: string, body: Json, person: Person = casey) => (await person.agent.patch(`/v1/routines/${id}`).send(body).expect(200)).body as Json;
  const pause = (id: string, person: Person) => person.agent.post(`/v1/routines/${id}/pause`).expect(200);
  const changesOf = async (id: string) => ((await casey.agent.get(`/v1/routines/${id}/versions`).expect(200)).body.items as Json[]).map((one) => one.kind as string);
  const connect = async (runId: string) => {
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  /** A chat's run at work, in Auto as every chat's is. */
  const chatRun = async (person: Person = casey) => {
    const chat = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Routines' }).expect(201)).body as Json;
    const runId = (await person.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Look after my routines, please.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    return { chatId: chat.id as string, runId, client: await connect(runId) };
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const update = (client: Client, args: Json) => call(client, 'update_routine', args);
  const create = (client: Client, args: Json) =>
    call(client, 'create_routine', { name: 'Weekly bug digest', team: 'Marketing', instruction: 'Write the digest.', triggers: [{ kind: 'webhook' }], ...args });
  const cardsOf = async (runId: string) => (await t.db.query(`SELECT * FROM approvals WHERE run_id = $1 ORDER BY created_at`, [runId])).rows as Json[];
  /** The card a run's call waits on, as its person's Inbox gives it. */
  const card = async (runId: string, person: Person = casey) => {
    const id = await eventually(async () => (await cardsOf(runId)).find((row) => row.status === 'pending')?.id as string | undefined);
    return (await person.agent.get(`/v1/approvals/${id}`).expect(200)).body as Json;
  };
  const answer = (id: string, decision: 'allow_once' | 'always_allow' | 'deny', person: Person = casey) => person.agent.post(`/v1/approvals/${id}`).send({ decision }).expect(200);
  /** The workspace's own rule for changing routines, over everyone's. */
  const turn = (rule: 'off' | 'allowed') => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_routine', rule }).expect(200);
  const worked = async (result: Promise<ToolResult>) => {
    const done = await result;
    expect(done.isError, textOf(done)).toBeFalsy();
    return JSON.parse(textOf(done)) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    casey = await join(await t.signUp('Casey Reed'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    support = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Support', color: 'orange' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${support.id}/members`).send({ userId: sam.userId }).expect(204);
    // Both tools on Allowed for everyone here: a rule that lets everything else through.
    for (const person of [casey, sam, dana]) await allowKeyWrites(person.agent, ws, TOOLS);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  describe('a change', () => {
    it('asks once for all it raises, says from what to what, and changes nothing before the answer', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      const held = update(client, { id: routine.id, mode: 'auto', budget: { maxCostCents: 500, maxMinutes: 60 }, maxRunsPerDay: 48, instruction: 'Write more.' });
      const asked = await card(runId);
      expect(asked).toMatchObject({
        tool: 'update_routine',
        title: 'Raise the limits of “Weekly bug digest”',
        details:
          'Otterflo wants to raise its mode from Ask before changes to Auto, budget from $1.00 to $5.00 a run, time from 10 to 60 minutes a run and runs a day from 3 to 48. It also changes its instructions.',
        requestedFor: { userId: casey.userId },
        routine: { id: routine.id, raises: ['mode', 'cost', 'minutes', 'runs'] },
      });
      expect(await get(routine.id)).toMatchObject({ mode: 'ask_before_changes', instruction: 'Write the digest.', limits: { maxRunsPerDay: 3 } });
      expect(await changesOf(routine.id)).toEqual(['created']);

      await answer(asked.id, 'allow_once');
      expect((await worked(held)).routine).toMatchObject({ id: routine.id });
      expect(await get(routine.id)).toMatchObject({ mode: 'auto', instruction: 'Write more.', budget: { maxCostCents: 500, maxMinutes: 60 }, limits: { maxRunsPerDay: 48 } });
      expect((await casey.agent.get(`/v1/routines/${routine.id}/versions`).expect(200)).body.items[0]).toMatchObject({
        kind: 'changed',
        by: { userId: casey.userId },
        agent: { id: 'otterflo' },
        runId,
        fields: ['mode', 'budget', 'instruction', 'limits'],
      });
    });

    it('asks for each one alone, and again for the next small step', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      for (const [change, words] of [
        [{ mode: 'accept_edits' }, 'mode from Ask before changes to Accept edits'],
        [{ budget: { maxCostCents: 101 } }, 'budget from $1.00 to $1.01 a run'],
        [{ budget: { maxMinutes: 11 } }, 'time from 10 to 11 minutes a run'],
        [{ maxRunsPerDay: 4 }, 'runs a day from 3 to 4'],
        [{ maxRunsPerDay: 5 }, 'runs a day from 4 to 5'],
        // No budget of its own: the workspace's, which is more.
        [{ budget: { maxCostCents: null } }, 'budget from $1.01 to $5.00 a run'],
      ] as const) {
        const held = update(client, { id: routine.id, ...change });
        const asked = await card(runId);
        expect(asked.details).toBe(`Otterflo wants to raise its ${words}.`);
        await answer(asked.id, 'allow_once');
        await worked(held);
      }
      expect((await cardsOf(runId)).map((one) => one.status)).toEqual(Array(6).fill('allowed'));
      expect(await get(routine.id)).toMatchObject({ mode: 'accept_edits', budget: { maxCostCents: null, maxMinutes: 11 }, limits: { maxRunsPerDay: 5 } });

      // In Full access, where nothing else asks, too.
      await t.db.query(`UPDATE runs SET mode = 'full_access' WHERE id = $1`, [runId]);
      const held = update(await connect(runId), { id: routine.id, maxRunsPerDay: 6 });
      await answer((await card(runId)).id, 'deny');
      expect((await held).isError).toBe(true);
    });

    it('changes nothing after a no', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      const held = update(client, { id: routine.id, maxRunsPerDay: 24, instruction: 'Write more.' });
      await answer((await card(runId)).id, 'deny');
      expect((await held).isError).toBe(true);
      expect(await get(routine.id)).toMatchObject({ instruction: 'Write the digest.', limits: { maxRunsPerDay: 3 } });
      expect(await changesOf(routine.id)).toEqual(['created']);
    });

    it('asks nobody for less, for a pause and for everything else', async () => {
      const routine = await made({ mode: 'accept_edits' });
      const { runId, client } = await chatRun();
      await worked(update(client, { id: routine.id, mode: 'ask_before_changes', budget: { maxCostCents: 50, maxMinutes: 5 }, maxRunsPerDay: 2 }));
      await worked(update(client, { id: routine.id, name: 'Digest', instruction: 'Shorter.', triggers: [{ kind: 'schedule', cron: '0 8 * * 1' }], state: 'paused' }));
      expect(await get(routine.id)).toMatchObject({ name: 'Digest', mode: 'ask_before_changes', limits: { maxRunsPerDay: 2 }, state: 'paused' });
      expect(await cardsOf(runId)).toEqual([]);
    });

    it('counts Always allow as once: no rule is saved, and the next one asks', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      const rules = async () => (await t.db.query(`SELECT tool, rule, user_id FROM tool_rules WHERE workspace_id = $1 ORDER BY tool, user_id`, [ws])).rows;
      const before = await rules();
      const held = update(client, { id: routine.id, maxRunsPerDay: 4 });
      const asked = await card(runId);
      expect((await answer(asked.id, 'always_allow')).body).toMatchObject({ status: 'allowed', decision: 'allow_once' });
      await worked(held);
      expect(await rules()).toEqual(before);
      const next = update(client, { id: routine.id, maxRunsPerDay: 5 });
      await answer((await card(runId)).id, 'deny');
      expect((await next).isError).toBe(true);
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(4);
    });

    it('is still refused where the tool is off, without a card', async () => {
      const routine = await made();
      await casey.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_routine', rule: 'off', personal: true }).expect(200);
      try {
        const { runId, client } = await chatRun();
        expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('update_routine');
        const refused = await update(client, { id: routine.id, mode: 'auto' }).catch((error: Error) => ({ isError: true, content: [{ text: error.message }] }));
        expect(refused.isError).toBe(true);
        expect(await cardsOf(runId)).toEqual([]);
        expect((await get(routine.id)).mode).toBe('ask_before_changes');
      } finally {
        await allowKeyWrites(casey.agent, ws, ['update_routine']);
      }
    });

    it('is refused, not asked about, when it can’t be made: more than its agent’s mode, someone else’s, or by a run a routine started', async () => {
      const routine = await made();
      const others = await made({ name: 'Alex’s digest' }, alex);
      const { runId, client } = await chatRun();
      expect(textOf(await update(client, { id: routine.id, mode: 'full_access' }))).toContain('more than Auto, the mode you work in');
      expect(textOf(await update(client, { id: others.id, maxRunsPerDay: 24 }))).toMatch(/^Only Alex Morgan, whose routine this is, can change what it does/);
      expect(await cardsOf(runId)).toEqual([]);

      const own = (await casey.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body.run.id as string;
      const itself = await connect(own);
      for (const refused of [await update(itself, { id: routine.id, mode: 'auto' }), await update(itself, { id: routine.id, maxRunsPerDay: 24 }), await create(itself, { mode: 'auto' })]) {
        expect(refused.isError).toBe(true);
        expect(textOf(refused)).toContain("Routines can't start routines");
      }
      expect(await cardsOf(own)).toEqual([]);
      expect(await changesOf(routine.id)).toEqual(['created']);
    });
  });

  describe('what changed while a card waited', () => {
    it('refuses what it didn’t say, and saves none of the call', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      // It says $1.00, as it is now, so the card names the runs alone.
      const held = update(client, { id: routine.id, budget: { maxCostCents: 100, maxMinutes: 10 }, maxRunsPerDay: 6, instruction: 'More.' });
      const asked = await card(runId);
      expect(asked).toMatchObject({ details: 'Otterflo wants to raise its runs a day from 3 to 6. It also changes its instructions.', routine: { raises: ['runs'] } });
      await patch(routine.id, { budget: { maxCostCents: 20, maxMinutes: 10 } });
      await answer(asked.id, 'allow_once');
      const refused = await held;
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toBe('This routine changed meanwhile: now this would also raise its budget from $0.20 to $1.00 a run, and nobody was asked about that. Call update_routine again to ask.');
      expect(await get(routine.id)).toMatchObject({ budget: { maxCostCents: 20 }, limits: { maxRunsPerDay: 3 }, instruction: 'Write the digest.' });
      expect(await changesOf(routine.id)).toEqual(['changed', 'created']);
    });

    it('refuses to turn on what someone paused meanwhile, with the rest of the call', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      const held = update(client, { id: routine.id, maxRunsPerDay: 6, state: 'active' });
      const asked = await card(runId);
      expect(asked.routine.raises).toEqual(['runs']);
      await pause(routine.id, dana);
      await answer(asked.id, 'allow_once');
      expect(textOf(await held)).toBe('This routine changed meanwhile: now this would also resume it, and nobody was asked about that. Call update_routine again to ask.');
      expect(await get(routine.id)).toMatchObject({ state: 'paused', limits: { maxRunsPerDay: 3 } });
    });

    it('refuses it when an admin turned the tool off meanwhile, whatever the answer was', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      const held = update(client, { id: routine.id, maxRunsPerDay: 6 });
      const asked = await card(runId);
      await turn('off');
      try {
        await answer(asked.id, 'allow_once');
        expect(await held).toMatchObject({ isError: true, content: [{ text: "update_routine is turned off in this workspace, so this run can't use it. Carry on without it." }] });
        expect(await changesOf(routine.id)).toEqual(['created']);
      } finally {
        await turn('allowed');
      }
    });
  });

  describe('turning one on again', () => {
    it('asks when another person paused it, and says who', async () => {
      const routine = await made();
      await pause(routine.id, dana);
      const { runId, client } = await chatRun();
      const held = update(client, { id: routine.id, state: 'active' });
      const asked = await card(runId);
      expect(asked).toMatchObject({ title: 'Resume “Weekly bug digest”', details: 'Otterflo wants to resume it. Dana Brooks paused it.', routine: { id: routine.id, raises: ['resume'] } });
      expect((await get(routine.id)).state).toBe('paused');
      await answer(asked.id, 'allow_once');
      await worked(held);
      expect((await get(routine.id)).state).toBe('active');
      expect(await changesOf(routine.id)).toEqual(['resumed', 'paused', 'created']);

      // An admin's agent too, for a routine the admin didn't pause: Dana may resume any routine, her agent asks her.
      await pause(routine.id, casey);
      const danas = await chatRun(dana);
      const second = update(danas.client, { id: routine.id, state: 'active' });
      const asks = await card(danas.runId, dana);
      expect(asks).toMatchObject({ details: 'Otterflo wants to resume it. Casey Reed paused it.', requestedFor: { userId: dana.userId } });
      await answer(asks.id, 'deny', dana);
      expect((await second).isError).toBe(true);
      expect((await get(routine.id)).state).toBe('paused');
    });

    it('asks nobody when its person paused it, or Otterflo did; someone whose account is gone is still another person', async () => {
      const routine = await made();
      const { runId, client } = await chatRun();
      await t.db.query(`UPDATE routines SET state = 'paused', paused_reason = 'manual', paused_by = NULL WHERE id = $1`, [routine.id]);
      const held = update(client, { id: routine.id, state: 'active' });
      const asked = await card(runId);
      expect(asked.details).toBe('Otterflo wants to resume it. Someone who left paused it.');
      await answer(asked.id, 'allow_once');
      await worked(held);
      await t.db.query(`DELETE FROM approvals WHERE run_id = $1`, [runId]);

      await pause(routine.id, casey);
      await worked(update(client, { id: routine.id, state: 'active' }));
      await t.db.query(`UPDATE routines SET state = 'paused', paused_reason = 'failures', paused_by = NULL WHERE id = $1`, [routine.id]);
      await worked(update(client, { id: routine.id, state: 'active' }));
      expect((await get(routine.id)).state).toBe('active');
      expect(await cardsOf(runId)).toEqual([]);
    });
  });

  describe('a second routine with the same name', () => {
    it('asks when it gets more than the first, or the first is paused by someone else', async () => {
      const first = await made({ name: 'Launch notes', planFirst: true });
      const { runId, client } = await chatRun();
      const held = create(client, { name: 'launch  Notes', mode: 'auto', budget: { maxCostCents: 100, maxMinutes: 10 } });
      const asked = await card(runId);
      expect(asked).toMatchObject({
        tool: 'create_routine',
        details: 'Otterflo wants a second one with more: mode from Ask before changes to Auto, runs a day from 3 to 24 and no plan first.',
        routine: { id: null, raises: ['mode', 'plan', 'runs'] },
      });
      await answer(asked.id, 'deny');
      expect((await held).isError).toBe(true);

      await patch(first.id, { planFirst: false });
      const same = { name: 'Launch notes', mode: 'ask_before_changes', budget: { maxCostCents: 100, maxMinutes: 10 }, maxRunsPerDay: 3 };
      await pause(first.id, dana);
      const second = create(client, same);
      const asks = await card(runId);
      expect(asks).toMatchObject({ title: 'Make another “Launch notes”', details: 'Otterflo wants a second one. Dana Brooks paused the first.' });
      await answer(asks.id, 'allow_once');
      expect((await worked(second)).routine).toMatchObject({ name: 'Launch notes' });
      expect((await get(first.id)).state).toBe('paused');
    });

    it('is held against all there are: the card says everything it has more of, and who paused one', async () => {
      await made({ name: 'Board pack' });
      await pause((await made({ name: 'Board pack', mode: 'auto', limits: { maxRunsPerDay: 24 } })).id, dana);
      const { runId, client } = await chatRun();
      const held = create(client, { name: 'Board pack', mode: 'auto', budget: { maxCostCents: 100, maxMinutes: 10 }, maxRunsPerDay: 24 });
      const asked = await card(runId);
      expect(asked).toMatchObject({
        details: 'Otterflo wants another one with more: mode from Ask before changes to Auto and runs a day from 3 to 24. Dana Brooks paused one of the others.',
        routine: { id: null, raises: ['mode', 'runs', 'resume'] },
      });
      await answer(asked.id, 'deny');
      expect((await held).isError).toBe(true);
    });

    it('is checked again as it is saved: what its card didn’t say is refused', async () => {
      const first = await made({ name: 'Handover' });
      const { runId, client } = await chatRun();
      const more = { name: 'Handover', mode: 'ask_before_changes', budget: { maxCostCents: 100, maxMinutes: 10 }, maxRunsPerDay: 6 };
      const held = create(client, more);
      const asked = await card(runId);
      expect(asked.routine.raises).toEqual(['runs']);
      await pause(first.id, dana);
      await answer(asked.id, 'allow_once');
      const refused = await held;
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toBe('There is a routine with this name by now, which another person paused, and nobody was asked about another one. Call create_routine again to ask.');
      // Asked again, it says so, and a yes lets it through.
      const again = create(client, more);
      const next = await card(runId);
      expect(next.details).toBe('Otterflo wants a second one with more: runs a day from 3 to 6. Dana Brooks paused the first.');
      await answer(next.id, 'allow_once');
      await worked(again);
    });

    it('is refused without a card when the first came just before it was saved', async () => {
      const { runId, client } = await chatRun();
      const { RoutinesService } = await import('../src/routines/services/routines.service.js');
      const routines = t.app.get(RoutinesService);
      const look = routines.raisesOverNamesakes.bind(routines);
      const looked = vi.spyOn(routines, 'raisesOverNamesakes').mockImplementationOnce(async (...args) => {
        const found = await look(...args);
        await made({ name: 'Night watch' });
        return found;
      });
      const refused = await create(client, { name: 'Night watch', mode: 'auto', budget: { maxCostCents: 100, maxMinutes: 10 }, maxRunsPerDay: 24 });
      looked.mockRestore();
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toBe(
        'There is a routine with this name by now, and nobody was asked about another one with more: mode from Ask before changes to Auto and runs a day from 3 to 24. Call create_routine again to ask.',
      );
      expect(await cardsOf(runId)).toEqual([]);
      const list = (await casey.agent.get(`/v1/workspaces/${ws}/routines`).expect(200)).body as Json[];
      expect(list.filter((routine) => routine.name === 'Night watch')).toHaveLength(1);
    });

    it('asks nobody when it gets the same or less, or no routine they see has the name', async () => {
      await made({ name: 'Standup' });
      const hidden = await made({ name: 'Refunds', folder: { teamId: support.id } }, sam);
      await casey.agent.get(`/v1/routines/${hidden.id}`).expect(404);
      const { runId, client } = await chatRun();
      await worked(create(client, { name: 'Standup', mode: 'ask_before_changes', budget: { maxCostCents: 90, maxMinutes: 10 }, maxRunsPerDay: 3 }));
      await worked(create(client, { name: 'Refunds', mode: 'auto' }));
      await worked(create(client, { name: 'Something new', mode: 'auto' }));
      expect(await cardsOf(runId)).toEqual([]);
    });

    it('keeps a task’s run to its team: one elsewhere is neither asked about nor named', async () => {
      await made({ name: 'Press list' }, dana);
      await made({ name: 'Refund check', folder: { teamId: support.id } }, dana);
      const taskId = (await dana.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Set up routines' }).expect(201)).body.id as string;
      const runId = (await dana.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
      const client = await connect(runId);
      await worked(create(client, { name: 'Refund check', mode: 'auto' }));
      expect(await cardsOf(runId)).toEqual([]);
      const held = create(client, { name: 'Press list', mode: 'auto' });
      await answer((await card(runId, dana)).id, 'deny', dana);
      expect((await held).isError).toBe(true);
    });
  });

  describe('from a person’s own computer', () => {
    /** A call with a key or an agent's access token, as clients of MCP's 2025 versions send it. */
    const legacy = async (credential: string, name: string, args: Json) => {
      const res = await request(t.url)
        .post(`/mcp/w/${ws}`)
        .set({ accept: 'application/json, text/event-stream', authorization: `Bearer ${credential}` })
        .send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } })
        .expect(200);
      return (messagesOf(res.text).at(-1) as Json).result as ToolResult;
    };
    const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    /** An agent signs in as a person's own connection, as on the consent page: its access token. */
    const tokenOf = async (person: Person) => {
      const [redirect, resource, verifier] = ['http://127.0.0.1:52914/callback', `http://api.otterflo.test/mcp/w/${ws}`, randomBytes(32).toString('base64url')];
      const next = (res: request.Response) => new URL(res.headers.location ?? res.body?.url ?? res.body?.redirect_uri, WEB_ORIGIN);
      const client = { client_name: 'Cursor', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
      const clientId = (await request(t.url).post('/api/auth/oauth2/register').send(client).expect(201)).body.client_id as string;
      const asked = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: randomUUID(),
        resource,
        scope: 'workspace',
      });
      const oauthQuery = next(await person.agent.get(`/api/auth/oauth2/authorize?${asked}`)).search.slice(1);
      await person.agent.post('/v1/agent-connections/consent').send({ oauthQuery, device: 'Laptop' }).expect(200);
      let url = next(await person.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
      if (url.pathname === '/authorize') url = next(await person.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
      const code = { grant_type: 'authorization_code', code: url.searchParams.get('code')!, redirect_uri: redirect, client_id: clientId, code_verifier: verifier, resource };
      return (await request(t.url).post('/api/auth/oauth2/token').type('form').send(code).expect(200)).body.access_token as string;
    };
    const waitingCard = (person: Person, routineId: string) =>
      eventually(
        async () =>
          ((await t.db.query(`SELECT id, title, details, card FROM approvals WHERE requested_for = $1 AND run_id IS NULL AND status = 'pending' AND card->>'routineId' = $2`, [person.userId, routineId])).rows[0] as Json) ??
          undefined,
      );

    it.each([
      {
        who: 'an agent that signed in',
        credentialOf: tokenOf,
        more: { mode: 'auto', maxRunsPerDay: 6 },
        raises: ['mode', 'runs'],
        says: 'Cursor on Laptop wants to raise its mode from Ask before changes to Auto and runs a day from 3 to 6.',
        less: { mode: 'accept_edits', maxRunsPerDay: 1 },
      },
      {
        who: 'an agent with a key',
        credentialOf: keyOf,
        more: { budget: { maxMinutes: 20 }, maxRunsPerDay: 6 },
        raises: ['minutes', 'runs'],
        says: 'MCP client wants to raise its time from 10 to 20 minutes a run and runs a day from 3 to 6.',
        less: { budget: { maxMinutes: 5 }, maxRunsPerDay: 1 },
      },
    ])('asks for $who too, and an answer while the call waits lets it through', async ({ credentialOf, more, raises, says, less }) => {
      const routine = await made();
      const credential = await credentialOf(casey);
      const held = legacy(credential, 'update_routine', { id: routine.id, ...more });
      const asked = await waitingCard(casey, routine.id);
      expect(asked).toMatchObject({ title: 'Raise the limits of “Weekly bug digest”', details: says, card: { kind: 'routine', routineId: routine.id, raises } });
      // Nobody answers for the person with what the agent has.
      const itself = await request(t.url).post(`/v1/approvals/${asked.id}`).set('authorization', `Bearer ${credential}`).send({ decision: 'allow_once' });
      expect([401, 403]).toContain(itself.status);
      expect(await get(routine.id)).toMatchObject({ mode: 'ask_before_changes', limits: { maxRunsPerDay: 3 } });
      expect((await answer(asked.id, 'always_allow')).body).toMatchObject({ decision: 'allow_once' });
      await worked(held);
      expect(await get(routine.id)).toMatchObject({ limits: { maxRunsPerDay: 6 } });
      // Less goes through at once.
      await worked(legacy(credential, 'update_routine', { id: routine.id, ...less }));
      expect(await get(routine.id)).toMatchObject({ limits: { maxRunsPerDay: 1 } });
    });

    it('takes the answer given in the terminal, once', async () => {
      const routine = await made();
      const key = await keyOf(casey);
      const modern = async (params: Json) => {
        const res = await request(t.url)
          .post(`/mcp/w/${ws}`)
          .set({ accept: 'application/json, text/event-stream', authorization: `Bearer ${key}`, 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'update_routine' })
          .send({
            jsonrpc: '2.0',
            id: randomUUID(),
            method: 'tools/call',
            params: {
              name: 'update_routine',
              ...params,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.332' },
                'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
              },
            },
          })
          .expect(200);
        return (messagesOf(res.text).at(-1) as Json).result as Json;
      };
      const call = { arguments: { id: routine.id, maxRunsPerDay: 6 } };
      const asked = await modern(call);
      expect(asked.inputRequests.approval.params.message).toBe('Otterflo: Raise the limits of “Weekly bug digest”? (update_routine)');
      const said = (decision: string) => ({ inputResponses: { approval: { action: 'accept', content: { decision } } }, requestState: asked.requestState });
      // The answer is for that call alone.
      expect((await modern({ arguments: { id: routine.id, maxRunsPerDay: 24 }, ...said('allow_once') })).isError).toBe(true);
      const ran = await modern({ ...call, ...said('always_allow') });
      expect(ran.isError, ran.content?.[0]?.text).toBeFalsy();
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(6);
      expect((await modern({ ...call, ...said('allow_once') })).isError).toBeFalsy();
      // Always allow there saved no rule: the next one asks.
      expect((await modern({ arguments: { id: routine.id, maxRunsPerDay: 7 } })).resultType).toBe('input_required');
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(6);
    });

    it('lets check_approval run it later, once, and only what the card said', async () => {
      const [routine, other] = [await made(), await made({ name: 'Other digest' })];
      const key = await keyOf(casey);
      const waits = async (id: string) => {
        const waiting = JSON.parse(textOf(await legacy(key, 'update_routine', { id, maxRunsPerDay: 6, budget: { maxCostCents: 100 } })));
        expect(waiting).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
        return waiting.approvalId as string;
      };
      const [first, second] = await Promise.all([waits(routine.id), waits(other.id)]);
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(3);
      await answer(first!, 'allow_once');
      await worked(legacy(key, 'check_approval', { approvalId: first }));
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(6);
      expect(textOf(await legacy(key, 'check_approval', { approvalId: first }))).toMatch(/ran already/);

      await patch(other.id, { budget: { maxCostCents: 20 } });
      await answer(second!, 'allow_once');
      const refused = await legacy(key, 'check_approval', { approvalId: second });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('now this would also raise its budget from $0.20 to $1.00 a run');
      expect(await get(other.id)).toMatchObject({ limits: { maxRunsPerDay: 3 }, budget: { maxCostCents: 20 } });
    });

    it('lets check_approval run nothing while the tool is off, and the call its person allowed once it is on again', async () => {
      const routine = await made();
      const key = await keyOf(casey);
      const { approvalId } = JSON.parse(textOf(await legacy(key, 'update_routine', { id: routine.id, maxRunsPerDay: 6 })));
      await turn('off');
      try {
        await answer(approvalId, 'allow_once');
        for (const again of [1, 2]) {
          const refused = await legacy(key, 'check_approval', { approvalId });
          expect(refused, `check ${again}`).toMatchObject({ isError: true, content: [{ text: "update_routine is turned off for you in this workspace, so it can't be used here. Carry on without it." }] });
        }
        expect(await changesOf(routine.id)).toEqual(['created']);
      } finally {
        await turn('allowed');
      }
      await worked(legacy(key, 'check_approval', { approvalId }));
      expect((await get(routine.id)).limits.maxRunsPerDay).toBe(6);
    });
  });

  it('shows a reader of a shared chat nothing of a card about a routine in a folder they can’t open', async () => {
    const routine = await made({ name: 'Unannounced launch' });
    const { chatId, runId, client } = await chatRun();
    await casey.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    const held = update(client, { id: routine.id, maxRunsPerDay: 6 });
    const asked = await card(runId);
    await sam.agent.get(`/v1/approvals/${asked.id}`).expect(404);
    await sam.agent.post(`/v1/approvals/${asked.id}`).send({ decision: 'allow_once' }).expect(404);
    await answer(asked.id, 'deny');
    expect((await held).isError).toBe(true);
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.finished', 'data', JSON.stringify({ status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] }));
    await eventually(async () => ((await t.db.query(`SELECT finished_at FROM runs WHERE id = $1`, [runId])).rows[0]?.finished_at ? true : undefined));
    const events = async (person: Person) => {
      const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Reader' }).expect(201)).body.key as string;
      return await (await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${key}` } })).text();
    };
    expect(await events(casey)).toContain('Unannounced launch');
    const seen = await events(sam);
    expect(seen).toContain('approval.requested');
    for (const secret of ['Unannounced launch', routine.id, 'runs a day', '"raises"']) expect(seen).not.toContain(secret);
  });
});
