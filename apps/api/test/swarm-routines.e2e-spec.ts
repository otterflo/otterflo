// The agents a routine's runs start (contracts/routines.md, "Agents its runs start";
// contracts/agent-swarms.md, "Routines"), end to end, with the test playing the runner: off until the
// routine's owner sets `limits.maxHelpers`, within the workspace's cap; the tree's limits; helpers
// carrying the routine and firing, so the loop guard and `still_running` cover them; and neither
// `maxRunsPerDay` nor the failure count seeing them. Helpers are started through SwarmsService with
// the lead's caller, as the MCP tools start them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe("the agents a routine's runs start (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let marketing: Json;
  let swarms: any;
  let runsService: any;
  let routine: Json;

  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const contextOf = async (runId: string) => (await internal('GET', `/internal/runs/${runId}/context`)).body;
  const runRow = async (runId: string) => (await t.db.query(`SELECT * FROM runs WHERE id = $1`, [runId])).rows[0];
  const get = async (id: string) => (await alex.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const runNow = (id: string) => alex.agent.post(`/v1/routines/${id}/run`);
  const ended = (runId: string) => eventually(async () => ((await runRow(runId))?.ended_hook_at ? true : undefined), 15_000);
  /** The caller the MCP server builds from a run's token. */
  const callerOf = async (runId: string) => {
    const record = await runsService.byId(runId);
    const actor = {
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: record.agent.name, workspaceId: ws },
      activeWorkspaceId: ws,
      run: { id: runId, agent: { id: record.agent.id, name: record.agent.name }, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
    return { kind: 'run' as const, actor, run: record };
  };
  const codeOf = async (promise: Promise<unknown>) =>
    ((await promise.then(
      () => null,
      (caught: unknown) => caught,
    )) as { code?: string; message?: string } | null) ?? { code: undefined, message: undefined };

  beforeAll(async () => {
    t = await startTestApp();
    // Only this suite's routines take part in what the scheduler does meanwhile.
    await t.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "state" = 'active'`);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("keeps helpers off until its owner sets limits.maxHelpers, at most the workspace's cap for a routine", async () => {
    const body = {
      name: 'Weekly report',
      folder: { teamId: marketing.id },
      instruction: 'Write the weekly report, splitting it into parts.',
      action: { kind: 'task', title: 'Weekly report {{date}}' },
      triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }],
    };
    routine = (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send(body).expect(201)).body;
    expect(routine.limits).toEqual({ maxLanesAtOnce: 3, maxRunsPerDay: 24, maxHelpers: 0 });

    // The workspace's cap for a routine's tree: 4 by default, and what an owner sets it to.
    const above = await alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxHelpers: 5 } }).expect(400);
    expect(above.body.error).toMatchObject({ code: 'invalid', message: "This workspace lets a routine's runs start at most 4 subagents." });
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { routines: { maxPerLead: 1 } } }).expect(200);
    const lowered = await alex.agent.post(`/v1/workspaces/${ws}/routines`).send({ ...body, name: 'Two agents', limits: { maxHelpers: 2 } }).expect(400);
    expect(lowered.body.error.message).toBe("This workspace lets a routine's runs start at most 1 subagent.");
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { routines: null } }).expect(200);
    // Beyond what any workspace may set, the request itself is refused.
    await alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxHelpers: 51 } }).expect(400);
    await alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxHelpers: -1 } }).expect(400);

    // At 0, its run gets no helper tools.
    const firing = (await runNow(routine.id).expect(202)).body as Json;
    expect(firing.status).toBe('started');
    const lead = firing.run.id as string;
    expect((await contextOf(lead)).swarm).toBeNull();
    const caller = await callerOf(lead);
    expect(await swarms.toolsOn(caller)).toBe(false);
    expect(await codeOf(swarms.start(caller, { helpers: [{ title: 'Numbers', instructions: 'Pull the numbers.', scope: { write: ['/Marketing/numbers'] } }] }))).toMatchObject({
      code: 'helpers_off',
      message: 'Helpers are off for this routine. Its owner can let it start agents in its settings.',
    });
    await emit(lead, 'run.finished', { status: 'finished', summary: 'Wrote it alone.', usage: ZERO, changedFiles: [] });
    await ended(lead);
  });

  let lead: string;
  let firingId: string;
  let helperRuns: string[];

  it('lets its run start up to maxHelpers agents, two at once, each carrying its routine and firing', async () => {
    routine = (await alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxHelpers: 2 } }).expect(200)).body;
    expect(routine.limits.maxHelpers).toBe(2);
    const firing = (await runNow(routine.id).expect(202)).body as Json;
    lead = firing.run.id;
    firingId = firing.id;
    expect((await contextOf(lead)).swarm).toEqual({ role: 'lead', depth: 0, canStartHelpers: true });
    await emit(lead, 'run.started', {});
    const caller = await callerOf(lead);
    expect(await swarms.toolsOn(caller)).toBe(true);

    const three = [1, 2, 3].map((n) => ({ title: `Part ${n}`, instructions: `Write part ${n}.`, scope: { write: [`/Marketing/parts/${n}`] } }));
    expect((await codeOf(swarms.start(caller, { helpers: three }))).code).toBe('limit_total');
    const started = await swarms.start(caller, { helpers: three.slice(0, 2) });
    expect(started.swarm.limits).toMatchObject({ maxPerLead: 2, maxAtOnce: 2 });
    helperRuns = started.started.map((helper: Json) => helper.run.id);
    for (const runId of helperRuns) {
      expect(await runRow(runId)).toMatchObject({ routine_id: routine.id, firing_id: firingId, parent_run_id: lead });
    }
    // Its runs today are the runs its firings started, not the agents they started.
    expect((await get(routine.id)).runsToday).toBe(2);
    // The tree is at its most: a third helper is refused.
    expect((await codeOf(swarms.start(caller, { helpers: [three[2]!] }))).code).toBe('limit_total');
  });

  it('skips its next firing while the tree goes: helpers working, and the lead waiting for them', async () => {
    const busy = await runNow(routine.id).expect(409);
    expect(busy.body.error.details).toMatchObject({ reason: 'still_running' });
    // The lead ends its turn while its helpers work: it waits for them, holding no runner.
    expect(await internal('POST', `/internal/runs/${lead}/turn-ended`, { turn: 1, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 60 }, spentCents: 0, summary: null })).toEqual({
      status: 200,
      body: { next: 'park' },
    });
    expect((await runRow(lead)).status).toBe('waiting_helpers');
    expect((await runNow(routine.id).expect(409)).body.error.details).toMatchObject({ reason: 'still_running' });
    // A lead waiting for its agents counts by itself too (its helpers' runs set aside here).
    await t.db.query(`UPDATE runs SET status = 'finished' WHERE id = ANY($1::uuid[])`, [helperRuns]);
    expect((await runNow(routine.id).expect(409)).body.error.details).toMatchObject({ reason: 'still_running' });
    await t.db.query(`UPDATE runs SET status = 'queued' WHERE id = ANY($1::uuid[])`, [helperRuns]);
  });

  it("counts a helper's failure toward neither the routine's three failures nor its firing", async () => {
    await emit(helperRuns[0]!, 'run.started', {});
    await emit(helperRuns[0]!, 'run.failed', { error: 'The numbers were not there.', usage: ZERO });
    await ended(helperRuns[0]!);
    const row = (await t.db.query(`SELECT consecutive_failures FROM routines WHERE id = $1`, [routine.id])).rows[0];
    expect(row.consecutive_failures).toBe(0);
    const firing = (await t.db.query(`SELECT run_id, run_status FROM routine_firings WHERE id = $1`, [firingId])).rows[0];
    expect(firing).toEqual({ run_id: lead, run_status: null });
  });

  it('never fires a routine for changes its helpers made (the loop guard)', async () => {
    const listening = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'Report watcher', folder: { teamId: marketing.id }, instruction: 'Check new parts.', triggers: [{ kind: 'event', on: ['file.created', 'file.updated'] }] })
        .expect(201)
    ).body as Json;
    const { RoutineEventsService } = await import('../src/routines/services/routine-events.service.js');
    const events = t.app.get(RoutineEventsService);
    const change = {
      seq: 1,
      workspaceId: ws,
      nodeId: '6f1d2c3b-0000-4000-8000-0000000000f1',
      rootId: marketing.rootId,
      kind: 'create',
      nodeKind: 'file',
      path: '/Marketing/parts/2/draft.md',
      version: 1,
      by: { userId: alex.userId, name: 'Alex Morgan', agent: { id: 'otterflo', name: 'Otterflo' }, runId: helperRuns[1] },
      at: new Date().toISOString(),
    };
    await events.streamChanged(change);
    const pending = async () => (await t.db.query(`SELECT * FROM routine_pending WHERE routine_id = $1`, [listening.id])).rows[0] as Json | undefined;
    expect(await pending()).toBeUndefined();
    // A person's own change is heard.
    await events.streamChanged({ ...change, path: '/Marketing/parts/2/by-hand.md', version: 2, by: { userId: alex.userId, name: 'Alex Morgan' } });
    expect((await pending())!.changes.map((one: Json) => one.path)).toEqual(['/Marketing/parts/2/by-hand.md']);
    await t.db.query(`DELETE FROM routine_pending WHERE routine_id = $1`, [listening.id]);
  });

  it("starts its next firing once the tree ended, whatever its helpers' runs add to today's", async () => {
    await alex.agent.post(`/v1/runs/${lead}/stop`).expect(202);
    await ended(lead);
    for (const runId of helperRuns) await eventually(async () => ((await runRow(runId))?.finished_at ? true : undefined), 15_000);
    // Two runs of its firings today, two of their agents: room for one more of three.
    await alex.agent.patch(`/v1/routines/${routine.id}`).send({ limits: { maxRunsPerDay: 3 } }).expect(200);
    const firing = (await runNow(routine.id).expect(202)).body as Json;
    expect(firing.status).toBe('started');
    expect((await get(routine.id)).runsToday).toBe(3);
  });
});
