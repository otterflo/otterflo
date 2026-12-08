// A lead's own calls on a small included allowance (contracts/spend.md, "Sizing holds"), end to
// end, on the deployment's included models with $5 a month, as the QA on 0.21.2 found them: with
// $1.31 left and nothing held, a lead worked for 4 seconds ($0.14) and stopped "used up"; with $1.14
// left, its helpers were refused rightly, then its next call was refused "used up". "Used up" is for
// an allowance that is spent; money left but less than a call needs says how much each is. The test
// plays the runner's model proxy: it borrows with each call's floor and its ask. No model is called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
// Set before the app starts: the API reads its environment once.
Object.assign(process.env, {
  AGENTS_SERVICE_TOKEN: AGENTS_TOKEN,
  INCLUDED_MODELS_PROVIDER: 'anthropic',
  INCLUDED_MODELS: 'claude-sonnet-5-5',
  INCLUDED_FAST_MODEL: 'claude-haiku-5-5',
  INCLUDED_MODELS_API_KEY: 'included-secret-key-0004',
  INCLUDED_MONTHLY_CENTS: '500',
  // The day's cap is the deployment's, across suites: high enough to stay out of the way.
  INCLUDED_DAILY_CENTS: '10000000',
});

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The first day of next month, as the refusal names it: "Jan 1". */
const nextMonth = () => `${MONTHS[(new Date().getUTCMonth() + 1) % 12]} 1`;

describe("a lead's calls on a small included allowance (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let swarms: any;
  let runsService: any;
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
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const callerOf = async (workspaceId: string, runId: string) => {
    const record = await runsService.byId(runId);
    const actor = {
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: record.agent.name, workspaceId },
      activeWorkspaceId: workspaceId,
      run: { id: runId, agent: { id: record.agent.id, name: record.agent.name }, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
    return { kind: 'run' as const, actor, run: record };
  };
  /** A workspace with `leftCents` of its $5 left this month and nothing held, and a chat lead working in it. */
  const leadWith = async (leftCents: number) => {
    const ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201);
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const res = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Plan the Q4 push', agent: { id: 'otterflo' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const lead = res.body.runId as string;
    await emit(lead, 'run.started', {});
    await eventually(async () => ((await runOf(lead)).status === 'running' ? true : undefined), 15_000);
    await t.db.query(
      `INSERT INTO "included_spend" ("workspace_id", "month", "spent_cents") VALUES ($1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, $2)
       ON CONFLICT ("workspace_id", "month") DO UPDATE SET "spent_cents" = EXCLUDED."spent_cents", "held_cents" = 0`,
      [ws, 500 - leftCents],
    );
    return { ws, lead };
  };

  beforeAll(async () => {
    t = await startTestApp();
    dayBefore = (await t.db.query(`SELECT "day"::text AS "day", "spent_cents" AS "spent", "held_cents" AS "held" FROM "included_spend_daily"`)).rows;
    alex = await t.signUp('Alex Morgan');
    // Included AI is for verified addresses.
    await t.db.query(`UPDATE "users" SET "email_verified" = true WHERE "id" = $1`, [alex.userId]);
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

  it('never says "used up" to a lead with $1.31 left, and lends it again once it gives back what it held', async () => {
    const { lead } = await leadWith(131);
    // Its first call: alone in the allowance, it is lent all that is left.
    expect(await borrow(lead, { spentCents: 0, minCents: 17, wantCents: 157 })).toMatchObject({ status: 200, body: { grantedCents: 131 } });
    // That call cost $0.14. Its next asks for more than the $1.17 it still holds: the allowance has nothing more to lend,
    // and the proxy sends the call lowered to what the run holds. The refusal names the money, not "used up".
    const more = await borrow(lead, { spentCents: 14, minCents: 0.01, wantCents: 40 });
    expect(more.status).toBe(403);
    expect(more.body.error).toMatchObject({ code: 'included_spent', retryable: false });
    expect(more.body.error.message).not.toMatch(/used up/);
    expect(more.body.error.message).toMatch(/^This run's next call needs about \$1\.\d\d and this month's included AI has \$1\.17 left\./);
    // Idle, it gives back what it didn't spend; its next call is lent what is left again.
    expect(await release(lead, { spentCents: 30, keepCents: 0 })).toMatchObject({ status: 200, body: { heldCents: 0 } });
    expect(await borrow(lead, { spentCents: 30, minCents: 17, wantCents: 157 })).toMatchObject({ status: 200, body: { grantedCents: 101 } });
    expect((await runOf(lead)).status).toBe('running');
  });

  it('with $1.14 left: refuses the helpers up front, and tells the lead its call needs more than is left', async () => {
    const { ws, lead } = await leadWith(114);
    await expect(
      swarms.start(await callerOf(ws, lead), {
        helpers: ['North', 'South'].map((name) => ({ title: `${name} accounts`, instructions: `Review ${name}.`, team: 'Sales', scope: { write: [`/Sales/${name}`] } })),
      }),
    ).rejects.toMatchObject({
      code: 'helper_budget',
      message: "This month's included AI has $1.14 left, $0.14 of it for the agents this run starts, and each needs at least $0.17 for one model call on claude-sonnet-5-5. Start fewer.",
    });
    // The lead's own next call, with its long conversation, needs $1.20 even lowered to its floor.
    const refused = await borrow(lead, { spentCents: 0, minCents: 120, wantCents: 300 });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'included_spent',
      retryable: false,
      message: `This run's next call needs about $1.20 and this month's included AI has $1.14 left. Add your own model key in Settings › Models, or wait until ${nextMonth()}.`,
      summary: "This month's included AI has $1.14 left, less than the run's next call needs.",
    });
    // A call that fits what is left is lent it.
    expect(await borrow(lead, { spentCents: 0, minCents: 17, wantCents: 157 })).toMatchObject({ status: 200, body: { grantedCents: 114 } });
  });

  it('says "used up" once the allowance is spent', async () => {
    const { lead } = await leadWith(0);
    const spent = await borrow(lead, { spentCents: 0, minCents: 17, wantCents: 157 });
    expect(spent.status).toBe(403);
    expect(spent.body.error).toMatchObject({ code: 'included_spent', retryable: false, summary: "This month's included AI is used up." });
  });
});
