// Stopping never charges a hold as spend, and a start card offers only what the money can fund
// (contracts/spend.md, "Settling" and "Sizing holds"), end to end, on the deployment's included
// models with $5 a month, as the QA after 0.21.1 found them: Stop all charged each stopped agent
// its whole slice, and a card offered $1.35 each with $1.29 of the allowance left, then the lead
// stopped with "used up" while $1.15 was left. The test plays the runner and its model proxy: it
// borrows, reports what calls cost and ends runs as the runner does. No model is ever called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
// Set before the app starts: the API reads its environment once.
Object.assign(process.env, {
  AGENTS_SERVICE_TOKEN: AGENTS_TOKEN,
  INCLUDED_MODELS_PROVIDER: 'anthropic',
  INCLUDED_MODELS: 'claude-opus-5-5',
  INCLUDED_FAST_MODEL: 'claude-haiku-5-5',
  INCLUDED_MODELS_API_KEY: 'included-secret-key-0003',
  INCLUDED_MONTHLY_CENTS: '500',
  // The day's cap is the deployment's, across suites: high enough to stay out of the way.
  INCLUDED_DAILY_CENTS: '10000000',
});

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('stops charge what was used, and cards fit the money (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let swarms: any;
  let runsService: any;
  let ws: string;
  let lead: string;
  /** The deployment's day before this suite: other suites cap it low, so it is put back after. */
  let dayBefore: Array<{ day: string; spent: string; held: string }> = [];

  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const borrow = (runId: string, body: Json) => internal('POST', `/internal/runs/${runId}/spend/borrow`, body);
  const release = (runId: string, body: Json) => internal('POST', `/internal/runs/${runId}/spend/release`, body);
  const ledger = async (runId: string) =>
    (
      await t.db.query(
        `SELECT "limit_cents", "borrowed_cents"::float AS "borrowed", "held_cents"::float AS "held", "spent_cents"::float AS "spent",
           "reserved_cents"::float AS "reserved", "helpers_spent_cents"::float AS "helpers_spent", "settled_at"
         FROM "run_spend" WHERE "run_id" = $1`,
        [runId],
      )
    ).rows[0] as Json;
  const allowance = async () =>
    ((await t.db.query(`SELECT "spent_cents"::float AS "spent", "held_cents"::float AS "held" FROM "included_spend" WHERE "workspace_id" = $1`, [ws])).rows[0] ?? {
      spent: 0,
      held: 0,
    }) as { spent: number; held: number };
  const setAllowance = (spent: number) => t.db.query(`UPDATE "included_spend" SET "spent_cents" = $2 WHERE "workspace_id" = $1`, [ws, spent]);
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const settled = (runId: string) => eventually(async () => ((await ledger(runId))?.settled_at ? true : undefined), 15_000);
  const running = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runOf(runId)).status === 'running' ? true : undefined), 15_000);
  };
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
  const helpers = (names: string[]) => ({
    helpers: names.map((name) => ({ title: `${name} accounts`, instructions: `Review ${name}.`, team: 'Sales', scope: { write: [`/Sales/${name}`] } })),
  });

  beforeAll(async () => {
    t = await startTestApp();
    dayBefore = (await t.db.query(`SELECT "day"::text AS "day", "spent_cents" AS "spent", "held_cents" AS "held" FROM "included_spend_daily"`)).rows;
    alex = await t.signUp('Alex Morgan');
    // Included AI is for verified addresses.
    await t.db.query(`UPDATE "users" SET "email_verified" = true WHERE "id" = $1`, [alex.userId]);
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201);
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    // Later suites cap the deployment's day low: what this one spent there leaves with it.
    await t?.db.query(`DELETE FROM "included_spend_daily"`).catch(() => undefined);
    for (const row of dayBefore) {
      await t?.db.query(`INSERT INTO "included_spend_daily" ("day", "spent_cents", "held_cents") VALUES ($1, $2, $3)`, [row.day, row.spent, row.held]).catch(() => undefined);
    }
    await t?.close();
  });

  it("charges stopped agents what they used, and gives the rest of each slice back to the lead's pool", async () => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    lead = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Plan the Q4 push', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    await running(lead);
    expect(await borrow(lead, { spentCents: 0, minCents: 34, wantCents: 157 })).toMatchObject({ status: 200 });
    // The lead's first call cost $1.03, and it gives back the rest while idle.
    expect(await release(lead, { spentCents: 103, keepCents: 0 })).toMatchObject({ status: 200 });

    const started = await swarms.start(await callerOf(lead), helpers(['North', 'South']));
    const [north, south] = started.started.map((helper: Json) => helper.run.id as string) as [string, string];
    const slice = (await ledger(north)).limit_cents as number;
    expect(slice).toBeGreaterThan(100);
    expect((await ledger(lead)).reserved).toBe(slice * 2);
    // Each agent's first call: it reads one file. The proxy borrows the call's worst case, up to its whole slice.
    await running(north);
    expect(await borrow(north, { spentCents: 0, minCents: 34, wantCents: slice })).toMatchObject({ status: 200, body: { grantedCents: slice } });
    await running(south);
    expect((await borrow(south, { spentCents: 0, minCents: 34, wantCents: slice })).status).toBe(200);
    // South's call cost $0.02, reported with its next borrow; then its runner restarts and ends it without usage.
    expect(await borrow(south, { spentCents: 2, minCents: 1, wantCents: 1 })).toMatchObject({ status: 200 });
    await emit(south, 'run.failed', { error: 'The runner stopped while Otterflo was working on this run.' });
    await settled(south);
    // It is charged what it reported, never what it held.
    expect(await ledger(south)).toMatchObject({ spent: 2, held: 0 });

    // Stop all while North works: the runner ends it with what its calls used, the call in flight included.
    const swarmId = (await t.db.query(`SELECT "id" FROM "swarms" WHERE "lead_run_id" = $1`, [lead])).rows[0].id as string;
    const stopped = await alex.agent.post(`/v1/swarms/${swarmId}/stop`);
    expect(stopped.status, JSON.stringify(stopped.body)).toBeLessThan(300);
    await emit(north, 'run.finished', { status: 'stopped', summary: 'Stopped by Alex Morgan.', usage: { inputTokens: 9000, outputTokens: 40, costCents: 3 }, changedFiles: [] });
    await settled(north);
    expect(await ledger(north)).toMatchObject({ spent: 3, held: 0 });

    // The lead's pool gets each slice back, less what was used; the allowance counts only the spend.
    expect(await ledger(lead)).toMatchObject({ reserved: 0, helpers_spent: 5 });
    expect(await allowance()).toEqual({ spent: 108, held: 0 });
  });

  it('offers on the start card only slices the allowance can fund, and refuses up front when it cannot', async () => {
    // $1.29 of the month's allowance left: the lead keeps $1.00 to combine, $0.29 can't give two agents a call each.
    await setAllowance(371);
    await expect(swarms.plan(await callerOf(lead), helpers(['East', 'West']))).rejects.toMatchObject({
      code: 'helper_budget',
      message: "This month's included AI has $1.29 left, $0.29 of it for the agents this run starts, and each needs at least $0.34 for one model call on claude-opus-5-5. Start fewer.",
    });
    await expect(swarms.start(await callerOf(lead), helpers(['East', 'West']))).rejects.toMatchObject({ code: 'helper_budget' });
    // $2.50 left: the card offers what fits, $0.75 each, and the start makes the same.
    await setAllowance(250);
    const plan = await swarms.plan(await callerOf(lead), helpers(['East', 'West']));
    expect(plan.helpers.map((helper: Json) => helper.slice.maxCostCents)).toEqual([75, 75]);
    const started = await swarms.start(await callerOf(lead), helpers(['East', 'West']));
    const runs = started.started.map((helper: Json) => helper.run.id as string) as string[];
    expect(await Promise.all(runs.map(async (id) => (await ledger(id)).limit_cents))).toEqual([75, 75]);

    // Its agents hold $1.50 of it: the lead's call waits on them, and says so instead of "used up".
    for (const helper of runs) {
      await running(helper);
      expect(await borrow(helper, { spentCents: 0, minCents: 34, wantCents: 75 })).toMatchObject({ status: 200, body: { grantedCents: 75 } });
    }
    const waiting = await borrow(lead, { spentCents: 103, minCents: 120, wantCents: 157 });
    expect(waiting.status).toBe(403);
    expect(waiting.body.error).toMatchObject({
      code: 'included_spent',
      retryable: true,
      summary: "This month's included AI is waiting on other runs' reservations.",
      message: "This month's included AI is waiting on other runs' reservations: $2.50 is left, and runs going now hold it. Try again when they finish, or add your own key in Settings.",
    });
    // Spent for real: used up.
    await setAllowance(500);
    const spent = await borrow(lead, { spentCents: 103, minCents: 34, wantCents: 157 });
    expect(spent.status).toBe(403);
    expect(spent.body.error).toMatchObject({ code: 'included_spent', retryable: false, summary: "This month's included AI is used up." });
  });

  it('holds a follow-up run on an agent that ended to what the allowance has left', async () => {
    const helperTask = async (runId: string) => (await t.db.query(`SELECT "task_id" FROM "swarm_helpers" WHERE "run_id" = $1 OR $1 = ANY("run_ids")`, [runId])).rows[0].task_id as string;
    // South's runner restarted under it (a person stopped North, so its lead can't carry North on).
    const [south] = (await t.db.query(`SELECT "run_id" FROM "run_spend" WHERE "parent_run_id" = $1 AND "settled_at" IS NOT NULL ORDER BY "spent_cents" ASC LIMIT 1`, [lead])).rows.map(
      (row: Json) => row.run_id as string,
    );
    const going = (await t.db.query(`SELECT "run_id" FROM "run_spend" WHERE "parent_run_id" = $1 AND "settled_at" IS NULL`, [lead])).rows.map((row: Json) => row.run_id as string);
    expect(going).toHaveLength(2);
    // $2.00 left this month, and East and West hold $1.50 of it: $0.50 for a follow-up, less than the lead keeps to combine.
    await setAllowance(300);
    await expect(swarms.message(await callerOf(lead), { helper: await helperTask(south!), text: 'Check the South numbers again.' })).rejects.toMatchObject({
      code: 'helper_budget',
      message: "This month's included AI has $0.50 left, $0.00 of it for the agents this run starts, and each needs at least $0.34 for one model call on claude-opus-5-5. Start fewer.",
    });
    // East and West end, $0.10 each: $1.80 left, $0.80 of it for the follow-up.
    for (const runId of going) {
      await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 100, outputTokens: 10, costCents: 10 }, changedFiles: [] });
      await settled(runId);
    }
    expect(await swarms.message(await callerOf(lead), { helper: await helperTask(south!), text: 'Check the South numbers again.' })).toMatchObject({ delivered: 'new_run' });
    const follow = (await t.db.query(`SELECT "run_id" FROM "run_spend" WHERE "parent_run_id" = $1 AND "settled_at" IS NULL`, [lead])).rows[0].run_id as string;
    expect((await ledger(follow)).limit_cents).toBe(80);
  });
});
