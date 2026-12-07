// Holds sized to a small allowance (contracts/spend.md, "Sizing holds"), end to end, on the
// deployment's included models with $5 a month, as the alpha's QA found them: a chat's two agents
// stopped within a second, and one routine's lanes held so much of the $5 that the next routine
// stopped. The test plays the runner's model proxy with a scripted model: each call's worst case as
// asked is $1.57 (64,000 tokens out on Claude Opus 5.5) and its floor $0.34; it borrows with those,
// reports what its calls cost and gives back what it holds once idle. No model is ever called.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
// Set before the app starts: the API reads its environment once.
Object.assign(process.env, {
  AGENTS_SERVICE_TOKEN: AGENTS_TOKEN,
  INCLUDED_MODELS_PROVIDER: 'anthropic',
  INCLUDED_MODELS: 'claude-opus-5-5',
  INCLUDED_FAST_MODEL: 'claude-haiku-5-5',
  INCLUDED_MODELS_API_KEY: 'included-secret-key-0002',
  INCLUDED_MONTHLY_CENTS: '500',
  // The day's cap is the deployment's, across suites: high enough to stay out of the way.
  INCLUDED_DAILY_CENTS: '10000000',
});

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

/** A call as the agents send it: 64,000 tokens out on Claude Opus 5.5 may cost $1.57; cut to 4,096, $0.34. */
const WORST = 157;
const FLOOR = 34;

