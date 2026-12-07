// Agents a run starts on its person's own plan (contracts/agent-swarms.md, "Plans";
// contracts/run-locations.md, "Agents a run starts on your plan"), end to end, with the test playing
// the Mac and the runner: helpers stay on the workspace's keys until the person lends their plan;
// then an agent the lead's Mac or cloud machine runs goes there, after the seven checks, with the
// card's warning, and only from a card the person answered; the Mac's and the machine's check 2
// let such a start through and nothing else. No sign-in is real and no model is called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const NOT_BY_KEYS = 'Only you can send work to your Mac, from Otterflo itself: not with an API key, and not from an agent.';
const MACHINES_NOT_BY_KEYS = 'Only you can send work to your cloud machine, from Otterflo itself: not with an API key, and not from an agent.';
const AVAILABLE = ['claude-code|runner-plans', 'opencode|runner-plans', 'sandbox:docker|runner-plans', 'sandbox:machines|runner-plans'];

describe("agents a run starts on its person's plan (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let engineering: { id: string };
  let mac: { id: string; token: string };
  let swarms: any;
  let runsService: any;

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (extra: Json = {}) =>
    call(mac.token, 'POST', '/v1/runner/heartbeat', {
      version: '0.0.1',
      agents: ['claude-code', 'codex'],
      models: [],
      sandbox: false,
      sources: [],
      runs: [],
      // Claude Code signed in on Alex's plan; Codex found, never signed in.
      accounts: { 'claude-code': { version: '2.1.323', plan: 'Max', email: 'alex@acme.example', method: 'claude.ai' } },
      ...extra,
    });
  const runItems = async () => ((await call(mac.token, 'GET', '/v1/runner/work?wait=0')).body.items as Json[]).filter((item) => item.type === 'run').map((item) => item.runId);
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const taskCount = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).length;
  const runOrder = (body: Json) => alex.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send(body);
  /** The caller the MCP server builds from a run's token; `answered`: the card it held the call for, allowed by that person. */
  const callerOf = async (runId: string, answered?: { by: string }) => {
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
    return { kind: 'run' as const, actor, run: record, ...(answered ? { answered: { by: answered.by, approvalId: null } } : {}) };
  };
  const refusal = async (promise: Promise<unknown>) =>
    ((await promise.then(
      () => null,
      (caught: unknown) => caught,
    )) as { code?: string; message?: string; details?: Json } | null) ?? { code: undefined, message: undefined };
  const one = (title: string, extra: Json = {}) => ({ helpers: [{ title, instructions: `${title}, please.`, scope: { write: [`/Engineering/${title.toLowerCase().replace(/ /g, '-')}`] }, ...extra }] });

  beforeAll(async () => {
    t = await startTestApp({ env: { MACHINES: 'true', MACHINE_RETENTION_DAYS: '30' } });
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    mac = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Alex's MacBook Pro" }).expect(201)).body;
    expect((await heartbeat()).status).toBe(200);
    const until = String(Date.now() + 600_000);
    for (const field of AVAILABLE) await t.redis.hset('otterflo:agents:available', field, until);
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.redis.hdel('otterflo:agents:available', ...AVAILABLE);
    await t?.close();
  });

  let lead: string;
  let planned: Json;

  it("keeps a Mac lead's helpers on the workspace's keys until its person lends their plan (checks 1 and 2)", async () => {
    lead = (await alex.agent.post(`/v1/tasks/${await newTask('Rebuild the pricing page')}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body.id;
    expect((await alex.agent.get(`/v1/workspaces/${ws}/run-order/mine`).expect(200)).body.helpersOnMyPlan).toBe(false);
    const plan = await swarms.plan(await callerOf(lead), one('Pricing table'));
    expect(plan.helpers[0]).toMatchObject({ agent: { id: 'claude-code' }, where: { where: 'cloud', billing: { model: 'keys' } } });
    expect(plan.helpers[0].slice.maxCostCents).toBeGreaterThan(0);
    expect(plan.estimate.plan).toBeNull();
    expect(plan.words).not.toContain('plan,');
  });

  it("puts an agent the Mac runs on the lead's Mac once its person lends their plan, with the card's warning (checks 4 and 7)", async () => {
    const order = (await runOrder({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], helpersOnMyPlan: true }).expect(200)).body;
    expect(order.helpersOnMyPlan).toBe(true);
    // Left out, it stays as it was.
    expect((await runOrder({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }] }).expect(200)).body.helpersOnMyPlan).toBe(true);

    planned = await swarms.plan(await callerOf(lead), one('Pricing table'));
    expect(planned.helpers[0]).toMatchObject({
      agent: { id: 'claude-code', name: 'Claude Code' },
      model: null,
      where: { where: `mac:${mac.id}`, name: "Alex's MacBook Pro", billing: { model: 'plan', compute: 'own' } },
    });
    // A plan pays nothing in Otterflo's budgets: minutes, and no money.
    expect(planned.helpers[0].slice).toMatchObject({ maxCostCents: 0 });
    expect(planned.helpers[0].slice.maxMinutes).toBeGreaterThan(0);
    expect(planned.estimate.plan).toEqual({ name: 'Your Claude plan', sessionsAtOnce: 2 });
    expect(planned.words).toContain("This runs 1 agent on your Claude plan, with this run: up to 2 sessions at once on one plan's 5-hour limit.");

    // An agent the Mac doesn't run goes where any agent's start goes, on keys.
    const keys = await swarms.plan(await callerOf(lead), one('Copy deck', { agent: 'opencode' }));
    expect(keys.helpers[0]).toMatchObject({ agent: { id: 'opencode' }, where: { where: 'cloud', billing: { model: 'keys' } } });
    expect(keys.estimate.plan).toBeNull();
    // So does every helper while the workspace keeps plans off (check 1), and one that names a place.
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { plans: 'off' } }).expect(200);
    expect((await swarms.plan(await callerOf(lead), one('Pricing table'))).helpers[0].where).toMatchObject({ where: 'cloud' });
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { plans: null } }).expect(200);
    expect((await swarms.plan(await callerOf(lead), one('Pricing table', { where: 'cloud' }))).helpers[0].where).toMatchObject({ where: 'cloud' });
  });

  it("refuses a plan helper whose agent isn't signed in there, or whose card its person didn't answer (checks 5 and 6)", async () => {
    expect(await refusal(swarms.plan(await callerOf(lead), one('Review', { agent: 'codex' })))).toMatchObject({
      code: 'plan_not_allowed',
      message: "Codex isn't signed in on Alex's MacBook Pro. Its person signs in there first, or start the helper with where: cloud.",
    });
    const before = await taskCount();
    expect(await refusal(swarms.start(await callerOf(lead), one('Pricing table')))).toMatchObject({ code: 'plan_not_allowed', details: { rule: 'card' } });
    expect(await refusal(swarms.start(await callerOf(lead, { by: sam.userId }), one('Pricing table')))).toMatchObject({ code: 'plan_not_allowed' });
    // All or nothing: no task was made.
    expect(await taskCount()).toBe(before);
  });

  let helperRun: string;

  it("starts it on the lead's Mac from the card its person answered, past the Mac's check 2", async () => {
    const started = await swarms.start(await callerOf(lead, { by: alex.userId }), one('Pricing table'));
    const helper = started.started[0];
    expect(started.estimate.plan).toEqual({ name: 'Your Claude plan', sessionsAtOnce: 2 });
    expect(helper.where).toMatchObject({ where: `mac:${mac.id}`, billing: { model: 'plan' } });
    helperRun = helper.run.id;
    const run = (await alex.agent.get(`/v1/runs/${helperRun}`).expect(200)).body;
    expect(run).toMatchObject({ parentRunId: lead, depth: 1, sandbox: { kind: 'mac', runnerId: mac.id, plan: 'Your Claude plan' }, routineId: null });
    // The Mac picks it up as any of its runs.
    expect(await eventually(async () => ((await runItems()).includes(helperRun) ? true : undefined))).toBe(true);
    const row = (await t.db.query(`SELECT plan FROM swarm_helpers WHERE run_id = $1`, [helperRun])).rows[0];
    expect(row.plan).toEqual({ where: `mac:${mac.id}`, name: "Alex's MacBook Pro", planName: 'Your Claude plan', answeredBy: alex.userId });
  });

  it("lets no other start through the Mac's check 2", async () => {
    const leadActor = (await callerOf(lead)).actor;
    const start = (actor: Json, plan?: Json) =>
      runsService.prepare({
        workspaceId: ws,
        kind: 'task',
        startedBy: actor,
        instruction: 'Anything.',
        agent: 'claude-code',
        where: `mac:${mac.id}`,
        ...(plan ? { tree: { parentRunId: lead, rootRunId: lead, depth: 1, swarmId: null, plan } } : {}),
      });
    expect((await start(leadActor, { leadRunId: lead, answeredBy: alex.userId })).sandbox).toMatchObject({ kind: 'mac', runnerId: mac.id });
    expect(await refusal(start(leadActor))).toMatchObject({ message: NOT_BY_KEYS });
    expect(await refusal(start(leadActor, { leadRunId: lead, answeredBy: sam.userId }))).toMatchObject({ message: NOT_BY_KEYS });
    // A pass that names another run than the one starting it.
    expect(await refusal(start(leadActor, { leadRunId: helperRun, answeredBy: alex.userId }))).toMatchObject({ message: NOT_BY_KEYS });
    // An agent's start (the helper) can't lend the plan on (check 3).
    const helperActor = (await callerOf(helperRun)).actor;
    expect(await refusal(start(helperActor, { leadRunId: helperRun, answeredBy: alex.userId }))).toMatchObject({ message: NOT_BY_KEYS });
  });

  it("never lends the plan from an agent's own start, even where the workspace lets helpers lead (check 3)", async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxDepth: 2 } }).expect(200);
    expect(await refusal(swarms.plan(await callerOf(helperRun), one('Table tests')))).toMatchObject({
      code: 'plan_not_allowed',
      message: expect.stringMatching(/^This run was started by an agent, not by its person/),
    });
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxDepth: null } }).expect(200);
  });

  let leadLease: string;

  it('parks the Mac lead while its helper works, and gives it back to the Mac with a new lease once it is woken', async () => {
    const first = await call(mac.token, 'POST', `/v1/runner/runs/${lead}/claim`);
    expect(first.status).toBe(200);
    const usage = { inputTokens: 0, outputTokens: 0, costCents: 0, workingSeconds: 30 };
    expect(await call(first.body.lease, 'POST', `/v1/runner/runs/${lead}/turn-ended`, { turn: 1, stopReason: 'end_turn', usage, spentCents: 0, summary: null })).toEqual({
      status: 200,
      body: { next: 'park' },
    });
    expect((await alex.agent.get(`/v1/runs/${lead}`).expect(200)).body.status).toBe('waiting_helpers');
    expect(await runItems()).not.toContain(lead);

    // The helper runs on the Mac and finishes: its lead wakes, back in the Mac's work poll.
    const helper = await call(mac.token, 'POST', `/v1/runner/runs/${helperRun}/claim`);
    expect(helper.status).toBe(200);
    const events = [
      { seq: 1, type: 'run.started', data: {} },
      { seq: 2, type: 'run.finished', data: { status: 'finished', summary: 'Built the table.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] } },
    ];
    expect((await call(helper.body.lease, 'POST', `/v1/runner/runs/${helperRun}/events`, { events })).status).toBe(202);
    await eventually(async () => ((await runItems()).includes(lead) ? true : undefined), 15_000);
    const second = await call(mac.token, 'POST', `/v1/runner/runs/${lead}/claim`);
    expect(second.status).toBe(200);
    expect(second.body.lease).not.toBe(first.body.lease);
    leadLease = second.body.lease;
    expect((await call(first.body.lease, 'GET', `/v1/runner/runs/${lead}/context`)).status).toBe(401);
    const context = await call(second.body.lease, 'GET', `/v1/runner/runs/${lead}/context`);
    expect(context.body.swarm).toMatchObject({ role: 'lead', wake: { reason: 'helpers', turn: 2 } });
    expect(context.body.swarm.wake.text).toContain('Built the table.');
  });

  it("reads the lead again at each start: once it ended, the Mac's check 2 lets no plan helper through", async () => {
    // The Mac ends its woken lead's last turn.
    const events = [
      { seq: 1, type: 'run.started', data: {} },
      { seq: 2, type: 'run.finished', data: { status: 'finished', summary: 'Merged the table in.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] } },
    ];
    expect((await call(leadLease, 'POST', `/v1/runner/runs/${lead}/events`, { events })).status).toBe(202);
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${lead}`).expect(200)).body.finishedAt ? true : undefined), 15_000);
    const leadActor = (await callerOf(lead)).actor;
    expect(
      await refusal(
        runsService.prepare({
          workspaceId: ws,
          kind: 'task',
          startedBy: leadActor,
          instruction: 'Anything.',
          agent: 'claude-code',
          where: `mac:${mac.id}`,
          tree: { parentRunId: lead, rootRunId: lead, depth: 1, swarmId: null, plan: { leadRunId: lead, answeredBy: alex.userId } },
        }),
      ),
    ).toMatchObject({ message: NOT_BY_KEYS });
  });

  it("puts a helper of a lead on the person's cloud machine there, signed in to Claude", async () => {
    const machineId = (await alex.agent.post(`/v1/workspaces/${ws}/machines/mine`).expect(201)).body.id as string;
    const report = (body: Json) =>
      fetch(`${t.url}/internal/machines/${machineId}/state`, {
        method: 'POST',
        headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await report({ state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' } })).status).toBe(204);
    const onMachine = (await alex.agent.post(`/v1/tasks/${await newTask('Tidy the styles')}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: 'machine' }).expect(201)).body.id;

    const plan = await swarms.plan(await callerOf(onMachine), one('Button styles'));
    expect(plan.helpers[0].where).toEqual({ where: 'machine', name: 'Your cloud machine', billing: { model: 'plan', compute: 'otterflo' } });
    expect(plan.estimate.plan).toEqual({ name: 'Your Claude plan', sessionsAtOnce: 2 });
    const started = await swarms.start(await callerOf(onMachine, { by: alex.userId }), one('Button styles'));
    expect((await alex.agent.get(`/v1/runs/${started.started[0].run.id}`).expect(200)).body).toMatchObject({ parentRunId: onMachine, sandbox: { kind: 'machine', machineId } });

    // The machine's own check 2 holds for every other start.
    const { MachinesService } = await import('../src/machines/services/machines.service.js');
    const machines = t.app.get(MachinesService);
    const claude = { harness: 'claude-code', name: 'Claude Code' };
    const actor = (await callerOf(onMachine)).actor;
    expect(await refusal(machines.forRun(actor, ws, claude, { routine: false }))).toMatchObject({ message: MACHINES_NOT_BY_KEYS });
    expect(await refusal(machines.forRun(actor, ws, claude, { routine: false, planHelper: { leadRunId: lead, answeredBy: alex.userId } }))).toMatchObject({ message: MACHINES_NOT_BY_KEYS });

    // Signed out there: a plan helper is refused, naming the rule.
    expect((await report({ state: 'ready', signIn: 'signed_out', account: null })).status).toBe(204);
    expect(await refusal(swarms.plan(await callerOf(onMachine), one('More styles')))).toMatchObject({
      code: 'plan_not_allowed',
      message: "Claude Code isn't signed in on the cloud machine. Its person signs in there first, or start the helper with where: cloud.",
    });
  });
});
