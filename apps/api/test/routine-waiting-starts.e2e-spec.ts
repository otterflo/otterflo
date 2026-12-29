// A start that waits for its routine's chat, end to end (contracts/routines.md, "A start that waits
// for its chat"), with the test playing the runner and driving the scheduler with tick(now): one that
// finds a person talking in the chat starts once the chat is free, within the hour, exactly once,
// however many servers look and wherever one stopped.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const MINUTE = 60_000;

describe('a start that waits for its chat (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person; // workspace owner, owns the routines
  let casey: Person; // member, in Marketing
  let marketing: Json;
  let tick: (now?: Date) => Promise<{ firings: string[] }>;
  let firingService: { start(id: string, now?: Date): Promise<Json | null>; startWaiting(id: string, now?: Date): Promise<Json | null> };

  const made = async (body: Json = {}, person: Person = alex) => {
    const res = await person.agent
      .post(`/v1/workspaces/${ws}/routines`)
      .send({ name: 'Weekly bug digest', folder: { teamId: marketing.id }, instruction: 'Write the digest.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }], ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Json;
  };
  const get = async (id: string, person: Person = alex) => (await person.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const firings = async (id: string, person: Person = alex) => (await person.agent.get(`/v1/routines/${id}/firings`).expect(200)).body as Json[];
  const runNow = (id: string, person: Person = alex) => person.agent.post(`/v1/routines/${id}/run`);
  /** The runs the routine's firings started. */
  const runsOf = async (id: string) => (await t.db.query(`SELECT id, firing_id, status FROM runs WHERE routine_id = $1 ORDER BY created_at`, [id])).rows as Json[];
  /** A message in the routine's chat, of its owner's: answers its run, which goes until `end`. */
  const talk = async (routine: Json, person: Person = alex) =>
    (await person.agent.post(`/v1/chats/${routine.action.chatId}/messages`).send({ content: 'What about the payment bugs?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const end = async (runId: string) => {
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.finished', 'data', JSON.stringify({ status: 'finished', summary: 'Two of them.', usage: ZERO, changedFiles: [] }));
    await eventually(async () => ((await t.db.query(`SELECT ended_hook_at FROM runs WHERE id = $1`, [runId])).rows[0]?.ended_hook_at ? true : undefined));
  };
  /** A routine with someone talking in its chat, and a start of it that waits. */
  const waiting = async (body: Json = {}, person: Person = alex) => {
    const routine = await made(body, person);
    const talking = await talk(routine, person);
    const firing = (await runNow(routine.id, person).expect(409)).body.error.details.firing as Json;
    expect(firing).toMatchObject({ status: 'skipped', reason: 'still_running', error: 'Its chat was busy', retryUntil: expect.any(String) });
    return { routine, talking, firing };
  };
  const plainSkip = { status: 'skipped', reason: 'still_running', error: 'Its chat was busy', retryUntil: null, run: null };

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    await t.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "state" = 'active'`);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await t.signUp('Casey Reed');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    const { RoutineFiringService } = await import('../src/routines/services/routine-firing.service.js');
    const scheduler = t.app.get(RoutineSchedulerService);
    tick = (now) => scheduler.tick(now);
    firingService = t.app.get(RoutineFiringService) as never;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('says so to Run now, waits while the chat is busy, and starts once when it is free', async () => {
    const routine = await made();
    const talking = await talk(routine);
    const before = Date.now();
    const busy = (await runNow(routine.id).expect(409)).body.error;
    expect(busy).toMatchObject({ code: 'conflict', message: 'Its chat is busy. This run starts by itself when the chat is free, within the hour.', details: { reason: 'still_running' } });
    const { firing } = busy.details;
    expect(firing).toMatchObject({ status: 'skipped', reason: 'still_running', error: 'Its chat was busy', run: null, wrote: null });
    expect(new Date(firing.retryUntil).getTime()).toBeGreaterThanOrEqual(before + 60 * MINUTE - 1000);
    expect(new Date(firing.retryUntil).getTime()).toBeLessThanOrEqual(Date.now() + 60 * MINUTE + 1000);
    expect((await get(routine.id, casey)).lastFiring).toMatchObject({ id: firing.id, status: 'skipped', retryUntil: firing.retryUntil });

    await tick();
    expect(await runsOf(routine.id)).toEqual([]);
    expect((await firings(routine.id))[0]).toMatchObject({ id: firing.id, retryUntil: firing.retryUntil });

    await end(talking);
    await tick();
    const [run] = await runsOf(routine.id);
    expect(run).toMatchObject({ firing_id: firing.id, status: 'queued' });
    expect(await firings(routine.id)).toMatchObject([{ id: firing.id, status: 'started', reason: null, error: null, retryUntil: null, run: { id: run!.id } }]);
    // The routine's message came after the conversation it waited for.
    const messages = (await alex.agent.get(`/v1/chats/${routine.action.chatId}/messages`).expect(200)).body.items ?? (await alex.agent.get(`/v1/chats/${routine.action.chatId}/messages`).expect(200)).body;
    expect((messages as Json[]).filter((message) => message.role === 'user').map((message) => message.runId)).toEqual([talking, run!.id]);

    await tick();
    await end(run!.id as string);
    await tick();
    expect(await runsOf(routine.id)).toHaveLength(1);
    expect((await get(routine.id)).lastRun).toMatchObject({ firingId: firing.id, status: 'finished' });
  });

  it('does the same for a slot of its schedule and for a webhook, which hears of it', async () => {
    const routine = await made({ triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }, { kind: 'webhook' }] });
    const slot = new Date(routine.nextRunAt);
    const talking = await talk(routine);
    await tick(new Date(slot.getTime() + 5_000));
    const [firing] = await firings(routine.id);
    expect(firing).toMatchObject({ trigger: { kind: 'schedule' }, scheduledFor: slot.toISOString(), status: 'skipped', error: 'Its chat was busy' });
    expect(firing!.retryUntil).toBe(new Date(slot.getTime() + 5_000 + 60 * MINUTE).toISOString());

    const { signatureHeader } = await import('../src/routines/lib/signature.js');
    const body = Buffer.from('{"name":"Ben Example"}');
    const hook = routine.triggers.find((trigger: Json) => trigger.kind === 'webhook');
    const heard = await fetch(`${t.url}/v1/hooks/${hook.hookId}`, { method: 'POST', headers: { 'content-type': 'application/json', 'otterflo-signature': signatureHeader(routine.webhookSecret, body, new Date()) }, body });
    expect(heard.status).toBe(202);
    const accepted = (await heard.json()) as Json;
    expect(accepted).toEqual({ firingId: expect.any(String), status: 'skipped', reason: 'still_running', retryUntil: expect.any(String) });

    // The webhook's is the newer one: it starts, the slot stays skipped.
    await end(talking);
    await tick();
    expect(await firings(routine.id)).toMatchObject([
      { id: accepted.firingId, status: 'started', retryUntil: null },
      { id: firing!.id, ...plainSkip },
    ]);
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it("doesn't wait for its own run: that stays a skip", async () => {
    const routine = await made();
    const first = (await runNow(routine.id).expect(202)).body as Json;
    const busy = (await runNow(routine.id).expect(409)).body.error;
    expect(busy).toMatchObject({ message: 'This routine is still working on its last run. Wait for it to finish, or stop it.', details: { firing: { reason: 'still_running', error: null, retryUntil: null } } });
    await end(first.run.id);
    await tick();
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it('starts once with two servers at once', async () => {
    const { routine, talking, firing } = await waiting();
    await end(talking);
    const now = new Date();
    await Promise.all([tick(now), tick(now), firingService.startWaiting(firing.id, now), firingService.startWaiting(firing.id, now), firingService.start(firing.id, now)]);
    const runs = await runsOf(routine.id);
    expect(runs).toHaveLength(1);
    expect(await firings(routine.id)).toMatchObject([{ id: firing.id, status: 'started', run: { id: runs[0]!.id } }]);
  });

  it('keeps the run a server made before it stopped in the middle', async () => {
    const { routine, talking, firing } = await waiting();
    await end(talking);
    await tick();
    const [run] = await runsOf(routine.id);
    // The run was saved, and its firing not yet: as it was, still waiting.
    const stopped = () => t.db.query(`UPDATE routine_firings SET status = 'skipped', reason = 'still_running', error = 'Its chat was busy', run_id = NULL, retry_until = now() + interval '50 minutes' WHERE id = $1`, [firing.id]);
    await stopped();
    await tick();
    expect(await firings(routine.id)).toMatchObject([{ id: firing.id, status: 'started', reason: null, error: null, retryUntil: null, run: { id: run!.id, status: 'queued' } }]);
    // The same once that run ended meanwhile, and even past its hour.
    await stopped();
    await end(run!.id as string);
    await tick(new Date(Date.now() + 90 * MINUTE));
    expect(await firings(routine.id)).toMatchObject([{ id: firing.id, status: 'started', retryUntil: null, run: { id: run!.id, status: 'finished' } }]);
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it('never starts once its routine was paused or deleted, or its hour is over', async () => {
    const paused = await waiting();
    await alex.agent.post(`/v1/routines/${paused.routine.id}/pause`).expect(200);
    // Waiting no more from that moment, also before the scheduler looks.
    expect((await firings(paused.routine.id))[0]).toMatchObject(plainSkip);
    expect((await get(paused.routine.id)).lastFiring).toMatchObject({ retryUntil: null });
    const deleted = await waiting();
    await alex.agent.delete(`/v1/routines/${deleted.routine.id}`).expect(204);
    const late = await waiting();
    const inTime = await waiting();
    await tick();
    for (const { talking } of [paused, deleted, late, inTime]) await end(talking);

    // Six minutes on it still waits: only firings left starting are given up after five.
    await t.db.query(`UPDATE routine_firings SET created_at = created_at - interval '6 minutes' WHERE id = ANY($1::uuid[])`, [[late.firing.id, inTime.firing.id]]);
    const hour = new Date(late.firing.retryUntil).getTime();
    await t.db.query(`UPDATE routine_firings SET retry_until = $2 WHERE id = $1`, [inTime.firing.id, new Date(hour + 30 * MINUTE)]);
    await tick(new Date(hour + 1000));
    expect((await firings(late.routine.id))[0]).toMatchObject(plainSkip);
    expect((await firings(inTime.routine.id))[0]).toMatchObject({ status: 'started', retryUntil: null });

    await alex.agent.post(`/v1/routines/${paused.routine.id}/resume`).expect(200);
    await tick();
    for (const { routine } of [paused, deleted, late]) expect(await runsOf(routine.id)).toEqual([]);
  });

  it('stays given up when its routine is on again before anyone looked', async () => {
    const { routine, talking } = await waiting();
    await alex.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
    await alex.agent.post(`/v1/routines/${routine.id}/resume`).expect(200);
    expect((await firings(routine.id))[0]).toMatchObject(plainSkip);

    // One asked for while it was paused waits on, also once the routine is on again.
    await alex.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
    const asked = (await runNow(routine.id).expect(409)).body.error.details.firing as Json;
    await alex.agent.post(`/v1/routines/${routine.id}/resume`).expect(200);
    expect((await firings(routine.id))[0]).toMatchObject({ id: asked.id, retryUntil: asked.retryUntil });
    await end(talking);
    await tick();
    expect((await runsOf(routine.id)).map((run) => run.firing_id)).toEqual([asked.id]);
  });

  it('never becomes a run of the one who takes the routine over', async () => {
    const { routine, talking } = await waiting({}, casey);
    await alex.agent.post(`/v1/routines/${routine.id}/take-over`).expect(200);
    await alex.agent.post(`/v1/routines/${routine.id}/resume`).expect(200);
    expect((await firings(routine.id))[0]).toMatchObject(plainSkip);
    await end(talking);
    await tick();
    expect(await runsOf(routine.id)).toEqual([]);
  });

  it('waits for a paused routine too when it was paused already: Run now works on one', async () => {
    const routine = await made();
    await alex.agent.post(`/v1/routines/${routine.id}/pause`).expect(200);
    const talking = await talk(routine);
    const { firing } = (await runNow(routine.id).expect(409)).body.error.details;
    expect(firing.retryUntil).not.toBeNull();
    await end(talking);
    await tick();
    expect((await firings(routine.id))[0]).toMatchObject({ id: firing.id, status: 'started' });
    expect(await get(routine.id)).toMatchObject({ state: 'paused' });
  });

  it('lets only the newest wait, whichever comes to its turn last', async () => {
    const { routine, talking, firing } = await waiting();
    const second = (await runNow(routine.id).expect(409)).body.error.details.firing as Json;
    expect(second.retryUntil).not.toBeNull();
    expect((await firings(routine.id)).map((each) => [each.id, each.retryUntil !== null])).toEqual([
      [second.id, true],
      [firing.id, false],
    ]);
    // One recorded before them that comes to its turn only now.
    const { rows } = await t.db.query(
      `INSERT INTO routine_firings (routine_id, workspace_id, trigger_kind, received_at, status, created_at) VALUES ($1, $2, 'webhook', now(), 'starting', now() - interval '1 minute') RETURNING id`,
      [routine.id, ws],
    );
    await firingService.start(rows[0].id);
    expect((await firings(routine.id)).map((each) => [each.id, each.status, each.retryUntil !== null])).toEqual([
      [second.id, 'skipped', true],
      [firing.id, 'skipped', false],
      [rows[0].id, 'skipped', false],
    ]);
    await end(talking);
    await tick();
    expect((await runsOf(routine.id)).map((run) => run.firing_id)).toEqual([second.id]);
  });

  it('is over once a newer start of the routine went ahead', async () => {
    const { routine, talking, firing } = await waiting();
    await end(talking);
    const started = (await runNow(routine.id).expect(202)).body as Json;
    expect((await firings(routine.id))[1]).toMatchObject({ id: firing.id, ...plainSkip });
    await end(started.run.id);
    await tick();
    expect((await runsOf(routine.id)).map((run) => run.firing_id)).toEqual([started.id]);
  });

  it('is over too when the server of that newer start stopped in the middle', async () => {
    const { routine, talking, firing } = await waiting();
    await end(talking);
    const { RoutineLaneRunsService } = await import('../src/routines/services/routine-lane-runs.service.js');
    // Its run is saved, and nothing after that.
    const stopped = vi.spyOn(t.app.get(RoutineLaneRunsService), 'recordKept').mockRejectedValueOnce(new Error('The server stopped'));
    await runNow(routine.id).expect(500);
    stopped.mockRestore();
    const [newer] = await runsOf(routine.id);
    expect(await firings(routine.id)).toMatchObject([
      { id: newer!.firing_id, status: 'starting' },
      { id: firing.id, status: 'skipped', retryUntil: firing.retryUntil },
    ]);
    await end(newer!.id);
    await tick();
    expect((await firings(routine.id))[1]).toMatchObject({ id: firing.id, ...plainSkip });
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it('waits too when the chat gets busy just as it starts', async () => {
    const routine = await made();
    const chat = await t.db.connect();
    try {
      // Someone's message holds the chat's turn: the start passed its first check, and waits behind it.
      await chat.query('BEGIN');
      await chat.query(`SELECT 1 FROM chats WHERE id = $1 FOR UPDATE`, [routine.action.chatId]);
      const starting = runNow(routine.id).then((res) => res);
      await eventually(async () => ((await t.db.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%"chats"%'`)).rowCount ? true : undefined));
      const { rows } = await chat.query(
        `INSERT INTO runs (workspace_id, kind, chat_id, started_by, agent, model, status, budget, instruction) VALUES ($1, 'chat', $2, $3, '{"id":"otterflo","name":"Otterflo"}', '{"provider":"openai","id":"gpt-5.5"}', 'running', '{"maxCostCents":null,"maxMinutes":null}', 'x') RETURNING id`,
        [ws, routine.action.chatId, alex.userId],
      );
      await chat.query('COMMIT');
      const res = await starting;
      expect(res.status).toBe(409);
      expect(res.body.error.details.firing).toMatchObject({ error: 'Its chat was busy', retryUntil: expect.any(String), run: null });
      await end(rows[0].id);
    } finally {
      await chat.query('ROLLBACK'); // does nothing once it was committed
      chat.release();
    }
    await tick();
    expect((await firings(routine.id))[0]).toMatchObject({ status: 'started', retryUntil: null });
    expect(await runsOf(routine.id)).toHaveLength(1);
  });

  it("is none of a GitHub trigger's business: that one works on its task, whatever goes on in the chat", async () => {
    const routine = await made({ triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }, { kind: 'github', on: ['check.failed'] }] });
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Fix the signup check' }).expect(201)).body as Json;
    const talking = await talk(routine);
    const { firing } = (await runNow(routine.id).expect(409)).body.error.details;
    const { RoutineGithubService } = await import('../src/routines/services/routine-github.service.js');
    const [followUp] = await t.app.get(RoutineGithubService).fire(
      ws,
      { event: 'check.failed', repo: 'acme/web', pullRequest: { number: 7, url: 'https://github.example/acme/web/pull/7', branch: 'fix/signup' }, taskId: task.id, headSha: 'a'.repeat(40), check: { name: 'test', conclusion: 'failure', url: null }, comment: null } as never,
      null,
    );
    // It started, and the one that waits still does.
    const now = await firings(routine.id);
    expect(now).toMatchObject([
      { id: followUp, status: 'started' },
      { id: firing.id, status: 'skipped', retryUntil: firing.retryUntil },
    ]);
    // The chat is free, but the routine runs one at a time: it waits on.
    await end(talking);
    await tick();
    expect((await firings(routine.id))[1]).toMatchObject({ id: firing.id, status: 'skipped', error: 'Its chat was busy', retryUntil: firing.retryUntil });
    await end(now[0]!.run.id);
    await tick();
    expect((await firings(routine.id))[1]).toMatchObject({ id: firing.id, status: 'started', retryUntil: null });
    expect((await runsOf(routine.id)).map((run) => run.firing_id)).toEqual([followUp, firing.id]);
  });

  it('tells nobody new what fired it, when its routine changed while it waited', async () => {
    const { RoutineEventsService } = await import('../src/routines/services/routine-events.service.js');
    const finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body as Json;
    const triggers = [{ kind: 'event', on: ['file.created'] }];
    /** One in Finance that a new file there started, with someone talking in its chat; then its owner changes it, and the chat is free. */
    const changedMeanwhile = async (path: string, change: Json) => {
      const routine = await made({ name: 'New files', folder: { teamId: finance.id }, triggers });
      const talking = await talk(routine);
      const by = { userId: alex.userId, name: 'Alex Morgan' };
      await t.app.get(RoutineEventsService).streamChanged({ workspaceId: ws, nodeId: randomUUID(), rootId: finance.rootId, kind: 'create', nodeKind: 'file', path, version: 1, by });
      await tick(new Date(Date.now() + 2 * MINUTE));
      expect((await firings(routine.id))[0]).toMatchObject({ status: 'skipped', error: 'Its chat was busy', retryUntil: expect.any(String), changes: [{ path }] });
      await alex.agent.patch(`/v1/routines/${routine.id}`).send({ folder: { teamId: marketing.id }, ...change }).expect(200);
      await end(talking);
      await tick();
      return { firing: (await firings(routine.id))[0]!, runs: await runsOf(routine.id) };
    };
    const task = { action: { kind: 'task', title: 'Check {{date}}' } };

    // It posts in its owner's chat still: it starts there.
    const moved = await changedMeanwhile('/Finance/invoices/kestrel.pdf', {});
    expect(moved.runs).toMatchObject([{ firing_id: moved.firing.id }]);
    // Everyone in Marketing would read its task, and each lane's folder has readers of its own.
    const asTask = await changedMeanwhile('/Finance/invoices/heron.pdf', task);
    expect(asTask).toMatchObject({ firing: { status: 'skipped', reason: 'lost_access', error: 'What changed is in the folder it was in before.', retryUntil: null }, runs: [] });
    const withLanes = await changedMeanwhile('/Finance/invoices/plover.pdf', { ...task, triggers: [{ kind: 'webhook' }], lanes: [{ name: 'Marketing', folder: { teamId: marketing.id } }] });
    expect(withLanes).toMatchObject({ firing: { status: 'skipped', reason: 'lost_access', error: 'It has lanes now, and lanes start on a schedule, a webhook or Run now.', retryUntil: null, results: null }, runs: [] });
  });

  it('is checked again when its turn comes: its limits and its chat', async () => {
    const limited = await waiting({ limits: { maxRunsPerDay: 1 } });
    await t.db.query(
      `INSERT INTO runs (workspace_id, kind, started_by, agent, model, status, budget, instruction, finished_at, ended_hook_at, routine_id) VALUES ($1, 'task', $2, '{"id":"otterflo","name":"Otterflo"}', '{"provider":"openai","id":"gpt-5.5"}', 'finished', '{"maxCostCents":null,"maxMinutes":null}', 'x', now(), now(), $3)`,
      [ws, alex.userId, limited.routine.id],
    );
    await end(limited.talking);
    await tick();
    expect((await firings(limited.routine.id))[0]).toMatchObject({ status: 'skipped', reason: 'daily_limit', error: null, retryUntil: null, run: null });

    // Its chat deleted, with the run in it: the next one starts in a new chat, as for any firing.
    const moved = await waiting();
    await alex.agent.delete(`/v1/chats/${moved.routine.action.chatId}`).expect(204);
    await tick();
    const { chatId } = (await get(moved.routine.id)).action;
    expect(chatId).not.toBe(moved.routine.action.chatId);
    expect((await firings(moved.routine.id))[0]).toMatchObject({ id: moved.firing.id, status: 'started' });
  });
});