describe('holds sized to a $5 included allowance (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let swarms: any;
  let runsService: any;
  let tick: (now: Date) => Promise<unknown>;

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
  /** The model proxy's first call of a run: it borrows its floor at least, its call as asked at most. */
  const firstCall = (runId: string) => borrow(runId, { spentCents: 0, minCents: FLOOR, wantCents: WORST });
  const ledger = async (runId: string) =>
    (
      await t.db.query(
        `SELECT "limit_cents", "borrowed_cents"::float AS "borrowed", "held_cents"::float AS "held", "spent_cents"::float AS "spent", "refused", "settled_at"
         FROM "run_spend" WHERE "run_id" = $1`,
        [runId],
      )
    ).rows[0] as Json;
  const allowance = async (workspaceId: string) =>
    ((await t.db.query(`SELECT "spent_cents"::float AS "spent", "held_cents"::float AS "held" FROM "included_spend" WHERE "workspace_id" = $1`, [workspaceId])).rows[0] ?? {
      spent: 0,
      held: 0,
    }) as { spent: number; held: number };
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const finish = async (runId: string, costCents: number) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 100, outputTokens: 10, costCents }, changedFiles: [] });
    await eventually(async () => ((await ledger(runId))?.settled_at ? true : undefined), 15_000);
  };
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
  const chatLead = async (workspaceId: string, content: string) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    const res = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const runId = res.body.runId as string;
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runOf(runId)).status === 'running' ? true : undefined), 15_000);
    return runId;
  };

  /** The deployment's day before this suite: the day's cap is shared by every suite's workspaces, so it is put back after. */
  let dayBefore: Array<{ day: string; spent: string; held: string }> = [];

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    dayBefore = (await t.db.query(`SELECT "day"::text AS "day", "spent_cents" AS "spent", "held_cents" AS "held" FROM "included_spend_daily"`)).rows;
    // The ticks below look at every workspace: only this suite's routines take part.
    await t.db.query(`UPDATE "routines" SET "state" = 'paused' WHERE "state" = 'active'`);
    alex = await t.signUp('Alex Morgan');
    // Included AI is for verified addresses.
    await t.db.query(`UPDATE "users" SET "email_verified" = true WHERE "id" = $1`, [alex.userId]);
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
    const scheduler = t.app.get(RoutineSchedulerService);
    tick = (now) => scheduler.tick(now);
  });
  afterAll(async () => {
    await t?.db.query(`UPDATE "routines" SET "state" = 'paused'`).catch(() => undefined);
    // Later suites cap the deployment's day low: what this one spent there leaves with it.
    await t?.db.query(`DELETE FROM "included_spend_daily"`).catch(() => undefined);
    for (const row of dayBefore) {
      await t?.db.query(`INSERT INTO "included_spend_daily" ("day", "spent_cents", "held_cents") VALUES ($1, $2, $3)`, [row.day, row.spent, row.held]).catch(() => undefined);
    }
    await t?.close();
  });

  describe("a chat's two agents", () => {
    let ws: string;
    let lead: string;

    beforeAll(async () => {
      ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
      await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201);
    });

    it('gives back what the lead held while idle, so its agents get the slices it had left', async () => {
      lead = await chatLead(ws, 'Plan the Q4 push');
      expect((await runOf(lead)).model).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' });
      // Its first call: $1.57 as asked, the half of $5 it may take is more.
      expect(await firstCall(lead)).toMatchObject({ status: 200, body: { grantedCents: WORST } });
      // It cost $1.38; idle, the lead gives back the rest.
      expect(await release(lead, { spentCents: 138, keepCents: 0 })).toEqual({ status: 200, body: { releasedCents: 19, borrowedCents: 138, heldCents: 0 } });
      expect(await allowance(ws)).toEqual({ spent: 138, held: 0 });

      // The QA's slices: $5.00 less its $1.38, less $1.00 kept for combining, shared by two.
      const started = await swarms.start(await callerOf(ws, lead), {
        helpers: [
          { title: 'Pipeline review', instructions: 'Review the pipeline.', team: 'Sales', scope: { write: ['/Sales/pipeline'] } },
          { title: 'Win stories', instructions: 'Collect them.', team: 'Sales', scope: { write: ['/Sales/stories'] } },
        ],
      });
      const helpers = started.started.map((helper: Json) => helper.run.id as string);
      expect(await Promise.all(helpers.map(async (id: string) => (await ledger(id)).limit_cents))).toEqual([131, 131]);

      // Each helper's first call fits: less than it asked, at least its floor, so the proxy sends it with fewer tokens out.
      const first = await firstCall(helpers[0]);
      const second = await firstCall(helpers[1]);
      expect(first).toMatchObject({ status: 200, body: { grantedCents: 131 } });
      expect(second.status).toBe(200);
      expect(second.body.grantedCents).toBeGreaterThanOrEqual(FLOOR);
      expect((await allowance(ws)).held).toBeLessThanOrEqual(500 - 138);
      // They work, give back what they hold between calls, and finish; nothing stopped them.
      for (const helper of helpers) {
        expect(await release(helper, { spentCents: 22, keepCents: 0 })).toMatchObject({ status: 200, body: { heldCents: 0 } });
        await finish(helper, 22);
        expect((await runOf(helper)).status).toBe('finished');
        expect((await ledger(helper)).refused).toBeNull();
      }
      expect(await allowance(ws)).toEqual({ spent: 182, held: 0 });
    });

    it("refuses up front, saying why, when the pool can't give each agent a model call", async () => {
      const tight = await chatLead(ws, 'Write the Q4 notes');
      expect(await firstCall(tight)).toMatchObject({ status: 200 });
      expect(await release(tight, { spentCents: 330, keepCents: 0 })).toMatchObject({ status: 200, body: { borrowedCents: 330 } });
      // The month's allowance as if this lead's $3.30 were all of it, so the agents' own start checks pass.
      await t.db.query(`UPDATE "included_spend" SET "spent_cents" = 330, "held_cents" = 0 WHERE "workspace_id" = $1`, [ws]);
      const tasks = (await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length;
      // $1.70 left, $1.00 of it for combining: three agents would get $0.23 each, less than one call.
      await expect(
        swarms.start(await callerOf(ws, tight), {
          helpers: ['North', 'South', 'West'].map((name) => ({ title: `${name} accounts`, instructions: `Review ${name}.`, team: 'Sales', scope: { write: [`/Sales/${name}`] } })),
        }),
      ).rejects.toMatchObject({
        code: 'helper_budget',
        message: 'This run has $0.70 left for the agents it starts, and each needs at least $0.34 for one model call on claude-opus-5-5. Start fewer.',
      });
      expect((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length).toBe(tasks);
      // Two fit.
      const two = await swarms.start(await callerOf(ws, tight), {
        helpers: ['North', 'South'].map((name) => ({ title: `${name} accounts`, instructions: `Review ${name}.`, team: 'Sales', scope: { write: [`/Sales/${name}`] } })),
      });
      expect(two.started).toHaveLength(2);
    });
  });

  describe('a routine with lanes, then another routine', () => {
    let ws: string;
    let report: Json;
    let status: Json;
    const runOnce = async (routineId: string) => {
      const res = await alex.agent.post(`/v1/routines/${routineId}/run`);
      expect(res.status, JSON.stringify(res.body)).toBe(202);
      return res.body as Json;
    };
    const firing = async (routineId: string, firingId: string) => (await alex.agent.get(`/v1/routines/${routineId}/firings/${firingId}`).expect(200)).body as Json;
    const lanesOf = (row: Json) => (row.results as Json[]).map((result) => [result.lane?.name, result.state, result.reason ?? null]);
    const laneRuns = (row: Json) => (row.results as Json[]).filter((result) => result.run).map((result) => result.run.id as string);

    beforeAll(async () => {
      ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
      const team = async (name: string, color: string) => (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
      const studio = await team('Studio', 'indigo');
      const lanes = [await team('Fernway', 'violet'), await team('Hearth', 'red'), await team('Coppervale', 'saffron')];
      const create = async (body: Json) => {
        const res = await alex.agent.post(`/v1/workspaces/${ws}/routines`).send(body);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        return res.body as Json;
      };
      const weekly = [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }];
      report = await create({
        name: 'Monday client report',
        folder: { teamId: studio.id },
        instruction: "Write this week's report for {{lane}}.",
        triggers: weekly,
        lanes: lanes.map((lane) => ({ name: lane.name, folder: { teamId: lane.id } })),
      });
      status = await create({
        name: 'Weekly studio status',
        folder: { teamId: studio.id },
        instruction: "Sum up the studio's week.",
        triggers: weekly,
        action: { kind: 'task', title: 'Studio status, {{date}}', description: '', status: 'todo' },
      });
    });

    it("shares the allowance between the lanes' calls, so the next routine's run still gets a call", async () => {
      const fired = await runOnce(report.id);
      expect(lanesOf(fired)).toEqual([
        ['Fernway', 'running', null],
        ['Hearth', 'running', null],
        ['Coppervale', 'running', null],
      ]);
      const runs = laneRuns(fired);
      // Each lane's first call at once: half of what is left at most, never below its floor.
      const grants: number[] = [];
      for (const runId of runs) {
        const granted = await firstCall(runId);
        expect(granted.status, JSON.stringify(granted.body)).toBe(200);
        grants.push(granted.body.grantedCents);
      }
      expect(grants).toEqual([157, 157, 93]);

      // Weekly studio status starts and its first call is lent what is left: less than asked, more than its floor.
      const weekly = await runOnce(status.id);
      const weeklyRun = weekly.run.id as string;
      const lent = await firstCall(weeklyRun);
      expect(lent.status, JSON.stringify(lent.body)).toBe(200);
      expect(lent.body.grantedCents).toBe(46);
      expect(await allowance(ws)).toEqual({ spent: 0, held: 453 });

      // A call the room left can't fund waits: the refusal is retryable, and the run isn't stopped.
      const waiting = await borrow(runs[1]!, { spentCents: 0, minCents: 160, wantCents: 320 });
      expect(waiting.status).toBe(403);
      expect(waiting.body.error).toMatchObject({ code: 'included_spent', retryable: true });
      expect((await ledger(runs[1]!)).refused).toBeNull();

      // The lanes' calls end; idle, each gives back what it held. The waiting call then goes.
      for (const runId of runs) expect(await release(runId, { spentCents: 12, keepCents: 0 })).toMatchObject({ status: 200, body: { heldCents: 0 } });
      expect(await allowance(ws)).toEqual({ spent: 36, held: 46 });
      expect(await borrow(runs[1]!, { spentCents: 12, minCents: 160, wantCents: 320 })).toMatchObject({ status: 200 });

      for (const runId of [...runs, weeklyRun]) await finish(runId, 20);
      const done = await firing(report.id, fired.id);
      expect(lanesOf(done).map(([name, state]) => [name, state])).toEqual([
        ['Fernway', 'review'],
        ['Hearth', 'review'],
        ['Coppervale', 'review'],
      ]);
    });

    it('starts lanes only as far as the allowance can fund them: the rest wait, not fail', async () => {
      // $1.00 left this month: room for two lanes' calls at once, not three.
      await t.db.query(`UPDATE "included_spend" SET "spent_cents" = 400, "held_cents" = 0 WHERE "workspace_id" = $1`, [ws]);
      const fired = await runOnce(report.id);
      expect(lanesOf(fired)).toEqual([
        ['Fernway', 'running', null],
        ['Hearth', 'running', null],
        ['Coppervale', 'queued', null],
      ]);
      const [fernway] = laneRuns(fired);
      // The scheduler's tick tries again: still two going, so it still waits.
      await tick(new Date());
      expect(lanesOf(await firing(report.id, fired.id))[2]).toEqual(['Coppervale', 'queued', null]);
      // One ends: the waiting lane starts.
      await finish(fernway!, 10);
      const next = await eventually(async () => {
        await tick(new Date());
        const row = await firing(report.id, fired.id);
        return row.results[2].state === 'running' ? row : undefined;
      }, 15_000);
      for (const runId of laneRuns(next).slice(1)) await finish(runId, 10);
    });

    it("skips lanes once the month's allowance is spent, without counting a failure", async () => {
      await t.db.query(`UPDATE "included_spend" SET "spent_cents" = 490, "held_cents" = 0 WHERE "workspace_id" = $1`, [ws]);
      const fired = await alex.agent.post(`/v1/routines/${report.id}/run`);
      // Every lane skipped: Run now answers 409 still_running only for busy lanes; here the firing is recorded with its lanes skipped.
      const row = fired.status === 202 ? (fired.body as Json) : (await alex.agent.get(`/v1/routines/${report.id}/firings`).expect(200)).body[0];
      const detail = await firing(report.id, row.id);
      expect(lanesOf(detail)).toEqual([
        ['Fernway', 'skipped', 'budget_spent'],
        ['Hearth', 'skipped', 'budget_spent'],
        ['Coppervale', 'skipped', 'budget_spent'],
      ]);
      expect((await alex.agent.get(`/v1/routines/${report.id}`).expect(200)).body.state).toBe('active');
    });
  });
});
