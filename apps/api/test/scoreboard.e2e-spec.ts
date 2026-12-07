// The server admins' scoreboard (contracts/product-api.md, "Scoreboard (server admins)"), on a self-hosted server.
// Its counts are the deployment's, and the suites before this one left people and runs behind, so each check compares
// the scoreboard before and after the rows it adds (the suites run one at a time).
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

const OPERATOR = `operator.${Date.now().toString(36)}@otterflo.example`;
const MINUTE = 60_000;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('the scoreboard (e2e)', () => {
  let t: TestApp;
  let operator: Person;
  let alex: Person;
  let acme: { id: string; slug: string };

  beforeAll(async () => {
    t = await startTestApp({
      env: {
        SERVER_ADMIN_EMAILS: OPERATOR,
        // Included models, so the included caps have an allowance to reach.
        INCLUDED_MODELS_PROVIDER: 'openai-compatible',
        INCLUDED_MODELS: 'scripted-model',
        INCLUDED_MODELS_BASE_URL: 'http://127.0.0.1:9/v1',
        INCLUDED_MONTHLY_CENTS: '500',
        INCLUDED_DAILY_CENTS: '10000',
      },
    });
    alex = await t.signUp('Alex Morgan');
    acme = await t.createWorkspace(alex.agent, 'Acme');
    const browser = t.browser();
    const signed = await browser.post('/api/auth/sign-up/email').send({ name: 'Dana Brooks', email: OPERATOR, password: 'correct-horse-battery-staple' }).expect(200);
    await t.db.query(`UPDATE "users" SET "email_verified" = true WHERE "id" = $1`, [signed.body.user.id]);
    operator = { agent: browser, userId: signed.body.user.id, email: OPERATOR };
  });
  afterAll(async () => {
    await t?.close();
  });

  const read = async (days = 7): Promise<Json> => (await operator.agent.get(`/v1/server/scoreboard?days=${days}`).expect(200)).body;

  /** A run that already ended, as the runner's events would have left it. */
  const run = (fields: { workspaceId: string; startedBy: string; status: 'finished' | 'failed' | 'stopped'; error?: string; summary?: string; createdAt?: Date; finishedAt?: Date; routineId?: string }) =>
    t.db.query(
      `INSERT INTO "runs" ("kind", "agent", "model", "budget", "instruction", "workspace_id", "started_by", "status", "error", "summary", "created_at", "finished_at", "routine_id")
       VALUES ('chat', $1, $2, $3, 'Seeded for the scoreboard', $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        { id: 'opencode', name: 'OpenCode', harness: 'opencode' },
        { provider: 'openai', id: 'gpt-6-luna' },
        { maxCostCents: 100, maxMinutes: 30 },
        fields.workspaceId,
        fields.startedBy,
        fields.status,
        fields.error ?? null,
        fields.summary ?? null,
        fields.createdAt ?? new Date(),
        fields.finishedAt ?? new Date(),
        fields.routineId ?? null,
      ],
    );

  it("is for the server's admins only, signed in, and GET /v1/me says who they are", async () => {
    await alex.agent.get('/v1/server/scoreboard').expect(403);
    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await request(t.url).get('/v1/server/scoreboard').set('authorization', `Bearer ${key}`).expect(403);
    expect((await request(t.url).get('/v1/me').set('authorization', `Bearer ${key}`).expect(200)).body.serverAdmin).toBe(false);
    expect((await alex.agent.get('/v1/me').expect(200)).body.serverAdmin).toBe(false);
    expect((await operator.agent.get('/v1/me').expect(200)).body.serverAdmin).toBe(true);
    await operator.agent.get('/v1/server/scoreboard?days=6').expect(400);
    await operator.agent.get('/v1/server/scoreboard?days=91').expect(400);
  });

  it('has the shape of the contract, with a day for each day of the window', async () => {
    const board = await read(30);
    expect(board).toMatchObject({ days: 30, since: expect.stringMatching(/T00:00:00\.000Z$/), generatedAt: expect.any(String) });
    expect(board.signups.byDay).toHaveLength(30);
    expect(board.signups.byDay.at(-1).day).toBe(new Date().toISOString().slice(0, 10));
    expect(board.onboarding.map((step: Json) => step.step)).toEqual(['signed_up', 'company', 'teams', 'people', 'tools', 'finished', 'first_answer']);
    expect(board.caps.map((cap: Json) => cap.cap)).toEqual(['run_spending_limit', 'run_time_limit', 'spend_budget', 'budget_reached', 'included_month', 'included_day', 'sandbox_time', 'routine_skips']);
    expect(board.weeklyActive.weeks).toHaveLength(4);
  });

  it('counts sign-ups, onboarding, first answers, active people, failed runs by reason and caps, with no content', async () => {
    const before = await read();
    const now = Date.now();

    // Two new people: Sam got as far as People in onboarding and his first run finished a minute after he signed up;
    // Casey finished onboarding and had a Search answer first.
    const sam = await t.signUp('Sam Taylor');
    const casey = await t.signUp('Casey Foster');
    const samWs = await t.createWorkspace(sam.agent, 'Sam Studio');
    const caseyWs = await t.createWorkspace(casey.agent, 'Casey Co');
    await t.db.query(`UPDATE "users" SET "created_at" = $2 WHERE "id" = $1`, [sam.userId, new Date(now - 3 * MINUTE)]);
    await t.db.query(`UPDATE "users" SET "created_at" = $2 WHERE "id" = $1`, [casey.userId, new Date(now - 10 * MINUTE)]);
    const onboarding = (workspaceId: string, startedBy: string, steps: Json, done: boolean) =>
      t.db.query(
        `INSERT INTO "workspace_onboarding" ("workspace_id", "started_by", "step", "steps", "company", "signed_up_at", "finished_at", "first_answer_at")
         VALUES ($1, $2, $3, $4, '{}', now(), $5, $5)`,
        [workspaceId, startedBy, done ? 'finished' : 'people', steps, done ? new Date() : null],
      );
    await onboarding(samWs.id, sam.userId, { company: 'done', teams: 'skipped', people: 'pending', tools: 'pending' }, false);
    await onboarding(caseyWs.id, casey.userId, { company: 'done', teams: 'done', people: 'done', tools: 'skipped' }, true);
    await run({ workspaceId: samWs.id, startedBy: sam.userId, status: 'finished', createdAt: new Date(now - 2 * MINUTE), finishedAt: new Date(now - 2 * MINUTE) });
    await t.db.query(
      `INSERT INTO "search_answers" ("id", "workspace_id", "user_id", "model", "status", "month", "created_at", "settled_at")
       VALUES ($1, $2, $3, '{"provider":"openai","id":"gpt-6-luna"}', 'finished', date_trunc('month', now())::date, $4, $4)`,
      [randomUUID(), caseyWs.id, casey.userId, new Date(now - 5 * MINUTE)],
    );

    // Active people: Sam changed a file himself 8 days ago (last week), and an agent changed one for Casey in Sam's
    // workspace (which never counts). A routine's run doesn't count either.
    const activity = (workspaceId: string, seq: number, by: Json, at: Date) =>
      t.db.query(`INSERT INTO "activity" ("workspace_id", "seq", "event", "received_at") VALUES ($1, $2, $3, $4)`, [workspaceId, seq, { kind: 'update', by }, at]);
    await activity(samWs.id, 900_001, { userId: sam.userId, name: 'Sam Taylor', agent: null, runId: null }, new Date(now - 8 * 24 * 60 * MINUTE));
    await activity(samWs.id, 900_002, { userId: casey.userId, name: 'Casey Foster', agent: { id: 'claude-code', name: 'Claude Code' }, runId: null }, new Date(now - MINUTE));
    // Nor do people who aren't members: Casey's own change in Sam's workspace, a script's, and Sam's runs and messages
    // there counted twice over (one person once a week, however much they did).
    await activity(samWs.id, 900_003, { userId: casey.userId, name: 'Casey Foster', agent: null, runId: null }, new Date(now - MINUTE));
    await activity(samWs.id, 900_004, { userId: randomUUID(), name: 'Demo seed', agent: null, runId: null }, new Date(now - MINUTE));
    await activity(samWs.id, 900_005, { userId: 'system', name: 'Otterflo', agent: null, runId: null }, new Date(now - MINUTE));
    await activity(samWs.id, 900_006, { userId: sam.userId, name: 'Sam Taylor', agent: null, runId: null }, new Date(now - MINUTE));

    // Failed and stopped runs, with the runner's own words.
    await run({ workspaceId: samWs.id, startedBy: sam.userId, status: 'failed', error: 'The run failed: E2B answered 429 to making a sandbox: rate limit exceeded' });
    await run({ workspaceId: samWs.id, startedBy: sam.userId, status: 'failed', error: 'No runner picked up this run within 10 minutes.' });
    await run({ workspaceId: caseyWs.id, startedBy: casey.userId, status: 'stopped', summary: 'Stopped: the run reached its time limit of 30 minutes.' });

    // Caps: Sam's workspace used up its included AI this month, the deployment its included AI today, and Casey's
    // workspace is out of sandbox time (an overage one isn't).
    await t.db.query(`INSERT INTO "included_spend" ("workspace_id", "month", "spent_cents") VALUES ($1, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 600)`, [samWs.id]);
    const dayBelow = !(await t.db.query(`SELECT 1 FROM "included_spend_daily" WHERE "day" = (now() AT TIME ZONE 'UTC')::date AND "spent_cents" >= 10000`)).rowCount;
    await t.db.query(
      `INSERT INTO "included_spend_daily" ("day", "spent_cents") VALUES ((now() AT TIME ZONE 'UTC')::date, 20000)
       ON CONFLICT ("day") DO UPDATE SET "spent_cents" = 20000`,
    );
    const limit = (scope: string, overage: boolean, capReached: boolean) =>
      t.db.query(`INSERT INTO "sandbox_time_limits" ("scope", "state", "overage", "cap_reached", "resets_at") VALUES ($1, 'reached', $2, $3, now() + interval '1 day')`, [
        scope,
        overage,
        capReached,
      ]);
    await limit(caseyWs.id, false, true);
    await limit(samWs.id, true, false);

    const after = await read();
    const delta = (pick: (board: Json) => number) => pick(after) - pick(before);
    const signedUpOn = [new Date(now - 3 * MINUTE), new Date(now - 10 * MINUTE)].map((at) => at.toISOString().slice(0, 10));
    const days = (board: Json) => board.signups.byDay.filter((entry: Json) => signedUpOn.includes(entry.day)).reduce((sum: number, entry: Json) => sum + entry.count, 0);
    const step = (name: string) => (board: Json) => board.onboarding.find((entry: Json) => entry.step === name).people;
    const reason = (name: string) => (board: Json) => board.failedRuns.byReason.find((entry: Json) => entry.reason === name)?.count ?? 0;
    const cap = (name: string) => (board: Json) => board.caps.find((entry: Json) => entry.cap === name).count;

    expect(delta((board) => board.signups.total)).toBe(2);
    expect(delta(days)).toBe(2);
    // Both got a first answer (Sam's run, Casey's Search answer): the funnel's last step and time to first answer
    // count it the same way, over the same people.
    expect(['signed_up', 'company', 'teams', 'people', 'tools', 'finished', 'first_answer'].map((name) => delta(step(name)))).toEqual([2, 2, 2, 2, 1, 1, 2]);
    expect(delta((board) => board.firstAnswer.people)).toBe(2);
    expect(delta((board) => board.firstAnswer.answered)).toBe(2);
    for (const board of [before, after]) {
      expect(step('first_answer')(board)).toBe(board.firstAnswer.answered);
      expect(step('signed_up')(board)).toBe(board.firstAnswer.people);
    }
    expect(after.firstAnswer.medianSeconds).toEqual(expect.any(Number));

    const listed = (id: string) => after.weeklyActive.workspaces.find((workspace: Json) => workspace.id === id);
    expect(listed(samWs.id)).toMatchObject({ name: 'Sam Studio', slug: samWs.slug, members: 1, active: [1, 1, 0, 0] });
    expect(listed(caseyWs.id)).toMatchObject({ name: 'Casey Co', members: 1, active: [1, 0, 0, 0] });

    expect(delta((board) => board.failedRuns.ended)).toBe(4);
    expect(delta((board) => board.failedRuns.failed)).toBe(2);
    expect(delta(reason('sandbox'))).toBe(1);
    expect(delta(reason('not_picked_up'))).toBe(1);

    expect(delta(cap('run_time_limit'))).toBe(1);
    expect(delta(cap('run_spending_limit'))).toBe(0);
    expect(delta(cap('included_month'))).toBe(1);
    expect(delta(cap('included_day'))).toBe(dayBelow ? 1 : 0);
    expect(delta(cap('sandbox_time'))).toBe(1);

    // Nothing of what people wrote or what failed, in words.
    const text = JSON.stringify(after);
    for (const words of ['E2B answered', 'Stopped:', 'Seeded for the scoreboard', 'rate limit exceeded']) expect(text).not.toContain(words);
  });

  it("takes no feedback here: a self-hosted server's Help menu links out", async () => {
    await alex.agent.post('/v1/feedback').send({ kind: 'bug', message: 'Hello' }).expect(404);
  });
});
