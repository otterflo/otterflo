// How a routine's runs went, end to end (contracts/routines.md, "How its runs went"), with the test
// playing the runner: everyone who sees a routine sees when its runs went and how they ended, and
// only who could open them themselves sees what they wrote, changed, sent and cost.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentWork, type Json, type Person } from './setup/agent-work.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const usage = (costCents: number | null) => ({ inputTokens: 100, outputTokens: 20, costCents });
const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT/);

describe('how a routine’s runs went (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let work: AgentWork;
  let alex: Person; // workspace owner
  let dana: Person; // admin
  let casey: Person; // member, in Marketing: owns the routines
  let sam: Person; // member, in Marketing
  let marketing: Json;
  let finance: Json;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const weekly = [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }];
  const made = async (body: Json = {}, person: Person = casey) => {
    const res = await person.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Weekly bug digest', folder: { teamId: marketing.id }, instruction: 'Write the digest.', triggers: weekly, ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const get = async (id: string, person: Person = casey) => (await person.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const listed = async (id: string, person: Person = casey) => ((await person.agent.get(`/v1/workspaces/${ws}/routines`).expect(200)).body as Json[]).find((one) => one.id === id)!;
  const firings = async (id: string, person: Person = casey) => (await person.agent.get(`/v1/routines/${id}/firings`).expect(200)).body as Json[];
  const runNow = async (id: string, person: Person = casey) => (await person.agent.post(`/v1/routines/${id}/run`).expect(202)).body as Json;
  const share = (chatId: string, people: Person[], owner: Person = casey) => owner.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map((person) => ({ userId: person.userId, access: 'view' })) }).expect(200);
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const row = async (runId: string) => (await t.db.query(`SELECT * FROM runs WHERE id = $1`, [runId])).rows[0] as Json;
  const start = async (runId: string) => {
    await emit(runId, 'run.started');
    await eventually(async () => ((await row(runId)).started_at ? true : undefined));
  };
  /** Ends a run as its runner would, and waits until its files are counted and its routine knows. */
  const end = async (runId: string, how: { summary?: string; error?: string; costCents?: number | null; changedFiles?: string[] } = {}) => {
    const { summary = 'Done.', error, costCents = 0, changedFiles = [] } = how;
    if (error) await emit(runId, 'run.failed', { error, usage: usage(costCents) });
    else await emit(runId, 'run.finished', { status: 'finished', summary, usage: usage(costCents), changedFiles });
    await eventually(async () => {
      const run = await row(runId);
      return run.ended_hook_at && (!changedFiles.length || run.file_changes) ? true : undefined;
    });
  };
  /** A run of the routine that went, start to end. */
  const ran = async (routineId: string, how: Parameters<typeof end>[1] = {}, person: Person = casey) => {
    const firing = await runNow(routineId, person);
    await start(firing.run.id);
    await end(firing.run.id, how);
    return firing.run.id as string;
  };
  /** A file Alex put in a folder, as the change stream tells of it. */
  const saved = async (team: Json, path: string) => {
    const { RoutineEventsService } = await import('../src/routines/services/routine-events.service.js');
    const by = { userId: alex.userId, name: 'Alex Morgan' };
    await t.app.get(RoutineEventsService).streamChanged({ workspaceId: ws, nodeId: randomUUID(), rootId: team.rootId, kind: 'create', nodeKind: 'file', path, version: 1, by });
  };
  /** Closes the windows that are open: the changes in each are one start. */
  const windowsClose = async () => {
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    await t.app.get(RoutineSchedulerService).tick(new Date(Date.now() + 5 * 60_000));
  };
  /** Runs of a routine, put in as they would be: `cents` null is a model without a price. */
  const pastRuns = (routine: Json, count: number, run: { cents: number | null; at?: string; parent?: string; by?: Person; chatId?: string | null }) =>
    t.db.query(
      `INSERT INTO runs (workspace_id, kind, chat_id, started_by, agent, model, status, budget, usage, instruction, created_at, started_at, finished_at, ended_hook_at, routine_id, parent_run_id, root_run_id, depth)
       SELECT $1, 'chat', $2, $3, '{"id":"otterflo","name":"Otterflo"}', '{"provider":"openai","id":"gpt-5.5"}', 'finished', '{"maxCostCents":null,"maxMinutes":null}', $4, 'x', at, at, at, at, $5, $6::uuid, $6::uuid, CASE WHEN $6::uuid IS NULL THEN 0 ELSE 1 END
       FROM generate_series(1, $7::int) n, LATERAL (SELECT ${run.at ?? 'now()'} AS at) moment`,
      [ws, run.chatId === undefined ? routine.action.chatId : run.chatId, (run.by ?? casey).userId, JSON.stringify(usage(run.cents)), routine.id, run.parent ?? null, count],
    );
  /** An account of a person's, or of the workspace's that these teams use. */
  const account = async (provider: string, handle: string, owner: Person | null, teams: Json[] = []) => {
    const { rows } = await t.db.query(
      `INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, owner_user_id, handle, name) VALUES (gen_random_uuid(), $1, $2, 'direct', $3, $4, $5, $6) RETURNING id`,
      [ws, provider, owner ? 'person' : 'workspace', owner?.userId ?? null, handle, `${handle} ${provider}`],
    );
    for (const team of teams) await t.db.query(`INSERT INTO plugin_account_access (account_id, team_id) VALUES ($1, $2)`, [rows[0].id, team.id]);
    return rows[0].id as string;
  };
  /** A line in the actions log of what a run did with an account. */
  const did = (routine: Json, runId: string, accountId: string, call: { provider: string; handle: string; summary: string; writes?: boolean; outcome?: string; by?: Person }) =>
    t.db.query(
      `INSERT INTO plugin_calls (workspace_id, account_id, account_handle, provider, run_id, routine_id, user_id, agent, api, ability, writes, summary, outcome, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '{"id":"otterflo","name":"Otterflo"}', $8, 'send', $9, $10, $11, clock_timestamp())`,
      [ws, accountId, call.handle, call.provider, runId, routine.id, (call.by ?? casey).userId, `${call.provider}.messages.send`, call.writes ?? true, call.summary, call.outcome ?? 'ran'],
    );

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0', GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    casey = await join(await t.signUp('Casey Reed'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    for (const person of [casey, sam]) await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: person.userId }).expect(204);
    work = new AgentWork(t, ws, alex);
    await work.start([]);
  });
  afterAll(async () => {
    await work?.stop();
    await t?.close();
  });

  describe('its last run', () => {
    let routine: Json;
    let runId: string;

    it('is nothing before the first, and has no end and no words while it goes', async () => {
      routine = await made({ agent: { id: 'opencode' } });
      expect(routine).toMatchObject({ lastRun: null, lastFiring: null, month: { runs: 0, costCents: 0 } });
      const firing = await runNow(routine.id);
      runId = firing.run.id;
      const waiting = { id: runId, status: 'queued', taskId: null, startedAt: null, finishedAt: null, costCents: null, error: null, canRead: true };
      expect(firing).toMatchObject({ status: 'started', run: waiting, wrote: null });
      expect((await get(routine.id)).lastRun).toEqual({ firingId: firing.id, at: firing.createdAt, status: 'queued', finishedAt: null, run: waiting, wrote: null });
    });

    it('tells its owner what it wrote, changed, sent and cost, with the agents it started', async () => {
      await work.save(runId, '/Marketing/Digest.md', 'one\ntwo\nthree\n');
      await work.save(runId, '/Marketing/Notes.md', 'one\n');
      const [slack, support] = [await account('slack', '@casey', casey), await account('gmail', 'support@acme.example', null, [marketing])];
      await did(routine, runId, slack, { provider: 'slack', handle: '@casey', summary: 'Read #bugs', writes: false });
      await did(routine, runId, slack, { provider: 'slack', handle: '@casey', summary: 'Post in #bugs', outcome: 'denied' });
      await did(routine, runId, slack, { provider: 'slack', handle: '@casey', summary: 'Post in #bugs' });
      await did(routine, runId, support, { provider: 'gmail', handle: 'support@acme.example', summary: 'Send an email to dana@acme.example', outcome: 'allowed' });
      await pastRuns(routine, 2, { cents: 2.5, parent: runId });
      await end(runId, {
        summary: '## Twelve new bugs, **two** of them [urgent](/Marketing/Digest.md)\n\nThe rest can wait.',
        costCents: 7,
        changedFiles: ['/Marketing/Digest.md', '/Marketing/Notes.md'],
      });

      const { lastRun, lastFiring } = await get(routine.id);
      expect(lastRun).toEqual({
        firingId: lastFiring.id,
        at: lastFiring.at,
        status: 'finished',
        finishedAt: time,
        run: { id: runId, status: 'finished', taskId: null, startedAt: time, finishedAt: lastRun.finishedAt, costCents: 12, error: null, canRead: true },
        wrote: {
          line: 'Twelve new bugs, two of them urgent',
          files: 2,
          added: 4,
          removed: 0,
          sent: [
            { provider: 'slack', handle: '@casey', summary: 'Post in #bugs' },
            { provider: 'gmail', handle: 'support@acme.example', summary: 'Send an email to dana@acme.example' },
          ],
        },
      });
      // The list and the firings say the same.
      expect((await listed(routine.id)).lastRun).toEqual(lastRun);
      const [firing] = await firings(routine.id);
      expect(firing).toMatchObject({ id: lastRun.firingId, run: lastRun.run, wrote: lastRun.wrote });
      expect((await casey.agent.get(`/v1/routines/${routine.id}/firings/${firing!.id}`).expect(200)).body).toEqual(firing);
    });

    it('tells the others who see the routine only when it went and how it ended, and what they could open anyway', async () => {
      const theirs = async (person: Person) => (await get(routine.id, person)).lastRun as Json;
      const mine = await theirs(casey);
      const changed = { files: 2, added: 4, removed: 0 };
      const support = { provider: 'gmail', handle: 'support@acme.example', summary: 'Send an email to dana@acme.example' };
      // Its cost is for the workspace's owners and admins; the chat is Casey's alone, theirs too.
      for (const person of [alex, dana]) {
        expect(await theirs(person)).toEqual({ ...mine, run: { ...mine.run, canRead: false }, wrote: { line: null, ...changed, sent: [support] } });
      }
      expect(await theirs(sam)).toEqual({ ...mine, run: { ...mine.run, canRead: false, costCents: null }, wrote: { line: null, ...changed, sent: [support] } });
      for (const person of [alex, sam]) {
        const text = JSON.stringify([await get(routine.id, person), await listed(routine.id, person), await firings(routine.id, person)]);
        for (const word of ['Twelve', 'urgent', '@casey', '#bugs']) expect(text).not.toContain(word);
      }
    });

    it('tells a reader of its chat too, for as long as they read it', async () => {
      const seen = async () => (await get(routine.id, sam)).lastRun as Json;
      await share(routine.action.chatId, [sam]);
      expect(await seen()).toMatchObject({ run: { costCents: 12, canRead: true }, wrote: { line: 'Twelve new bugs, two of them urgent' } });
      await casey.agent.delete(`/v1/chats/${routine.action.chatId}/members/${sam.userId}`).expect(204);
      expect(await seen()).toMatchObject({ run: { costCents: null, canRead: false }, wrote: { line: null } });
    });

    it('hides the words of a run that drew on something its reader can’t open, as the run itself does', async () => {
      const margins = await made({ name: 'Margins' }, alex);
      const diary = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Diary' }).expect(201)).body.id as string;
      const own = await account('notion', 'Alex’s notes', alex);
      await share(margins.action.chatId, [sam], alex);
      const went = async (event?: [string, Json]) => {
        const { run } = await runNow(margins.id, alex);
        await start(run.id);
        if (event) await emit(run.id, ...event);
        await end(run.id, { summary: 'Margins are up.', costCents: 2 });
        expect((await get(margins.id, alex)).lastRun).toMatchObject({ run: { id: run.id, canRead: true }, wrote: { line: 'Margins are up.' } });
        const { lastRun } = await get(margins.id, sam);
        // Sam reads the chat, so the run is theirs to open, and what it cost.
        expect(lastRun).toMatchObject({ run: { id: run.id, canRead: true, costCents: 2 } });
        return { line: lastRun.wrote.line, summary: (await sam.agent.get(`/v1/runs/${run.id}`).expect(200)).body.summary };
      };
      expect(await went()).toEqual({ line: 'Margins are up.', summary: 'Margins are up.' });
      expect(await went(['step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read Salaries.csv', input: { path: '/Finance/Salaries.csv' } }])).toEqual({ line: null, summary: null });
      expect(await went(['plugin.used', { accounts: [own] }])).toEqual({ line: null, summary: null });
      // Its messages hide after it recalled a chat Sam can't read, and so does its line.
      expect((await went(['recall.used', { roots: [], chats: [diary] }])).line).toBeNull();
      expect((await went(['step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read Digest.md', input: { path: '/Marketing/Digest.md' } }])).line).toBe('Margins are up.');
    });

    it('counts only the files a person can open now', async () => {
      const mixed = await made({ name: 'Margins', agent: { id: 'opencode' } }, alex);
      const firing = await runNow(mixed.id, alex);
      await work.save(firing.run.id, '/Marketing/Margins.md', 'one\ntwo\n');
      await work.save(firing.run.id, '/Finance/Salaries.csv', 'a\nb\nc\n');
      await end(firing.run.id, { summary: 'Margins are up.', changedFiles: ['/Finance/Salaries.csv', '/Marketing/Margins.md'] });
      const counts = async (person: Person) => (({ files, added, removed }) => ({ files, added, removed }))((await get(mixed.id, person)).lastRun.wrote);
      await eventually(async () => ((await counts(alex)).files === 2 ? true : undefined));
      expect(await counts(alex)).toEqual({ files: 2, added: 5, removed: 0 });
      expect(await counts(sam)).toEqual({ files: 1, added: 2, removed: 0 });
      // Never counted: how many isn't known, but only where there are some to see.
      await t.db.query(`UPDATE runs SET file_changes = NULL, finished_at = now() - interval '11 minutes' WHERE id = $1`, [firing.run.id]);
      expect(await counts(sam)).toEqual({ files: null, added: null, removed: null });
      await t.db.query(`UPDATE runs SET changed_files = '["/Finance/Salaries.csv"]' WHERE id = $1`, [firing.run.id]);
      expect(await counts(sam)).toEqual({ files: 0, added: null, removed: null });
    });

    it('stays the last one that ran when a later start was skipped or never came to a run', async () => {
      const before = (await get(routine.id)).lastRun;
      for (const [status, reason] of [
        ['skipped', 'daily_limit'],
        ['failed_to_start', null],
      ]) {
        await t.db.query(`INSERT INTO routine_firings (routine_id, workspace_id, trigger_kind, received_at, status, reason, created_at) VALUES ($1, $2, 'schedule', now(), $3, $4, clock_timestamp())`, [routine.id, ws, status, reason]);
        const now = await get(routine.id);
        expect(now.lastFiring).toMatchObject({ status, reason, runId: null });
        expect(now.lastRun).toEqual(before);
      }
      expect((await firings(routine.id)).slice(0, 2).map((firing) => [firing.run, firing.wrote])).toEqual([
        [null, null],
        [null, null],
      ]);
    });

    it('says nothing for an agent that said nothing, and why it failed to who may read it', async () => {
      await ran(routine.id, { summary: 'Done.', costCents: 1 });
      expect((await get(routine.id)).lastRun.wrote).toEqual({ line: null, files: 0, added: null, removed: null, sent: [] });
      const failed = await ran(routine.id, { error: 'The model was unreachable.\nTry again later.' });
      expect((await get(routine.id)).lastRun).toMatchObject({ status: 'failed', run: { id: failed, error: 'The model was unreachable.' }, wrote: { line: null, files: 0 } });
      expect((await get(routine.id, sam)).lastRun).toMatchObject({ status: 'failed', run: { id: failed, error: null }, wrote: { line: null } });
      expect((await get(routine.id, dana)).lastRun.run.error).toBeNull();
      // Stopped at its own limit: no words of its agent's, and why.
      const limited = (await runNow(routine.id)).run.id as string;
      const reason = 'Stopped: the run reached its spending limit of $5.00.';
      await start(limited);
      await emit(limited, 'run.finished', { status: 'stopped', summary: reason, usage: usage(500), changedFiles: [] });
      await eventually(async () => ((await row(limited)).ended_hook_at ? true : undefined));
      expect((await get(routine.id)).lastRun).toMatchObject({ status: 'stopped', run: { id: limited, error: reason, costCents: 500 }, wrote: { line: null } });
      expect((await get(routine.id, sam)).lastRun).toMatchObject({ status: 'stopped', run: { id: limited, error: null, costCents: null }, wrote: { line: null } });
    });

    it('says what it cost once it ended, and what it was charged when its runner went away without a word', async () => {
      const cut = await made({ name: 'Cut short' });
      const { run } = await runNow(cut.id);
      await start(run.id);
      // As its runner reports it while it works.
      expect((await t.db.query(`UPDATE run_spend SET spent_cents = 40 WHERE run_id = $1`, [run.id])).rowCount).toBe(1);
      expect(await get(cut.id)).toMatchObject({ lastRun: { run: { id: run.id, status: 'running', costCents: null } }, month: { runs: 1, costCents: 40 } });
      await emit(run.id, 'run.failed', { error: 'The runner stopped answering.' });
      await eventually(async () => ((await row(run.id)).ended_hook_at ? true : undefined));
      expect((await row(run.id)).usage.costCents).toBe(0);
      expect(await get(cut.id)).toMatchObject({ lastRun: { run: { id: run.id, status: 'failed', costCents: 40 } }, month: { runs: 1, costCents: 40 } });
      expect((await firings(cut.id))[0]!.run.costCents).toBe(40);
    });

    it('has no words for anyone once its chat is deleted, and keeps how it went', async () => {
      const deleted = await made({ name: 'Short lived' });
      const run = await ran(deleted.id, { summary: 'All quiet.', costCents: 3 });
      expect((await get(deleted.id)).lastRun.wrote.line).toBe('All quiet.');
      await casey.agent.delete(`/v1/chats/${deleted.action.chatId}`).expect(204);
      await casey.agent.get(`/v1/runs/${run}`).expect(404);
      expect((await get(deleted.id)).lastRun).toMatchObject({ status: 'finished', finishedAt: time, run: { canRead: false, costCents: 3 }, wrote: { line: null } });
      // Its row gone for good, the firing still knows how it ended.
      await t.db.query(`DELETE FROM runs WHERE id = $1`, [run]);
      expect((await get(deleted.id)).lastRun).toEqual({
        firingId: expect.any(String),
        at: time,
        status: 'finished',
        finishedAt: null,
        run: { id: run, status: 'finished', taskId: null, startedAt: null, finishedAt: null, costCents: null, error: null, canRead: false },
        wrote: null,
      });
    });

    it('of a routine taken over stays with who could read it, and its cost goes to the new owner', async () => {
      const handed = await made({ name: 'Handed over' });
      await ran(handed.id, { summary: 'Mine to read.', costCents: 4 });
      await dana.agent.post(`/v1/routines/${handed.id}/take-over`).expect(200);
      expect((await get(handed.id)).lastRun).toMatchObject({ run: { costCents: 4, canRead: true }, wrote: { line: 'Mine to read.' } });
      expect((await get(handed.id, dana)).lastRun).toMatchObject({ run: { costCents: 4, canRead: false }, wrote: { line: null } });
    });
  });

  describe('of a routine that makes tasks', () => {
    it('follows the task: who sees it reads its run and what it cost', async () => {
      const routine = await made({ name: 'Bug report', action: { kind: 'task', title: 'Bug report {{date}}' } });
      const run = await ran(routine.id, { summary: 'Twelve bugs.', costCents: 9 });
      const { task_id: taskId } = await row(run);
      for (const person of [casey, sam, dana]) {
        expect(await get(routine.id, person)).toMatchObject({ lastRun: { run: { taskId, costCents: 9, canRead: true }, wrote: { line: 'Twelve bugs.' } }, month: { runs: 1, costCents: 9 } });
      }
    });

    it('that moved: what it did in a folder a person can’t open stays there', async () => {
      const routine = await made({ name: 'Margin report', folder: { teamId: finance.id }, action: { kind: 'task', title: 'Margins {{date}}' } }, alex);
      const before = await ran(routine.id, { summary: 'Margins are down.', costCents: 9 }, alex);
      await sam.agent.get(`/v1/routines/${routine.id}`).expect(404);
      await alex.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: marketing.id } }).expect(200);
      const { task_id: taskId } = await row(before);
      expect(await get(routine.id, alex)).toMatchObject({ lastRun: { run: { taskId, costCents: 9, canRead: true }, wrote: { line: 'Margins are down.' } }, month: { runs: 1, costCents: 9 } });
      expect(await get(routine.id, sam)).toMatchObject({
        lastRun: { status: 'finished', finishedAt: time, run: { id: before, taskId: null, costCents: null, error: null, canRead: false }, wrote: { line: null, files: 0 } },
        month: { runs: 1, costCents: null },
      });
      expect(JSON.stringify([await get(routine.id, sam), await firings(routine.id, sam)])).not.toMatch(/FIN-|down|Finance/);
      // The next one is made in Marketing: theirs to read, though the month still has one that isn't.
      const after = await ran(routine.id, { summary: 'Margins are up.', costCents: 4 }, alex);
      expect(await get(routine.id, sam)).toMatchObject({ lastRun: { run: { id: after, taskId: (await row(after)).task_id, costCents: 4, canRead: true }, wrote: { line: 'Margins are up.' } }, month: { runs: 2, costCents: null } });
      expect((await firings(routine.id, sam)).map((firing) => [firing.run.id, firing.run.taskId === null, firing.wrote.line])).toEqual([
        [after, false, 'Margins are up.'],
        [before, true, null],
      ]);
    });

    it('that moved: what fired it in a folder a person can’t open stays there too', async () => {
      const moves = (routine: Json) => alex.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: marketing.id } }).expect(200);
      const rename = (name: string) => alex.agent.patch(`/v1/workspaces/${ws}/teams/${finance.id}`).send({ name }).expect(200);
      const hears = { folder: { teamId: finance.id }, triggers: [{ kind: 'event', on: ['file.created'] }] };
      const task = { action: { kind: 'task', title: 'Check {{date}}' } };
      const both = [await made({ name: 'Invoice check', ...hears, ...task }, alex), await made({ name: 'Invoice news', ...hears }, alex)];
      const [checks, tells] = both as [Json, Json];
      await saved(finance, '/Finance/invoices/kestrel.pdf');
      await windowsClose();
      for (const routine of both) {
        const [first] = await firings(routine.id, alex);
        expect(first).toMatchObject({ status: 'started', summary: '1 change in /Finance', total: 1, changes: [{ path: '/Finance/invoices/kestrel.pdf' }] });
        await end(first!.run.id);
      }

      // Another change, and they move before it starts them. The one that posts in its owner's chat hears of it there; everyone in Marketing would read the other's task.
      await saved(finance, '/Finance/invoices/heron.pdf');
      for (const routine of both) await moves(routine);
      await windowsClose();
      const heron = { total: 1, changes: [{ path: '/Finance/invoices/heron.pdf' }] };
      expect((await firings(tells.id, alex))[0]).toMatchObject({ status: 'started', ...heron });
      expect((await firings(checks.id, alex))[0]).toMatchObject({ status: 'skipped', reason: 'lost_access', error: 'What changed is in the folder it was in before.', run: null, ...heron });
      expect((await t.db.query(`SELECT 1 FROM runs WHERE routine_id = $1`, [checks.id])).rowCount).toBe(1);

      const samSeesNothingOfIt = async () => {
        for (const routine of both) {
          const list = await firings(routine.id, sam);
          const seen = [...list, (await sam.agent.get(`/v1/routines/${routine.id}/firings/${list[1]!.id}`).expect(200)).body as Json];
          expect(seen).toHaveLength(3);
          for (const firing of seen) expect(firing).toMatchObject({ summary: 'Changes', changes: null, total: null, error: null });
          expect(JSON.stringify(seen)).not.toMatch(/Finance|FIN-|kestrel|heron/i);
        }
      };
      await samSeesNothingOfIt();
      // Whatever the folder is called by now.
      await rename('Ledger');
      await samSeesNothingOfIt();
      await rename('Finance');
      // From before moves were on record, and the folder of a change: its own path tells whose it is.
      const ids = both.map((routine) => routine.id);
      await t.db.query(`DELETE FROM routine_versions WHERE routine_id = ANY($1)`, [ids]);
      await t.db.query(`UPDATE routine_firings SET changes = (SELECT jsonb_agg(change - 'rootId') FROM jsonb_array_elements(changes) change) WHERE routine_id = ANY($1)`, [ids]);
      await samSeesNothingOfIt();
    });

    it('that moved with changes in both folders on their way: tells its task of those in the folder it is in now', async () => {
      const routine = await made({ name: 'New files', folder: { teamId: finance.id }, action: { kind: 'task', title: 'Check {{date}}' }, triggers: [{ kind: 'event', on: ['file.created'] }] }, alex);
      await saved(finance, '/Finance/invoices/plover.pdf');
      await alex.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: marketing.id } }).expect(200);
      await saved(marketing, '/Marketing/prices.csv');
      await windowsClose();
      const [firing] = await firings(routine.id, alex);
      expect(firing).toMatchObject({ status: 'started', total: 2, changes: [{ path: '/Finance/invoices/plover.pdf' }, { path: '/Marketing/prices.csv' }] });
      const { instruction } = await row(firing!.run.id);
      expect(instruction).toContain('"path": "/Marketing/prices.csv"');
      expect(instruction).toContain('"total": 1');
      expect(instruction).not.toMatch(/Finance|plover|rootId/);
    });

    it('with lanes takes the worst of them and the last end, without a run or words of its own', async () => {
      const routine = await made(
        {
          name: 'Client report',
          agent: { id: 'opencode' },
          lanes: [
            { name: 'Marketing', folder: { teamId: marketing.id } },
            { name: 'Finance', folder: { teamId: finance.id } },
          ],
        },
        alex,
      );
      const firing = await runNow(routine.id, alex);
      const runs = async () => (await t.db.query(`SELECT run_id FROM routine_results WHERE firing_id = $1 ORDER BY position`, [firing.id])).rows.map((each) => each.run_id as string);
      await eventually(async () => ((await runs()).every(Boolean) ? true : undefined));
      const [first, second] = (await runs()) as [string, string];
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ firingId: firing.id, status: 'queued', finishedAt: null, run: null, wrote: null });
      await start(first);
      await end(first, { error: 'The model was unreachable.' });
      // One lane still goes: no end yet, and the failure is what counts.
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ status: 'failed', finishedAt: null });
      await start(second);
      await end(second, { summary: 'Margins are up.', costCents: 5 });
      const ended = (await row(second)).finished_at.toISOString();
      for (const person of [alex, sam]) {
        expect((await get(routine.id, person)).lastRun).toEqual({ firingId: firing.id, at: firing.createdAt, status: 'failed', finishedAt: ended, run: null, wrote: null });
      }
      // A lane works in a folder Sam can't open: its cost is for its owner, and owners and admins.
      expect((await get(routine.id, dana)).month).toEqual({ runs: 2, costCents: 5 });
      expect((await get(routine.id, sam)).month).toEqual({ runs: 2, costCents: null });

      // A start whose every lane was skipped isn't its last run.
      const { rows } = await t.db.query(
        `INSERT INTO routine_firings (routine_id, workspace_id, trigger_kind, received_at, status, created_at) VALUES ($1, $2, 'schedule', now(), 'started', clock_timestamp()) RETURNING id`,
        [routine.id, ws],
      );
      await t.db.query(`INSERT INTO routine_results (routine_id, firing_id, workspace_id, lane_id, lane_name, position, status, reason) VALUES ($1, $2, $3, 'l1', 'Marketing', 0, 'skipped', 'still_running'), ($1, $2, $3, 'l2', 'Finance', 1, 'skipped', 'still_running')`, [
        routine.id,
        rows[0].id,
        ws,
      ]);
      const later = await get(routine.id, alex);
      expect(later.lastFiring.id).toBe(rows[0].id);
      expect(later.lastRun.firingId).toBe(firing.id);
    });
  });

  describe('of a run that was moved to another place', () => {
    const model = { provider: 'openai-compatible', id: 'local-model' };
    const boxes: string[] = [];
    const move = async (runId: string, where: string) => (await alex.agent.post(`/v1/runs/${runId}/move`).send({ where }).expect(201)).body.id as string;
    /** The place a run left ends it there, in its own time. */
    const left = async (runId: string, costCents = 0) => {
      await end(runId, { summary: 'Stopped before it finished.', costCents });
      expect(await row(runId)).toMatchObject({ status: 'stopped', finished_at: expect.any(Date) });
    };

    beforeAll(async () => {
      const { RunMovesService } = await import('../src/run-locations/moves/services/run-moves.service.js');
      t.app.get(RunMovesService).pushWaitMs = 0;
      for (const name of ['Build box', 'Spare box']) {
        const box = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name }).expect(201)).body as Json;
        const beat = await fetch(`${t.url}/v1/runner/heartbeat`, {
          method: 'POST',
          headers: { authorization: `Bearer ${box.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ version: '0.4.0', agents: ['opencode'], models: ['openai-compatible'], sandbox: true, sources: [], runs: [] }),
        });
        expect(beat.status).toBe(200);
        boxes.push(`runner:${box.id}`);
      }
    });

    it('is the run that carries it on, counted once', async () => {
      const routine = await made({ name: 'On the build box', agent: { id: 'opencode', model, where: boxes[0] } }, alex);
      const firing = await runNow(routine.id, alex);
      const first = firing.run.id as string;
      await start(first);
      const second = await move(first, boxes[1]!);
      await left(first, 2);
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ firingId: firing.id, status: 'queued', finishedAt: null, run: { id: second, status: 'queued', costCents: null }, wrote: null });
      await start(second);
      // And on from there, before the place it left says it is over.
      const third = await move(second, 'cloud');
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ status: 'queued', run: { id: third } });
      await left(second, 1);
      await start(third);
      await end(third, { summary: 'Twelve bugs.', costCents: 5 });

      const { lastRun, month } = await get(routine.id, alex);
      expect(lastRun).toMatchObject({ firingId: firing.id, status: 'finished', finishedAt: time, run: { id: third, status: 'finished', costCents: 8, canRead: true }, wrote: { line: 'Twelve bugs.' } });
      expect((await firings(routine.id, alex)).map((one) => [one.run.id, one.run.status, one.wrote.line])).toEqual([[third, 'finished', 'Twelve bugs.']]);
      // Each part cost something, and it was one run.
      expect(month).toEqual({ runs: 1, costCents: 8 });
      // Sam reads none of its parts.
      expect((await get(routine.id, sam)).lastRun).toMatchObject({ status: 'finished', run: { id: third, costCents: null, canRead: false }, wrote: { line: null } });
    });

    it('goes for a lane too', async () => {
      const lanes = [
        { name: 'Marketing', folder: { teamId: marketing.id } },
        { name: 'Finance', folder: { teamId: finance.id } },
      ];
      const routine = await made({ name: 'Report from the build box', agent: { id: 'opencode', model, where: boxes[0] }, lanes }, alex);
      const firing = await runNow(routine.id, alex);
      const runs = async () => (await t.db.query(`SELECT run_id FROM routine_results WHERE firing_id = $1 ORDER BY position`, [firing.id])).rows.map((each) => each.run_id as string);
      await eventually(async () => ((await runs()).every(Boolean) ? true : undefined));
      const [one, two] = (await runs()) as [string, string];
      for (const runId of [one, two]) await start(runId);
      const moved = await move(one, 'cloud');
      await left(one);
      await end(two, { summary: 'Fine.' });
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ status: 'queued', finishedAt: null, run: null, wrote: null });
      await start(moved);
      await end(moved, { summary: 'Fine too.' });
      expect((await get(routine.id, alex)).lastRun).toMatchObject({ firingId: firing.id, status: 'finished', finishedAt: (await row(moved)).finished_at.toISOString() });
    });
  });

  describe('its month', () => {
    it('adds up every run since the month began, their agents included, for who may see its cost', async () => {
      const routine = await made({ name: 'Busy one' });
      await pastRuns(routine, 60, { cents: 1.25 });
      const lead = (await t.db.query(`SELECT id FROM runs WHERE routine_id = $1 LIMIT 1`, [routine.id])).rows[0].id as string;
      await pastRuns(routine, 5, { cents: 2, parent: lead });
      await pastRuns(routine, 7, { cents: 100, at: `date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '1 second'` });
      await pastRuns(routine, 1, { cents: 10, at: `date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'` });
      for (const person of [casey, alex, dana]) expect((await get(routine.id, person)).month).toEqual({ runs: 61, costCents: 95 });
      // Sam sees how often it ran, as runsToday and the firings say, not what it cost.
      expect((await get(routine.id, sam)).month).toEqual({ runs: 61, costCents: null });
      await share(routine.action.chatId, [sam]);
      expect((await get(routine.id, sam)).month).toEqual({ runs: 61, costCents: 95 });
      // One of them in a chat Sam can't read: the sum would say what it cost.
      const other = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Before' }).expect(201)).body.id as string;
      await pastRuns(routine, 1, { cents: 1, chatId: other });
      expect((await get(routine.id, sam)).month).toEqual({ runs: 62, costCents: null });
      expect((await get(routine.id)).month).toEqual({ runs: 62, costCents: 96 });
      // Every answer about one routine has it, a list doesn't.
      expect((await listed(routine.id)).month).toBeNull();
      for (const action of ['pause', 'resume']) expect((await casey.agent.post(`/v1/routines/${routine.id}/${action}`).expect(200)).body.month).toEqual({ runs: 62, costCents: 96 });
      expect((await casey.agent.patch(`/v1/routines/${routine.id}`).send({ description: 'Often.' }).expect(200)).body.month).toEqual({ runs: 62, costCents: 96 });
    });

    it('has no cost when one of its runs has no price', async () => {
      const routine = await made({ name: 'Local model' });
      await pastRuns(routine, 2, { cents: 3 });
      expect((await get(routine.id)).month).toEqual({ runs: 2, costCents: 6 });
      await pastRuns(routine, 1, { cents: null });
      expect((await get(routine.id)).month).toEqual({ runs: 3, costCents: null });
      const run = await ran(routine.id, { summary: 'Free.', costCents: null });
      expect((await get(routine.id)).lastRun.run).toMatchObject({ id: run, costCents: null });
    });
  });

  it('shows a key what its person may see, in its workspace', async () => {
    const routine = await made({ name: 'Read by a key' });
    await ran(routine.id, { summary: 'For Casey.', costCents: 2 });
    const read = async (person: Person) => {
      const { key } = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Reader' }).expect(201)).body;
      return (await fetch(`${t.url}/v1/routines/${routine.id}`, { headers: { authorization: `Bearer ${key}` } }).then((res) => res.json())) as Json;
    };
    expect(await read(casey)).toMatchObject({ month: { runs: 1, costCents: 2 }, lastRun: { wrote: { line: 'For Casey.' } } });
    expect(await read(sam)).toMatchObject({ month: { runs: 1, costCents: null }, lastRun: { run: { canRead: false, costCents: null }, wrote: { line: null } } });
  });
});
