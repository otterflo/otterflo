// Spend controls end to end (contracts/spend.md), with the test playing the runner: it reads a
// run's context, borrows slices from /internal/runs/:runId/spend/borrow and ends runs on
// otterflo:run-events, whose last event settles them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('spend controls (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let dana: Person;
  let ws: string;
  let marketing: { id: string; rootId: string };
  let general: { id: string; rootId: string };

  const join = async (person: Person, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const newTask = async (title: string, teamId = marketing.id) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId, title }).expect(201)).body.id as string;
  const start = (person: Person, taskId: string, body: Json = {}) => person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', ...body });
  const internal = (path: string, body?: Json) =>
    fetch(`${t.url}/internal/runs/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  const contextOf = async (runId: string): Promise<Json> => (await (await internal(`${runId}/context`)).json()) as Json;
  const borrow = async (runId: string, body: Json) => {
    const res = await internal(`${runId}/spend/borrow`, body);
    return { status: res.status, body: (await res.json()) as Json };
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const settled = (runId: string) =>
    eventually(async () => {
      const rows = (await t.db.query(`SELECT settled_at FROM run_spend WHERE run_id = $1`, [runId])).rows;
      return rows[0]?.settled_at ? true : undefined;
    }).catch(async (error: unknown) => {
      const run = (await t.db.query(`SELECT status, finished_at, ended_hook_at, ended_hook_attempts, last_seq FROM runs WHERE id = $1`, [runId])).rows[0];
      const spend = (await t.db.query(`SELECT * FROM run_spend WHERE run_id = $1`, [runId])).rows[0];
      const events = (await t.db.query(`SELECT seq, type FROM run_events WHERE run_id = $1`, [runId])).rows;
      throw new Error(`${String(error)}: ${JSON.stringify({ run, spend, events })}`);
    });
  /** Ends a run as the runner would, with what it cost, and waits for its spend to settle. */
  const finish = async (runId: string, costCents: number) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 1000, outputTokens: 100, costCents }, changedFiles: [] });
    await settled(runId);
  };
  const budgets = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/budgets`).expect(200)).body as Json;
  const setBudget = async (body: Json) => (await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send(body).expect(200)).body as Json;
  const notices = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/inbox/budgets`).expect(200)).body as Json[];
  const totals = async (scope: string, subjectId: string) =>
    (
      await t.db.query(`SELECT spent_cents::float AS spent, held_cents::float AS held FROM spend_totals WHERE workspace_id = $1 AND scope = $2 AND subject_id = $3`, [
        ws,
        scope,
        subjectId,
      ])
    ).rows[0] as { spent: number; held: number } | undefined;

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await join(await t.signUp('Casey Carter'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    general = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body[0];
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('caps the run budget a member may ask for, and only owners change the caps', async () => {
    const settings = (await casey.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body;
    expect(settings.runBudgetCaps).toEqual({ member: 500, admin: 5_000, owner: 100_000 });

    const taskId = await newTask('Draft launch emails');
    const refused = await start(casey, taskId, { budget: { maxCostCents: 2_000 } }).expect(403);
    expect(refused.body.error).toEqual({
      code: 'run_budget_over_cap',
      message: "Members can start runs of up to $5.00, so this run can't have $20.00. Ask an owner to raise the cap, or start this one with less.",
      role: 'member',
      capCents: 500,
      requestedCents: 2_000,
    });
    // Nothing started: the task is free for the next run.
    const allowed = (await start(casey, taskId, { budget: { maxCostCents: 400 } }).expect(201)).body;
    expect(allowed.budget.maxCostCents).toBe(400);
    await finish(allowed.id, 0);

    // Admins can't change the caps; owners can.
    await dana.agent
      .patch(`/v1/workspaces/${ws}/agent-settings`)
      .send({ runBudgetCaps: { member: 3_000 } })
      .expect(403);
    const changed = (
      await alex.agent
        .patch(`/v1/workspaces/${ws}/agent-settings`)
        .send({ runBudgetCaps: { member: 3_000 } })
        .expect(200)
    ).body;
    expect(changed.runBudgetCaps).toEqual({ member: 3_000, admin: 5_000, owner: 100_000 });
    const bigger = (await start(casey, taskId, { budget: { maxCostCents: 2_000 } }).expect(201)).body;
    await finish(bigger.id, 0);
    // An admin's cap is $50.
    expect((await start(dana, taskId, { budget: { maxCostCents: 5_001 } }).expect(403)).body.error.code).toBe('run_budget_over_cap');
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ runBudgetCaps: null }).expect(200);
  });

  it("refuses a run once its team's budget is spent, and tells the owners and admins", async () => {
    const budget = await setBudget({ scope: 'team', teamId: marketing.id, limitCents: 100 });
    expect(budget).toMatchObject({ scope: 'team', team: { id: marketing.id, name: 'Marketing' }, name: 'Marketing', limitCents: 100, spentCents: 0, percent: 0 });

    const taskId = await newTask('Plan the webinar');
    const run = (await start(alex, taskId).expect(201)).body;
    const ctx = await contextOf(run.id);
    expect(ctx.spend).toEqual({ borrow: true, sliceCents: 100 });

    // The proxy borrows a slice before its first call; the team's budget can give a dollar.
    expect(await borrow(run.id, { spentCents: 0, minCents: 2, wantCents: 100 })).toEqual({
      status: 200,
      body: { grantedCents: 100, borrowedCents: 100, heldCents: 100 },
    });
    // Nothing is left for another slice: refused, naming the budget.
    const refused = await borrow(run.id, { spentCents: 40, minCents: 70, wantCents: 100 });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'budget_spent',
      budget: { id: budget.id, scope: 'team', name: 'Marketing', teamId: marketing.id },
      month: budget.month,
      limitCents: 100,
      spentCents: 40,
      heldCents: 60,
      summary: `Marketing's budget for ${monthName(budget.month)} is spent.`,
    });
    await finish(run.id, 100);
    expect(await totals('team', marketing.id)).toEqual({ spent: 100, held: 0 });

    // A run on the spent budget doesn't start.
    const other = await newTask('Design the banner');
    const blocked = await start(alex, other).expect(403);
    expect(blocked.body.error).toEqual({
      code: 'budget_spent',
      message: `Marketing's budget for ${monthName(budget.month)} is spent: $1.00 of $1.00. An owner or admin can raise it.`,
      budget: { id: budget.id, scope: 'team', name: 'Marketing', teamId: marketing.id, userId: null },
      month: budget.month,
      limitCents: 100,
      spentCents: 100,
      heldCents: 0,
      requestable: true,
    });
    // A run in another team isn't charged to Marketing.
    const lunch = (await start(alex, await newTask('Order team lunch', general.id)).expect(201)).body;
    await finish(lunch.id, 0);

    // The owners and admins have the item; members don't.
    for (const person of [alex, dana]) {
      const items = await notices(person);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'budget_spent', budget: { id: budget.id, name: 'Marketing' }, month: budget.month, limitCents: 100, doneAt: null });
    }
    expect(await notices(casey)).toEqual([]);
    // Each marks their own done.
    const done = (await dana.agent.post(`/v1/workspaces/${ws}/inbox/budgets/done`).send({ all: true }).expect(200)).body;
    expect(done.noticeIds).toHaveLength(1);
    expect((await notices(dana))[0].doneAt).not.toBeNull();
    expect((await notices(alex))[0].doneAt).toBeNull();

    // Raising the limit lets runs start again.
    await setBudget({ scope: 'team', teamId: marketing.id, limitCents: 10_000 });
    const again = (await start(alex, other).expect(201)).body;
    await finish(again.id, 0);
  });

  it("sends the 80% item for a person's budget, charging a chat run to its person and the workspace", async () => {
    const budget = await setBudget({ scope: 'person', userId: casey.userId, limitCents: 500 });
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const message = (
      await casey.agent
        .post(`/v1/chats/${chatId}/messages`)
        .send({ content: 'Summarize the plan.', agent: { id: 'otterflo' } })
        .expect(201)
    ).body;
    const runId = message.runId as string;
    const charge = (await t.db.query(`SELECT user_id, team_id, money FROM run_spend WHERE run_id = $1`, [runId])).rows[0];
    expect(charge).toEqual({ user_id: casey.userId, team_id: null, money: true });

    expect((await borrow(runId, { spentCents: 0, minCents: 5, wantCents: 100 })).body.grantedCents).toBe(100);
    // Spend reported while the run goes counts before it ends.
    expect((await borrow(runId, { spentCents: 99.5, minCents: 5, wantCents: 300 })).body).toEqual({ grantedCents: 300, borrowedCents: 400, heldCents: 300.5 });
    expect((await budgets(casey)).budgets.find((found: Json) => found.id === budget.id)).toMatchObject({ spentCents: 99.5, heldCents: 300.5 });
    await finish(runId, 400);

    expect((await budgets(dana)).budgets.find((found: Json) => found.id === budget.id)).toMatchObject({ spentCents: 400, heldCents: 0, percent: 80 });
    // The Inbox item comes once the run's spend settled, just after its ledger row says so.
    const warning = await eventually(async () => (await notices(alex)).find((item) => item.budget.id === budget.id));
    expect(warning).toMatchObject({ kind: 'budget_warning', budget: { scope: 'person', name: 'Casey Carter', userId: casey.userId }, limitCents: 500, spentCents: 400 });
    // Casey's chat run charged him and the workspace, not a team.
    expect(await totals('person', casey.userId)).toMatchObject({ spent: 400, held: 0 });
    expect(await totals('workspace', ws)).toMatchObject({ held: 0 });
  });

  it('shows members their own usage and owners and admins the workspace', async () => {
    const mine = (await casey.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body;
    expect(mine.scope).toBe('own');
    expect(mine.byPerson.map((group: Json) => group.person.name)).toEqual(['Casey Carter']);
    expect(mine.totals).toMatchObject({ costCents: 400, runs: 3 });
    expect(mine.topRuns[0]).toMatchObject({ kind: 'chat', costCents: 400, contentHidden: false, person: { name: 'Casey Carter' }, team: null });

    const all = (await dana.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body;
    expect(all.scope).toBe('workspace');
    expect(all.totals).toMatchObject({ costCents: 500, heldCents: 0 });
    expect(all.byPerson.map((group: Json) => [group.person.name, group.costCents])).toEqual([
      ['Casey Carter', 400],
      ['Alex Morgan', 100],
    ]);
    expect(all.byTeam.map((group: Json) => [group.team?.name ?? null, group.costCents])).toEqual([
      [null, 400],
      ['Marketing', 100],
      ['General', 0],
    ]);
    expect(all.byAgent).toEqual([expect.objectContaining({ agent: { id: 'otterflo', name: 'Otterflo' }, costCents: 500 })]);
    // An admin sees what Casey's chat run cost, not its chat.
    expect(all.topRuns[0]).toMatchObject({ kind: 'chat', costCents: 400, chatId: null, contentHidden: true });

    await casey.agent.get(`/v1/workspaces/${ws}/usage?month=2026-13`).expect(400);
    const past = (await dana.agent.get(`/v1/workspaces/${ws}/usage?month=2020-01`).expect(200)).body;
    expect(past.totals.runs).toBe(0);
  });

  it('lets only one of two runs racing for the last slice have it', async () => {
    await setBudget({ scope: 'person', userId: dana.userId, limitCents: 100 });
    for (let round = 0; round < 5; round++) {
      const runs = await Promise.all([1, 2].map(async (n) => (await start(dana, await newTask(`Race ${round}.${n}`, general.id)).expect(201)).body.id as string));
      const answers = await Promise.all(runs.map((runId) => borrow(runId, { spentCents: 0, minCents: 60, wantCents: 100 })));
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 403]);
      expect(answers.find((answer) => answer.status === 200)!.body.grantedCents).toBe(100);
      expect(await totals('person', dana.userId)).toEqual({ spent: 0, held: 100 });
      // Neither spent anything: settling gives the slice back.
      for (const runId of runs) await finish(runId, 0);
      expect(await totals('person', dana.userId)).toEqual({ spent: 0, held: 0 });
    }
  });

  it('charges a run whose runner stopped what it reported spent, never what it held, once', async () => {
    const run = (await start(dana, await newTask('Interrupted', general.id)).expect(201)).body;
    expect((await borrow(run.id, { spentCents: 0, minCents: 30, wantCents: 30 })).body.grantedCents).toBe(30);
    // Its calls cost 12 so far, reported with its next borrow.
    expect((await borrow(run.id, { spentCents: 12, minCents: 1, wantCents: 1 })).status).toBe(200);
    await emit(run.id, 'run.failed', { error: "The runner stopped while Otterflo was working on this run. It can't pick up where it left off yet, so start the run again." });
    await settled(run.id);
    // Its usage never came: it is charged what it reported, and the rest of its hold goes back (contracts/spend.md, "Settling").
    expect(await totals('person', dana.userId)).toEqual({ spent: 12, held: 0 });
    // Settling again (the run-ended listeners are called at least once) changes nothing.
    const { RunSpendService } = await import('../src/runs/services/run-spend.service.js');
    expect(await t.app.get(RunSpendService).settle(run.id)).toBe(false);
    expect(await totals('person', dana.userId)).toEqual({ spent: 12, held: 0 });
    // An ended run borrows no more.
    expect((await borrow(run.id, { spentCents: 30, minCents: 1, wantCents: 100 })).status).toBe(409);
  });

  it('refuses a model without a price while a budget charges the run, until an admin prices it', async () => {
    const model = { provider: 'openai-compatible', id: 'llama3.3:70b' };
    const taskId = await newTask('Local model', general.id);
    // Dana's own budget charges her runs.
    const refused = await start(dana, taskId, { model }).expect(400);
    expect(refused.body.error).toMatchObject({ code: 'model_unpriced', provider: 'openai-compatible', model: 'llama3.3:70b' });

    await casey.agent
      .put(`/v1/workspaces/${ws}/model-prices`)
      .send({ provider: 'openai-compatible', model: 'llama3.3:70b', inputUsdPerMTok: 0.6, outputUsdPerMTok: 2.4 })
      .expect(403);
    const price = (
      await dana.agent
        .put(`/v1/workspaces/${ws}/model-prices`)
        .send({ provider: 'openai-compatible', model: 'llama3.3:70b', inputUsdPerMTok: 0.6, outputUsdPerMTok: 2.4 })
        .expect(200)
    ).body;
    expect(price).toMatchObject({ model: 'llama3.3:70b', inputUsdPerMTok: 0.6, outputUsdPerMTok: 2.4, cachedInputUsdPerMTok: null, updatedBy: { name: 'Dana Brooks' } });
    const run = (await start(dana, taskId, { model }).expect(201)).body;
    expect((await contextOf(run.id)).model.prices).toEqual([{ model: 'llama3.3:70b', input: 0.6, output: 2.4, cachedInput: null }]);
    await finish(run.id, 0);
    await dana.agent.delete(`/v1/workspaces/${ws}/model-prices/${price.id}`).expect(204);
  });

  it('lists budgets for members as they charge them, and checks who may set them', async () => {
    const forCasey = (await budgets(casey)).budgets.map((budget: Json) => budget.name);
    // Casey sees Marketing's (his team) and his own, not Dana's.
    expect(forCasey).toEqual(['Marketing', 'Casey Carter']);
    expect((await budgets(dana)).budgets).toHaveLength(3);
    await casey.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'workspace', limitCents: 100 }).expect(403);
    await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'team', limitCents: 100 }).expect(400);
    await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'workspace', teamId: marketing.id, limitCents: 100 }).expect(400);
    const workspace = await setBudget({ scope: 'workspace', limitCents: 1_000_000 });
    expect((await setBudget({ scope: 'workspace', limitCents: 2_000_000 })).id).toBe(workspace.id);
    await alex.agent.delete(`/v1/workspaces/${ws}/budgets/${workspace.id}`).expect(204);
    await alex.agent.delete(`/v1/workspaces/${ws}/budgets/${workspace.id}`).expect(404);
  });
});

function monthName(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
}
