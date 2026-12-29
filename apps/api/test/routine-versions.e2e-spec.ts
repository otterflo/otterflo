// The record of a routine's changes end to end (contracts/routines.md, "Changes"): every way a
// routine changes is in it, with who did it, nothing is when nothing changed, a webhook's secret
// never is, and nobody reads one made in a folder they can't open.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('the record of a routine’s changes (e2e)', () => {
  let t: TestApp;
  let alex: Person; // workspace owner
  let dana: Person; // admin
  let casey: Person; // member, in Marketing
  let sam: Person; // member, in Support
  let ws: string;
  let marketing: Json;
  let support: Json;
  const clients: Client[] = [];

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const weekly = (cron = '0 9 * * 1', timeZone = 'UTC') => [{ kind: 'schedule', cron, timeZone }];
  const made = async (body: Json = {}, person: Person = alex) => {
    const res = await person.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Weekly bug digest', folder: { teamId: marketing.id }, instruction: 'Write the digest.', triggers: weekly(), ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const get = async (id: string, person: Person = alex) => (await person.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const patch = async (id: string, body: Json, person: Person = alex) => {
    const res = await person.agent.patch(`/v1/routines/${id}`).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Json;
  };
  /** Alex's change, with a new key of theirs. */
  const patchWithKey = async (name: string, id: string, body: Json) => {
    const { key } = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name }).expect(201)).body as { key: string };
    const res = await fetch(`${t.url}/v1/routines/${id}`, { method: 'PATCH', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.status, await res.clone().text()).toBe(200);
  };
  const versions = async (id: string, person: Person = alex, query = '') => (await person.agent.get(`/v1/routines/${id}/versions${query}`).expect(200)).body as { items: Json[]; hasMore: boolean };
  const newest = async (id: string, person: Person = alex) => (await versions(id, person)).items[0]!;
  const rows = async (id: string) => (await t.db.query(`SELECT * FROM routine_versions WHERE routine_id = $1 ORDER BY version`, [id])).rows as Json[];
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const fail = async (runId: string) => {
    await emit(runId, 'run.failed', { error: 'The model was unreachable.', usage: ZERO });
    await eventually(async () => ((await t.db.query(`SELECT ended_hook_at FROM runs WHERE id = $1`, [runId])).rows[0]?.ended_hook_at ? true : undefined));
  };
  const connect = async (runId: string) => {
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  const callTool = async (client: Client, name: string, args: Json) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError, result.content[0]!.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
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
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  describe('what it holds', () => {
    it('has who made it, and each change with what it said before and after', async () => {
      const routine = await made();
      const first = await versions(routine.id);
      expect(first).toEqual({
        items: [
          {
            version: 1,
            kind: 'created',
            reason: null,
            at: expect.any(String),
            by: { userId: alex.userId, name: 'Alex Morgan' },
            agent: null,
            fields: [],
            before: null,
            after: null,
            chatId: null,
            runId: null,
          },
        ],
        hasMore: false,
      });
      expect(routine.changedAt).toBe(first.items[0]!.at);

      const changed = await patch(routine.id, { instruction: 'Put the customer first.', budget: { maxCostCents: 300 }, limits: { maxRunsPerDay: 12 } });
      const { items } = await versions(routine.id);
      expect(items.map((one) => one.version)).toEqual([2, 1]);
      expect(items[0]).toMatchObject({
        kind: 'changed',
        by: { userId: alex.userId, name: 'Alex Morgan' },
        fields: ['budget', 'instruction', 'limits'],
        before: { budget: { maxCostCents: null }, instruction: 'Write the digest.', limits: { maxRunsPerDay: 24 } },
        after: { budget: { maxCostCents: 300 }, instruction: 'Put the customer first.', limits: { maxRunsPerDay: 12 } },
      });
      expect(changed.changedAt).toBe(items[0]!.at);
      expect(new Date(changed.changedAt).getTime()).toBeGreaterThan(new Date(routine.changedAt).getTime());
      expect((await alex.agent.get(`/v1/workspaces/${ws}/routines`).expect(200)).body.find((one: Json) => one.id === routine.id).changedAt).toBe(changed.changedAt);
    });

    it('holds nothing when nothing changed', async () => {
      const routine = await made({ triggers: [...weekly(), { kind: 'webhook' }], description: 'For Monday.' });
      const now = await get(routine.id);
      // The whole routine sent back as it is, its triggers in another order and without their ids.
      await patch(routine.id, {
        name: now.name,
        description: now.description,
        folder: { teamId: now.folder.teamId, projectId: null },
        agent: { id: now.agent.id, model: now.agent.model, effort: now.agent.effort, where: now.agent.where },
        mode: now.mode,
        planFirst: now.planFirst,
        budget: now.budget,
        instruction: now.instruction,
        action: { kind: 'chat' },
        triggers: [{ kind: 'webhook' }, { kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
        limits: now.limits,
        lanes: [],
        keeper: null,
      });
      await patch(routine.id, {});
      await alex.agent.post(`/v1/routines/${routine.id}/resume`).expect(200);
      expect((await versions(routine.id)).items.map((one) => one.kind)).toEqual(['created']);
      expect((await get(routine.id)).changedAt).toBe(routine.changedAt);
      // Pausing twice is one change.
      await alex.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
      await dana.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
      expect((await versions(routine.id)).items.map((one) => [one.kind, one.by.name])).toEqual([
        ['paused', 'Alex Morgan'],
        ['created', 'Alex Morgan'],
      ]);
    });

    it('takes a change back: PATCH with what it said before', async () => {
      const routine = await made({ action: { kind: 'task', title: 'Digest {{date}}', description: 'All of it.', status: 'todo' }, budget: { maxCostCents: 200, maxMinutes: 20 }, planFirst: true });
      const was = await get(routine.id);
      await patch(routine.id, {
        name: 'Digest',
        description: 'Short.',
        folder: { teamId: support.id },
        agent: { id: 'otterflo', model: { provider: 'openai', id: 'gpt-5.5' }, effort: 'high' },
        mode: 'accept_edits',
        planFirst: false,
        budget: { maxCostCents: 100 },
        instruction: 'Shorter.',
        action: { kind: 'task', title: 'Bugs {{date}}', status: 'backlog' },
        triggers: [...weekly('30 8 * * 1-5', 'America/New_York'), { kind: 'event', on: ['file.created'], path: 'bugs/*.md' }],
        limits: { maxRunsPerDay: 2 },
        keeper: { userId: dana.userId, deadline: { time: '11:30' } },
      });
      const change = await newest(routine.id);
      expect(change.fields).toEqual(['name', 'description', 'folder', 'agent', 'mode', 'planFirst', 'budget', 'instruction', 'action', 'triggers', 'limits', 'keeper']);
      expect(change.before.budget).toEqual({ maxCostCents: 200 });

      const back = await patch(routine.id, change.before);
      for (const field of ['name', 'description', 'folder', 'agent', 'mode', 'planFirst', 'budget', 'instruction', 'limits', 'lanes', 'keeper']) expect(back[field], field).toEqual(was[field]);
      expect(back.action).toEqual(was.action);
      expect(back.triggers).toMatchObject([{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }]);
      expect((await newest(routine.id)).after).toMatchObject({ name: 'Weekly bug digest', instruction: 'Write the digest.' });

      // From a task to a chat, and back to the task it made.
      await patch(routine.id, { action: { kind: 'chat' } });
      const toChat = await newest(routine.id);
      expect(toChat).toMatchObject({ fields: ['action'], before: { action: was.action }, after: { action: { kind: 'chat' } } });
      expect((await patch(routine.id, toChat.before)).action).toEqual(was.action);
    });

    it('takes back lanes that were removed: a lane it no longer has comes without its id', async () => {
      const routine = await made({
        action: { kind: 'task', title: '{{routine}}' },
        lanes: [
          { name: 'Marketing', folder: { teamId: marketing.id } },
          { name: 'Support', folder: { teamId: support.id }, inputs: [{ name: 'Tone', value: 'Kind' }] },
        ],
      });
      const [kept, removed] = routine.lanes;
      await patch(routine.id, { lanes: [{ id: kept.id, name: 'Marketing', folder: { teamId: marketing.id } }] });
      const change = await newest(routine.id);
      expect(change.fields).toEqual(['lanes']);
      expect(change.before.lanes).toEqual([
        { id: kept.id, name: 'Marketing', folder: { teamId: marketing.id }, keeperId: null, inputs: [] },
        { name: 'Support', folder: { teamId: support.id }, keeperId: null, inputs: [{ name: 'Tone', value: 'Kind' }] },
      ]);
      const back = await patch(routine.id, change.before);
      expect(back.lanes.map((lane: Json) => lane.name)).toEqual(['Marketing', 'Support']);
      expect(back.lanes[0].id).toBe(kept.id);
      expect(back.lanes[1].id).not.toBe(removed.id);
    });

    it('counts two changes at once as two, and keeps both', async () => {
      const routine = await made({ budget: { maxCostCents: 100, maxMinutes: 10 } });
      const results = await Promise.all([
        alex.agent.patch(`/v1/routines/${routine.id}`).send({ budget: { maxCostCents: 400 } }),
        alex.agent.patch(`/v1/routines/${routine.id}`).send({ budget: { maxMinutes: 40 } }),
        alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxRunsPerDay: 6 } }),
        alex.agent.patch(`/v1/routines/${routine.id}`).send({ name: 'Bug digest' }),
      ]);
      expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200]);
      expect(await get(routine.id)).toMatchObject({ name: 'Bug digest', budget: { maxCostCents: 400, maxMinutes: 40 }, limits: { maxRunsPerDay: 6 } });
      const { items } = await versions(routine.id);
      expect(items.map((one) => one.version)).toEqual([5, 4, 3, 2, 1]);
      // Each holds its own change, none a value the other had set.
      expect(items.slice(0, 4).map((one) => JSON.stringify(one.after)).sort()).toEqual(
        [{ budget: { maxCostCents: 400 } }, { budget: { maxMinutes: 40 } }, { limits: { maxRunsPerDay: 6 } }, { name: 'Bug digest' }].map((one) => JSON.stringify(one)).sort(),
      );
      const times = items.map((one) => new Date(one.at).getTime());
      expect(times).toEqual([...times].sort((a, b) => b - a));
    });
  });

  describe('every way a routine changes', () => {
    it('pausing, resuming and taking over, by whom', async () => {
      const routine = await made();
      await dana.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
      expect(await newest(routine.id)).toMatchObject({ version: 2, kind: 'paused', reason: 'manual', by: { userId: dana.userId, name: 'Dana Brooks' }, fields: [], before: null, after: null });
      await alex.agent.post(`/v1/routines/${routine.id}/resume`).expect(200);
      expect(await newest(routine.id)).toMatchObject({ version: 3, kind: 'resumed', reason: null, by: { userId: alex.userId } });
      await dana.agent.post(`/v1/routines/${routine.id}/take-over`).expect(200);
      expect(await newest(routine.id)).toMatchObject({ version: 4, kind: 'taken_over', by: { userId: dana.userId } });
      // Taking over what is hers already is refused, and no change.
      await dana.agent.post(`/v1/routines/${routine.id}/take-over`).expect(400);
      expect((await versions(routine.id)).items).toHaveLength(4);
    });

    it('Otterflo pausing it after three failed runs', async () => {
      const routine = await made();
      for (let i = 0; i < 3; i++) await fail((await alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body.run.id);
      const paused = await get(routine.id);
      expect(paused).toMatchObject({ state: 'paused', pausedReason: 'failures', pausedBy: null });
      const change = await newest(routine.id);
      expect(change).toMatchObject({ version: 2, kind: 'paused', reason: 'failures', by: null, agent: null });
      expect(paused.changedAt).toBe(change.at);
    });

    it('Otterflo pausing it because its owner left the workspace', async () => {
      const riley = await join(await t.signUp('Riley Moore'), 'member');
      const routine = await made({}, riley).catch(() => null);
      expect(routine).toBeNull();
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: riley.userId }).expect(204);
      const theirs = await made({}, riley);
      await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, riley.userId]);
      const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
      await t.app.get(RoutineSchedulerService).tick(new Date());
      expect(await newest(theirs.id)).toMatchObject({ version: 2, kind: 'paused', reason: 'owner_left', by: null });
      expect((await versions(theirs.id)).items[1]).toMatchObject({ kind: 'created', by: { userId: riley.userId, name: 'Riley Moore' } });
    });

    it('Otterflo pausing it because its account went', async () => {
      const routine = await made();
      const { PluginAccountsService } = await import('../src/plugins/services/plugin-accounts.service.js');
      const paused = await t.app
        .get(PluginAccountsService)
        .pauseRoutines({ workspace_id: ws }, [{ id: routine.id, name: routine.name, owner: { userId: alex.userId, name: 'Alex Morgan' } }], 'plugin_disconnected', 'Paused: Gmail was disconnected.');
      expect(paused.map((one) => one.id)).toEqual([routine.id]);
      expect(await newest(routine.id)).toMatchObject({ version: 2, kind: 'paused', reason: 'plugin_disconnected', by: null });
    });

    it('Otterflo following a folder that moved, in the paths it listens to', async () => {
      const routine = await made({ triggers: [{ kind: 'event', on: ['file.created'], path: 'Old/*.md' }, { kind: 'event', on: ['file.deleted'] }] });
      const other = await made({ triggers: [{ kind: 'event', on: ['file.created'], path: 'Else/*.md' }] });
      const { FolderMovesService } = await import('../src/tasks/services/folder-moves.service.js');
      const followed = await t.app.get(FolderMovesService).followMove(
        { workspaceId: ws, from: { rootId: marketing.rootId, path: '/Marketing/Old' }, to: { rootId: marketing.rootId, path: '/Marketing/New' } } as never,
        async () => {
          throw new Error('No design is in it.');
        },
      );
      expect(followed.routines).toBe(1);
      expect(await newest(routine.id)).toMatchObject({
        version: 2,
        kind: 'changed',
        by: null,
        fields: ['triggers'],
        before: { triggers: [{ kind: 'event', path: 'Old/*.md' }, { kind: 'event', path: null }] },
        after: { triggers: [{ kind: 'event', path: 'New/*.md' }, { kind: 'event', path: null }] },
      });
      expect((await versions(other.id)).items).toHaveLength(1);
    });

    it('combining copies: the new one made, the copies paused into it', async () => {
      const copies = [await made({ name: 'Digest: Marketing' }), await made({ name: 'Digest: Support', folder: { teamId: support.id } })];
      const combined = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines/combine`)
          .send({ routineIds: copies.map((copy) => copy.id), folder: { teamId: marketing.id } })
          .expect(201)
      ).body as Json;
      expect((await versions(combined.id)).items.map((one) => one.kind)).toEqual(['created']);
      for (const copy of copies) expect(await newest(copy.id)).toMatchObject({ version: 2, kind: 'paused', reason: 'combined', by: { userId: alex.userId } });
    });

    it('an agent, in the chat it was asked in', async () => {
      const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Bugs' }).expect(201)).body;
      const runId = (await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'A digest every Monday, please.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'create_routine', rule: 'allowed', personal: true }).expect(200);
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'update_routine', rule: 'allowed', personal: true }).expect(200);
      const client = await connect(runId);
      const { routine } = await callTool(client, 'create_routine', { name: 'Monday digest', team: 'Marketing', instruction: 'Digest.', triggers: weekly() });
      await callTool(client, 'update_routine', { id: routine.id, instruction: 'Digest, the customer first.', maxRunsPerDay: 3, state: 'paused' });
      const seen = await versions(routine.id);
      const byAgent = { by: { userId: alex.userId, name: 'Alex Morgan' }, agent: { id: 'otterflo', name: 'Otterflo' }, chatId: chat.id, runId };
      expect(seen.items).toMatchObject([
        { version: 3, kind: 'paused', ...byAgent },
        { version: 2, kind: 'changed', fields: ['instruction', 'limits'], ...byAgent },
        { version: 1, kind: 'created', ...byAgent },
      ]);
      // Someone who sees the routine but not the chat reads that an agent did it, and nothing of the chat.
      expect((await versions(routine.id, casey)).items).toMatchObject(seen.items.map(({ chatId: _chatId, runId: _runId, ...rest }) => ({ ...rest, chatId: null, runId: null })));
      // Shared with them, they do; deleted, nobody does.
      await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: casey.userId, access: 'view' }] }).expect(200);
      expect((await versions(routine.id, casey)).items[0]).toMatchObject({ chatId: chat.id, runId });
      await t.db.query(`UPDATE runs SET status = 'finished', finished_at = now() WHERE id = $1`, [runId]);
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect((res) => expect(res.status, JSON.stringify(res.body)).toBeLessThan(300));
      expect((await versions(routine.id)).items[0]).toMatchObject({ chatId: null, runId: null, agent: { name: 'Otterflo' } });
    });

    it('an agent that changes the schedule keeps a GitHub trigger, by its id alone', async () => {
      const github = { kind: 'github', on: ['check.failed', 'pull_request.comment'] };
      const routine = await made({ triggers: [...weekly(), github] });
      const [schedule, kept] = routine.triggers as Json[];
      const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Bugs' }).expect(201)).body;
      const runId = (await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'An hour earlier, please.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const client = await connect(runId);
      const listed = ((await callTool(client, 'list_routines', { team: 'Marketing' })).routines as Json[]).find((one) => one.id === routine.id)!;
      expect(listed.triggers.map((trigger: Json) => trigger.id)).toEqual([schedule!.id, kept!.id]);

      const { routine: changed } = await callTool(client, 'update_routine', { id: routine.id, triggers: [{ id: schedule!.id, kind: 'schedule', cron: '0 8 * * 1', timeZone: 'UTC' }, { id: kept!.id, kind: 'github' }] });
      expect(changed.triggers).toEqual([expect.objectContaining({ id: schedule!.id, cron: '0 8 * * 1' }), { id: kept!.id, ...github }]);
      expect(await newest(routine.id)).toMatchObject({ fields: ['triggers'], before: { triggers: [{ cron: '0 9 * * 1' }, github] }, after: { triggers: [{ cron: '0 8 * * 1' }, github] }, agent: { name: 'Otterflo' } });
      // One of its own it can't add, nor one the routine doesn't have.
      for (const trigger of [{ kind: 'github' }, { id: 'trg_none', kind: 'github' }]) {
        const refused = (await client.callTool({ name: 'update_routine', arguments: { id: routine.id, triggers: [{ id: schedule!.id, kind: 'schedule', cron: '0 7 * * 1' }, trigger] } })) as { isError?: boolean };
        expect(refused.isError, JSON.stringify(trigger)).toBe(true);
      }
      expect((await get(routine.id)).triggers).toEqual(changed.triggers);
    });

    it('a script with a key, by the key’s name', async () => {
      const routine = await made();
      await patchWithKey('Nightly script', routine.id, { instruction: 'By script.' });
      expect(await newest(routine.id)).toMatchObject({ by: { userId: alex.userId }, agent: { id: 'api-key', name: 'Nightly script' }, chatId: null, runId: null });
    });
  });

  describe('a webhook’s secret', () => {
    it('is never in it, in any form: made, replaced, removed, brought back, taken over', async () => {
      const routine = await made({ triggers: [{ kind: 'webhook' }] });
      const secrets = [routine.webhookSecret as string];
      secrets.push((await alex.agent.post(`/v1/routines/${routine.id}/webhook-secret`).expect(200)).body.secret);
      expect(await newest(routine.id)).toMatchObject({ kind: 'changed', fields: ['webhookSecret'], before: null, after: null, by: { userId: alex.userId } });

      await patch(routine.id, { triggers: weekly() });
      const removed = await newest(routine.id);
      expect(removed).toMatchObject({ fields: ['triggers'], before: { triggers: [{ id: expect.any(String), kind: 'webhook' }] } });
      const back = await patch(routine.id, removed.before);
      // It comes back with a new address and a new secret, shown once.
      expect(back.webhookSecret).toMatch(/^ofwh_/);
      expect(back.triggers[0].hookId).not.toBe(routine.triggers[0].hookId);
      secrets.push(back.webhookSecret);
      secrets.push((await dana.agent.post(`/v1/routines/${routine.id}/take-over`).expect(200)).body.webhookSecret);

      const stored = JSON.stringify(await rows(routine.id));
      const seen = JSON.stringify(await versions(routine.id));
      const sealed = (await t.db.query(`SELECT webhook_secret_sealed, hook_id FROM routines WHERE id = $1`, [routine.id])).rows[0];
      for (const text of [stored, seen]) {
        for (const secret of secrets) expect(text).not.toContain(secret);
        expect(text).not.toMatch(/ofwh_|ofh_|v1\.[A-Za-z0-9_-]+\./);
        expect(text).not.toContain(sealed.webhook_secret_sealed);
        expect(text).not.toContain(sealed.hook_id);
      }
      expect(new Set(secrets).size).toBe(4);
    });
  });

  describe('who reads it', () => {
    it('everyone who sees the routine, and nobody else', async () => {
      const routine = await made();
      await patch(routine.id, { instruction: 'Shorter.' });
      expect((await versions(routine.id, casey)).items.map((one) => one.version)).toEqual([2, 1]);
      await sam.agent.get(`/v1/routines/${routine.id}/versions`).expect(404);
      await sam.agent.get(`/v1/routines/not-a-routine/versions`).expect(404);
      const outsider = await t.signUp('Quinn Foster');
      await outsider.agent.get(`/v1/routines/${routine.id}/versions`).expect(404);
      // A key of another workspace.
      const elsewhere = (await t.createWorkspace(alex.agent, 'Elsewhere')).id;
      const key = (await alex.agent.post(`/v1/workspaces/${elsewhere}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
      expect((await fetch(`${t.url}/v1/routines/${routine.id}/versions`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(404);
    });

    it('only the changes made in a folder they can open, when it moved', async () => {
      const routine = await made({ instruction: 'Marketing only: the launch is called Kestrel.' });
      await patch(routine.id, { instruction: 'Marketing only: Kestrel ships in May.' });
      await patch(routine.id, { folder: { teamId: support.id }, instruction: 'Write the digest for Support.' });
      await patch(routine.id, { name: 'Support digest' });

      // Alex opens both folders.
      expect((await versions(routine.id)).items.map((one) => one.version)).toEqual([4, 3, 2, 1]);
      expect((await versions(routine.id)).items[1]).toMatchObject({ fields: ['folder', 'instruction'], before: { folder: { teamId: marketing.id }, instruction: 'Marketing only: Kestrel ships in May.' } });
      // Casey, in Marketing, no longer sees it at all.
      await casey.agent.get(`/v1/routines/${routine.id}/versions`).expect(404);
      // Sam sees it since it came to Support: nothing of what it was, or of where it was.
      const seen = await versions(routine.id, sam);
      expect(seen.items.map((one) => [one.version, one.fields])).toEqual([
        [2, ['name']],
        [1, ['folder', 'instruction']],
      ]);
      expect(seen.items[1]).toMatchObject({ fields: ['folder', 'instruction'], before: null, after: { folder: { teamId: support.id }, instruction: 'Write the digest for Support.' } });
      expect(JSON.stringify(seen)).not.toContain('Kestrel');
      expect(JSON.stringify(seen)).not.toContain(marketing.id);
      expect((await get(routine.id, sam)).changedAt).toBe(seen.items[0]!.at);

      // Back in Marketing, Casey reads what was changed there, and nothing says there was more.
      await patch(routine.id, { folder: { teamId: marketing.id } });
      const caseys = await versions(routine.id, casey);
      expect(caseys.items.map((one) => one.version)).toEqual([3, 2, 1]);
      expect(caseys.items[0]).toMatchObject({ fields: ['folder'], before: null, after: { folder: { teamId: marketing.id } } });
      expect(await versions(routine.id, casey, '?before=3&limit=1')).toEqual({ items: [caseys.items[1]], hasMore: true });
      expect(await versions(routine.id, casey, '?before=2')).toEqual({ items: [caseys.items[2]], hasMore: false });
      expect((await versions(routine.id)).items.map((one) => one.version)).toEqual([5, 4, 3, 2, 1]);
      const { RoutineVersionsService } = await import('../src/routines/services/routine-versions.service.js');
      const inHistory = async (person: Person) =>
        (await t.app.get(RoutineVersionsService).inWorkspace(ws, person.userId, { limit: 50 })).filter((one) => one.routine.id === routine.id).map((one) => one.version);
      expect(await inHistory(casey)).toEqual([3, 2, 1]);
      expect(await inHistory(alex)).toEqual([5, 4, 3, 2, 1]);
      expect(JSON.stringify(caseys)).not.toContain('Support');
      expect(JSON.stringify(caseys)).not.toContain(support.id);
    });

    it('nothing of lanes in folders they can’t open; its owner reads them all', async () => {
      const routine = await made({
        action: { kind: 'task', title: '{{routine}}' },
        lanes: [
          { name: 'Ours', folder: { teamId: marketing.id } },
          { name: 'Theirs', folder: { teamId: support.id }, inputs: [{ name: 'Client', value: 'Kestrel' }] },
        ],
      });
      await patch(routine.id, { lanes: [] });
      expect((await newest(routine.id)).before.lanes).toHaveLength(2);
      const seen = await newest(routine.id, casey);
      expect(seen.before.lanes).toEqual([expect.objectContaining({ name: 'Ours' })]);
      expect(JSON.stringify(seen)).not.toMatch(/Theirs|Kestrel/);
    });

    it('undoes it only as its owner', async () => {
      const routine = await made();
      await patch(routine.id, { instruction: 'Shorter.' });
      const { before } = await newest(routine.id, dana);
      await dana.agent.patch(`/v1/routines/${routine.id}`).send(before).expect(403);
      await casey.agent.patch(`/v1/routines/${routine.id}`).send(before).expect(403);
      expect((await versions(routine.id)).items).toHaveLength(2);
    });
  });

  describe('a workspace’s changes, for its History', () => {
    it('hold those of the routines a person sees now, made in a folder they can open', async () => {
      const { RoutineVersionsService } = await import('../src/routines/services/routine-versions.service.js');
      const service = t.app.get(RoutineVersionsService);
      const since = (await t.db.query(`SELECT clock_timestamp() AS now`)).rows[0].now as Date;
      const ours = await made({ name: 'Ours' });
      const moved = await made({ name: 'Moved', instruction: 'Kestrel ships in May.' });
      await patch(moved.id, { folder: { teamId: support.id }, name: 'Moved to Support' });
      const theirs = await made({ name: 'Theirs', folder: { teamId: support.id } });
      await dana.agent.post(`/v1/routines/${ours.id}/pause`).expect(200);
      const of = async (person: Person, query: Json = {}) =>
        (await service.inWorkspace(ws, person.userId, { since, limit: 50, ...query })).map((one) => [one.routine.name, one.kind, one.teamId]);

      const all = [
        ['Ours', 'paused', marketing.id],
        ['Theirs', 'created', support.id],
        ['Moved to Support', 'changed', support.id],
        ['Moved to Support', 'created', marketing.id],
        ['Ours', 'created', marketing.id],
      ];
      expect(await of(alex)).toEqual(all);
      expect(await of(dana)).toEqual(all);
      // Casey reads Marketing: the one that left it is gone from their list, its time there too.
      expect(await of(casey)).toEqual([all[0], all[4]]);
      // Sam reads Support: what Moved was before it came isn't theirs.
      expect(await of(sam)).toEqual([all[1], all[2]]);
      expect(JSON.stringify(await service.inWorkspace(ws, sam.userId, { since, limit: 50 }))).not.toMatch(/Kestrel|"Moved"|Ours/);
      const outsider = await t.signUp('Avery Cole');
      expect(await of(outsider)).toEqual([]);

      expect(await of(alex, { teamId: support.id })).toEqual([all[1], all[2]]);
      expect(await of(casey, { teamId: support.id })).toEqual([]);
      expect(await of(alex, { who: 'agents' })).toEqual([]);
      expect(await of(alex, { who: 'people', limit: 2 })).toEqual(all.slice(0, 2));
      const second = (await service.inWorkspace(ws, alex.userId, { since, limit: 2 }))[1]!;
      expect(await of(alex, { before: second.at })).toEqual(all.slice(2));
      expect((await service.inWorkspace(ws, casey.userId, { since, limit: 1 }))[0]).toEqual({
        id: expect.any(String),
        routine: { id: ours.id, name: 'Ours' },
        teamId: marketing.id,
        version: 2,
        kind: 'paused',
        reason: 'manual',
        at: expect.any(Date),
        by: { userId: dana.userId, name: 'Dana Brooks' },
        agent: null,
        fields: [],
        before: null,
        after: null,
        chatId: null,
        runId: null,
      });
    });

    it('are people’s own, or agents’, keys’ and Otterflo’s', async () => {
      const { RoutineVersionsService } = await import('../src/routines/services/routine-versions.service.js');
      const service = t.app.get(RoutineVersionsService);
      const since = (await t.db.query(`SELECT clock_timestamp() AS now`)).rows[0].now as Date;
      const routine = await made();
      await patchWithKey('Deploys', routine.id, { instruction: 'Shorter.' });
      for (let time = 0; time < 3; time += 1) {
        const { body } = await alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202);
        await fail(body.run.id as string);
      }
      const of = async (who?: 'people' | 'agents') => (await service.inWorkspace(ws, alex.userId, { since, who, limit: 50 })).map((one) => [one.kind, one.reason, one.by?.name ?? null, one.agent?.name ?? null]);
      const [paused, changed, created] = [['paused', 'failures', null, null], ['changed', null, 'Alex Morgan', 'Deploys'], ['created', null, 'Alex Morgan', null]];
      expect(await of()).toEqual([paused, changed, created]);
      expect(await of('people')).toEqual([created]);
      expect(await of('agents')).toEqual([paused, changed]);
    });
  });

  describe('its pages', () => {
    it('come newest first, 50 at a time, before a version', async () => {
      const routine = await made();
      await t.db.query(
        `INSERT INTO routine_versions (routine_id, workspace_id, team_id, version, kind, changed_by, fields, before, after)
         SELECT $1, $2, $3, n, 'changed', $4, ARRAY['name'], jsonb_build_object('name', 'n' || (n - 1)), jsonb_build_object('name', 'n' || n) FROM generate_series(2, 120) n`,
        [routine.id, ws, marketing.id, alex.userId],
      );
      const first = await versions(routine.id);
      expect([first.items.length, first.items[0]!.version, first.items.at(-1)!.version, first.hasMore]).toEqual([50, 120, 71, true]);
      const second = await versions(routine.id, alex, `?before=71&limit=60`);
      expect([second.items.length, second.items[0]!.version, second.items.at(-1)!.version, second.hasMore]).toEqual([60, 70, 11, true]);
      const last = await versions(routine.id, alex, `?before=11`);
      expect([last.items.length, last.items.at(-1)!.version, last.hasMore]).toEqual([10, 1, false]);
      expect(await versions(routine.id, alex, `?before=1`)).toEqual({ items: [], hasMore: false });
      for (const query of ['?limit=0', '?limit=201', '?limit=many', '?before=0', '?before=x', '?after=3']) await alex.agent.get(`/v1/routines/${routine.id}/versions${query}`).expect(400);
    });

    it('keep the newest 200 of a routine', async () => {
      const routine = await made();
      await t.db.query(
        `INSERT INTO routine_versions (routine_id, workspace_id, team_id, version, kind, changed_by, fields)
         SELECT $1, $2, $3, n, 'paused', $4, '{}' FROM generate_series(2, 200) n`,
        [routine.id, ws, marketing.id, alex.userId],
      );
      await patch(routine.id, { name: 'One more' });
      const kept = await rows(routine.id);
      expect([kept.length, kept[0]!.version, kept.at(-1)!.version]).toEqual([200, 2, 201]);
    });

    it('go with the routine', async () => {
      const routine = await made();
      await alex.agent.delete(`/v1/routines/${routine.id}`).expect(204);
      expect(await rows(routine.id)).toEqual([]);
    });

    it('go with it in the middle of a change too, which then says it is gone', async () => {
      const waiting = (count: number) =>
        eventually(async () => {
          const { rows: found } = await t.db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
          return found[0].n === count ? true : undefined;
        });
      const changes: Array<(id: string) => PromiseLike<{ status: number; body: Json }>> = [
        (id) => alex.agent.patch(`/v1/routines/${id}`).send({ instruction: 'Shorter.' }),
        (id) => alex.agent.post(`/v1/routines/${id}/webhook-secret`),
        (id) => dana.agent.post(`/v1/routines/${id}/pause`),
        (id) => dana.agent.post(`/v1/routines/${id}/take-over`),
      ];
      for (const change of changes) {
        const routine = await made({ triggers: [{ kind: 'webhook' }] });
        // The row is held, so the deletion waits with nothing deleted yet, and the change comes while it does.
        const holder = await t.db.connect();
        try {
          await holder.query('BEGIN');
          await holder.query(`SELECT 1 FROM routines WHERE id = $1 FOR UPDATE`, [routine.id]);
          const deleting = Promise.resolve(alex.agent.delete(`/v1/routines/${routine.id}`));
          await waiting(1);
          const changing = Promise.resolve(change(routine.id));
          await waiting(2);
          await holder.query('COMMIT');
          expect((await deleting).status).toBe(204);
          const res = await changing;
          expect([res.status, res.body.error?.message]).toEqual([404, 'Routine not found.']);
        } finally {
          await holder.query('ROLLBACK');
          holder.release();
        }
        expect(await rows(routine.id)).toEqual([]);
      }
    });
  });
});
