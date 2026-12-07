// A moved helper stays in its tree (contracts/agent-swarms.md, "Where helpers run"; contracts/run-locations.md,
// "What a move carries"), end to end: an agent a run started, waiting on a team's server, moves to Otterflo
// cloud with its place in the tree, its scope and what its slice has left, and its lead's pool unchanged.
// One the move can't carry stops instead, as one its lead may start again; none goes to a person's own place.
// The test plays the server and the runner over HTTP; helpers start through SwarmsService with a run's
// caller, as the MCP tools do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const LOCAL_MODEL = { provider: 'openai-compatible', id: 'local-model' };
const AVAILABLE = ['sandbox:docker|runner-1', 'opencode|runner-1'];

describe('a moved helper stays in its tree (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let sales: { id: string; rootId: string };
  let swarms: any;
  let runsService: any;
  let moves: any;
  let server: { id: string; token: string };

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const contextOf = async (runId: string) => (await call(AGENTS_TOKEN, 'GET', `/internal/runs/${runId}/context`)).body;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const runRow = async (runId: string) =>
    (await t.db.query(`SELECT "parent_run_id", "root_run_id", "depth", "swarm_id", "budget", "status", "runner_id", "task_id" FROM "runs" WHERE "id" = $1`, [runId])).rows[0] as Json;
  const helperRow = async (taskId: string) =>
    (await t.db.query(`SELECT "state", "run_id", "run_ids", "slice", "spent", "stopped_by" FROM "swarm_helpers" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ws, taskId])).rows[0] as Json;
  const reserved = async (runId: string) => Number((await t.db.query(`SELECT "reserved_cents" FROM "run_spend" WHERE "run_id" = $1`, [runId])).rows[0].reserved_cents);
  const eventsOf = async (runId: string, type: string) => (await t.db.query(`SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = $2 ORDER BY "seq"`, [runId, type])).rows as Array<{ data: Json }>;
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
  /** A task lead at work in Otterflo cloud, with one helper waiting on the team's server. */
  const leadWithHelper = async (title: string, budget: Json) => {
    const leadTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title }).expect(201)).body.id as string;
    const lead = (await alex.agent.post(`/v1/tasks/${leadTask}/runs?workspaceId=${ws}`).send({ agent: 'opencode', model: LOCAL_MODEL }).expect(201)).body.id as string;
    await contextOf(lead);
    await emit(lead, 'run.started', {});
    await eventually(async () => ((await runRow(lead)).status === 'running' ? true : undefined), 15_000);
    const started = await swarms.start(await callerOf(lead), {
      helpers: [{ title: `${title}: copy`, instructions: 'Write it.', where: `runner:${server.id}`, model: LOCAL_MODEL, scope: { write: ['/Sales/copy'] }, budget }],
    });
    const helper = started.started[0];
    expect(helper.state).toBe('queued');
    return { lead, helperTask: helper.helper as string, helperRun: helper.run.id as string };
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201)).body;
    server = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'build-box' }).expect(201)).body;
    expect((await call(server.token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: ['opencode'], models: ['openai-compatible'], sandbox: true, sources: [], runs: [] })).status).toBe(200);
    for (const field of AVAILABLE) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    const { RunMovesService } = await import('../src/run-locations/moves/services/run-moves.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
    moves = t.app.get(RunMovesService);
    moves.pushWaitMs = 5_000;
  });
  afterAll(async () => {
    await t?.redis.hdel('otterflo:agents:available', ...AVAILABLE);
    await t?.close();
  });

  it('moves a helper to Otterflo cloud with its tree, its scope and what its slice has left, and its lead hears nothing ended', async () => {
    const { lead, helperTask, helperRun } = await leadWithHelper('Spring launch', { maxCostCents: 120, maxMinutes: 15 });
    const before = await runRow(helperRun);
    expect(before).toMatchObject({ parent_run_id: lead, root_run_id: lead, depth: 1, runner_id: server.id });
    const pool = await reserved(lead);

    const res = await alex.agent.post(`/v1/runs/${helperRun}/move`).send({ where: 'cloud' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const moved = res.body as Json;
    const after = await runRow(moved.id);
    // Its place in the tree, not a top-level run that could start its own helpers.
    expect(after).toMatchObject({ parent_run_id: lead, root_run_id: lead, depth: 1, swarm_id: before.swarm_id, task_id: helperTask, runner_id: null });
    // What its slice has left (it spent nothing), not the default budget.
    expect(after.budget).toEqual({ maxCostCents: 120, maxMinutes: 15 });
    // The helper goes on in the new run: still going, with both runs, its old run's end ending nothing.
    expect(await helperRow(helperTask)).toMatchObject({ state: 'queued', run_id: moved.id, run_ids: [helperRun, moved.id], slice: { maxCostCents: 120, maxMinutes: 15 } });
    expect(await eventsOf(lead, 'helper.ended')).toEqual([]);
    // The lead's pool holds the same: the old slice went back when its run settled, the new one is reserved.
    await eventually(async () => ((await reserved(lead)) === pool ? true : undefined), 15_000);

    // The new run is the helper's: its context carries its scope, and its writes keep to it.
    const context = await contextOf(moved.id);
    expect(context.swarm).toMatchObject({ role: 'helper', depth: 1, canStartHelpers: false, helper: { scope: { write: ['/Sales/copy'], shared: [] } } });
    expect(await swarms.scopeOf(await runsService.byId(moved.id))).toEqual({ write: ['/Sales/copy'], shared: [] });
    // Even long after, past the time a move may take, its old run's end doesn't end it.
    const { SwarmSweepService } = await import('../src/swarms/services/swarm-sweep.service.js');
    await t.app.get(SwarmSweepService).sweep();
    expect((await helperRow(helperTask)).state).toBe('queued');
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
    await alex.agent.post(`/v1/runs/${lead}/stop`).expect(202);
  });

  it("stops a helper the move can't carry, as one its lead may start again, and says why", async () => {
    const { lead, helperTask, helperRun } = await leadWithHelper('Pricing page', { maxCostCents: 120, maxMinutes: 15 });
    // Its slice was spent where it ran: nothing is left to carry.
    await t.db.query(`UPDATE "runs" SET "usage" = jsonb_set("usage", '{costCents}', '120') WHERE "id" = $1`, [helperRun]);
    const res = await alex.agent.post(`/v1/runs/${helperRun}/move`).send({ where: 'cloud' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      "OpenCode was started by another run, and it can't carry on at Otterflo cloud with what it was given (its share of the budget is spent), so it stopped. The run that started it hears, and can start it again.",
    );
    await eventually(async () => ((await helperRow(helperTask)).state === 'stopped' ? true : undefined), 15_000);
    expect((await helperRow(helperTask)).stopped_by).toEqual({ kind: 'lead_ended', name: 'Its move' });
    // No new run on its task: it stopped instead of moving.
    expect((await t.db.query(`SELECT count(*)::int AS "n" FROM "runs" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ws, helperTask])).rows[0].n).toBe(1);
    await eventually(async () => ((await eventsOf(lead, 'helper.ended')).length ? true : undefined), 15_000);
    await alex.agent.post(`/v1/runs/${lead}/stop`).expect(202);
  });

  it("never moves a helper to a person's own place, and changes nothing", async () => {
    const { lead, helperTask, helperRun } = await leadWithHelper('Launch email', { maxCostCents: 120, maxMinutes: 15 });
    const mac = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Alex's MacBook Pro" }).expect(201)).body as Json;
    const res = await alex.agent.post(`/v1/runs/${helperRun}/move`).send({ where: `mac:${mac.id}` });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe("OpenCode was started by another run, so it can't move to a place of a person's own. Move it to Otterflo cloud or a team's server.");
    expect(await helperRow(helperTask)).toMatchObject({ state: 'queued', run_id: helperRun });
    expect((await runRow(helperRun)).status).toBe('queued');
    await alex.agent.post(`/v1/runs/${lead}/stop`).expect(202);
  });
});
