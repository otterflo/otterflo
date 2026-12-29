// Asking to go over a monthly budget end to end (contracts/spend.md, "Asking to go over"): Allow
// this run, Raise the budget, Deny, expiry and who may answer. The test plays the runner, as
// spend.e2e-spec.ts does: it borrows slices and ends runs on otterflo:run-events.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TaskRunsService } from '../src/runs/services/task-runs.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('asking to go over a budget (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let dana: Person;
  let sam: Person;
  let ws: string;
  let marketing: { id: string };
  let sales: { id: string };
  let development: { id: string };

  const join = async (person: Person, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const addToTeam = (teamId: string, person: Person) => alex.agent.post(`/v1/workspaces/${ws}/teams/${teamId}/members`).send({ userId: person.userId }).expect(204);
  const newTask = async (title: string, teamId: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId, title }).expect(201)).body.id as string;
  const start = (person: Person, taskId: string, body: Json = {}) => person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', ...body });
  const internal = (path: string, body?: Json) =>
    fetch(`${t.url}/internal/runs/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  const borrow = async (runId: string, body: Json) => {
    const res = await internal(`${runId}/spend/borrow`, body);
    return { status: res.status, body: (await res.json()) as Json };
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const settled = (runId: string) =>
    eventually(async () => {
      const rows = (await t.db.query(`SELECT settled_at FROM run_spend WHERE run_id = $1`, [runId])).rows;
      return rows[0]?.settled_at ? true : undefined;
    });
  const finish = async (runId: string, costCents: number, status = 'finished') => {
    await emit(runId, 'run.finished', { status, summary: 'Done.', usage: { inputTokens: 1000, outputTokens: 100, costCents }, changedFiles: [] });
    await settled(runId);
  };
  /** A run of `person` in `teamId` that spends `cents` of the team's budget. */
  const spend = async (person: Person, teamId: string, cents: number) => {
    const run = (await start(person, await newTask('Spend it', teamId)).expect(201)).body;
    expect((await borrow(run.id, { spentCents: 0, minCents: 1, wantCents: cents })).status).toBe(200);
    await finish(run.id, cents);
  };
  const setBudget = async (body: Json) => (await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send(body).expect(200)).body as Json;
  const budget = async (person: Person, id: string, month?: string) =>
    ((await person.agent.get(`/v1/workspaces/${ws}/budgets${month ? `?month=${month}` : ''}`).expect(200)).body.budgets as Json[]).find((found) => found.id === id);
  const ask = (person: Person, body: Json) => person.agent.post(`/v1/workspaces/${ws}/spend/requests`).send(body);
  const decide = (person: Person, requestId: string, body: Json) => person.agent.post(`/v1/workspaces/${ws}/spend/requests/${requestId}/decision`).send(body);
  const inbox = async (person: Person, status = 'all') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/spend-requests?status=${status}`).expect(200)).body as Json[];
  const totals = async (scope: string, subjectId: string) =>
    (await t.db.query(`SELECT spent_cents::float AS spent, held_cents::float AS held FROM spend_totals WHERE workspace_id = $1 AND scope = $2 AND subject_id = $3`, [ws, scope, subjectId]))
      .rows[0] as { spent: number; held: number };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Software')).id;
    casey = await join(await t.signUp('Casey Carter'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'indigo' }).expect(201)).body;
    development = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Development', color: 'magenta' }).expect(201)).body;
    await addToTeam(marketing.id, casey);
    await addToTeam(sales.id, sam);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('lets an owner or admin allow one run past a spent budget, by at most its person’s cap', async () => {
    const team = await setBudget({ scope: 'team', teamId: marketing.id, limitCents: 100 });
    // Alex's run went over: it cost more than it borrowed, so Marketing spent $3.00 of $1.00.
    const first = (await start(alex, await newTask('Draft launch emails', marketing.id)).expect(201)).body;
    expect((await borrow(first.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    await finish(first.id, 300);

    const taskId = await newTask('Finish the pricing FAQ', marketing.id);
    const refused = await start(casey, taskId).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'budget_spent', budget: { id: team.id }, requestable: true });

    const asked = await ask(casey, { task: { taskId, agent: 'otterflo' } }).expect(201);
    const request = asked.body as Json;
    expect(request).toMatchObject({
      status: 'pending',
      role: 'asker',
      budget: { id: team.id, scope: 'team', name: 'Marketing', teamId: marketing.id, limitCents: 100, raisedCents: 0, spentCents: 300 },
      askedBy: { userId: casey.userId, name: 'Casey Carter' },
      run: { kind: 'task', taskId, title: 'Finish the pricing FAQ', agent: { id: 'otterflo', name: 'Otterflo' }, maxCostCents: 500, maxMinutes: 30, stoppedRunId: null, content: null },
      allowCents: 500,
      spenders: [],
      decidedBy: null,
      startedRunId: null,
    });
    expect(new Date(request.expiresAt).getTime() - new Date(request.createdAt).getTime()).toBe(7 * 24 * 3_600_000);
    // Asking again answers the same request.
    expect((await ask(casey, { task: { taskId, agent: 'otterflo' } }).expect(200)).body.id).toBe(request.id);

    // Owners and admins see it to answer, with who spent the budget; other members don't.
    const forDana = (await inbox(dana, 'open')).find((item) => item.id === request.id);
    expect(forDana).toMatchObject({ role: 'approver', spenders: [{ userId: alex.userId, name: 'Alex Morgan', spentCents: 300 }] });
    expect(await inbox(sam)).toEqual([]);
    expect((await inbox(casey, 'open')).map((item) => [item.id, item.role, item.status])).toEqual([[request.id, 'asker', 'pending']]);

    // Only owners and admins, signed in, and never the asker.
    await decide(sam, request.id, { decision: 'allow' }).expect(404);
    expect((await decide(casey, request.id, { decision: 'allow' }).expect(403)).body.error.message).toMatch(/your own request/);
    const key = (await dana.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await t.browser().post(`/v1/workspaces/${ws}/spend/requests/${request.id}/decision`).set('Authorization', `Bearer ${key}`).send({ decision: 'allow' }).expect(403);
    await decide(dana, request.id, { decision: 'allow', amountCents: 100 }).expect(400);

    const allowed = (await decide(dana, request.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(allowed).toMatchObject({ status: 'allowed', role: 'approver', allowCents: 500, decidedBy: { userId: dana.userId, name: 'Dana Brooks' }, startedRunId: expect.any(String) });
    await decide(alex, request.id, { decision: 'allow' }).expect(409);
    const runId = allowed.startedRunId as string;
    const run = (await casey.agent.get(`/v1/runs/${runId}`).expect(200)).body;
    expect(run).toMatchObject({ kind: 'task', taskId, startedBy: { userId: casey.userId } });
    // The grant is recorded, with the run it went to.
    const grants = (await t.db.query(`SELECT kind, amount_cents, run_id, request_id, granted_by FROM spend_grants WHERE request_id = $1`, [request.id])).rows;
    expect(grants).toEqual([{ kind: 'allow_run', amount_cents: 500, run_id: runId, request_id: request.id, granted_by: dana.userId }]);

    // The run borrows as if Marketing's limit were $1.00 + $5.00: $3.00 is spent, so $3.00 is left for it.
    expect((await borrow(runId, { spentCents: 0, minCents: 1, wantCents: 400 })).body).toEqual({ grantedCents: 300, borrowedCents: 300, heldCents: 300 });
    const more = await borrow(runId, { spentCents: 0, minCents: 1, wantCents: 100 });
    expect(more.status).toBe(403);
    expect(more.body.error).toMatchObject({ code: 'budget_spent', budget: { id: team.id } });
    expect(await totals('team', marketing.id)).toEqual({ spent: 300, held: 300 });
    // Everyone else stays refused.
    await start(alex, await newTask('Another', marketing.id)).expect(403);
    await finish(runId, 300);
    expect(await totals('team', marketing.id)).toEqual({ spent: 600, held: 0 });
    // The asker sees the outcome until they mark it done.
    expect((await inbox(casey, 'open')).map((item) => [item.id, item.status])).toEqual([[request.id, 'allowed']]);
    expect((await casey.agent.post(`/v1/workspaces/${ws}/inbox/spend-requests/done`).send({ all: true }).expect(200)).body).toEqual({ requestIds: [request.id] });
    expect(await inbox(casey, 'open')).toEqual([]);
  });

  it('raises a budget for this month only, and starts the run', async () => {
    const team = (await budget(alex, (await setBudget({ scope: 'team', teamId: marketing.id, limitCents: 100 })).id))!;
    const taskId = await newTask('Write the webinar invite', marketing.id);
    await start(casey, taskId).expect(403);
    const request = (await ask(casey, { task: { taskId, agent: 'otterflo', budget: { maxCostCents: 200 } } }).expect(201)).body as Json;
    expect(request.run.maxCostCents).toBe(200);
    await decide(dana, request.id, { decision: 'raise' }).expect(400);

    const raised = (await decide(alex, request.id, { decision: 'raise', amountCents: 1_000 }).expect(200)).body as Json;
    expect(raised).toMatchObject({ status: 'raised', raisedCents: 1_000, startError: null, startedRunId: expect.any(String), budget: { limitCents: 1_100, raisedCents: 1_000 } });
    await finish(raised.startedRunId, 0);

    const now = await budget(alex, team.id);
    expect(now).toMatchObject({ limitCents: 100, raisedCents: 1_000, spentCents: 600, percent: 54 });
    const next = new Date();
    next.setUTCMonth(next.getUTCMonth() + 1, 1);
    const nextMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
    expect(await budget(alex, team.id, nextMonth)).toMatchObject({ limitCents: 100, raisedCents: 0 });
    const grant = (await t.db.query(`SELECT kind, amount_cents, month::text AS month, granted_by FROM spend_grants WHERE request_id = $1`, [request.id])).rows;
    expect(grant).toEqual([{ kind: 'raise', amount_cents: 1_000, month: `${now!.month}-01`, granted_by: alex.userId }]);

    // Raising straight from the budget: owners and admins only.
    await casey.agent.post(`/v1/workspaces/${ws}/budgets/${team.id}/raise`).send({ amountCents: 500 }).expect(403);
    await dana.agent.post(`/v1/workspaces/${ws}/budgets/${team.id}/raise`).send({ amountCents: 0 }).expect(400);
    expect((await dana.agent.post(`/v1/workspaces/${ws}/budgets/${team.id}/raise`).send({ amountCents: 500 }).expect(200)).body).toMatchObject({
      limitCents: 100,
      raisedCents: 1_500,
    });
  });

  it('denies, expires, and tells the asker', async () => {
    const team = await setBudget({ scope: 'team', teamId: sales.id, limitCents: 100 });
    await spend(alex, sales.id, 100);
    const taskId = await newTask('Call the renewals list', sales.id);
    await start(sam, taskId).expect(403);

    const first = (await ask(sam, { task: { taskId, agent: 'otterflo' } }).expect(201)).body as Json;
    expect((await decide(dana, first.id, { decision: 'deny' }).expect(200)).body).toMatchObject({ status: 'denied', decidedBy: { name: 'Dana Brooks' }, startedRunId: null });
    expect((await inbox(dana, 'handled')).map((item) => item.id)).toContain(first.id);
    expect((await inbox(alex, 'open')).map((item) => item.id)).not.toContain(first.id);
    expect((await inbox(sam, 'open')).map((item) => [item.id, item.status])).toEqual([[first.id, 'denied']]);
    // Nothing was granted.
    expect((await t.db.query(`SELECT 1 FROM spend_grants WHERE request_id = $1`, [first.id])).rowCount).toBe(0);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/spend-requests/done`).send({ requestIds: [first.id] }).expect(200)).body.requestIds).toEqual([first.id]);
    expect((await inbox(sam, 'handled')).map((item) => item.id)).toEqual([first.id]);

    // Asking again is a new request; past its 7 days it expires.
    const second = (await ask(sam, { task: { taskId, agent: 'otterflo' } }).expect(201)).body as Json;
    expect(second.id).not.toBe(first.id);
    await t.db.query(`UPDATE spend_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`, [second.id]);
    expect((await sam.agent.get(`/v1/workspaces/${ws}/spend/requests/${second.id}`).expect(200)).body.status).toBe('expired');
    expect((await decide(dana, second.id, { decision: 'allow' }).expect(409)).body.error.message).toBe('This request expired.');
    expect((await inbox(dana, 'open')).map((item) => item.id)).not.toContain(second.id);
    expect((await inbox(sam, 'open')).map((item) => [item.id, item.status])).toEqual([[second.id, 'expired']]);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/spend-requests/done`).send({ all: true }).expect(200)).body.requestIds).toEqual([second.id]);
    expect((await ask(sam, { task: { taskId, agent: 'otterflo' } }).expect(201)).body.budget.id).toBe(team.id);
  });

  it('carries on a run a budget stopped, in a new run on the same task', async () => {
    const team = await setBudget({ scope: 'team', teamId: development.id, limitCents: 100 });
    const taskId = await newTask('Backfill churn scores', development.id);
    const run = (await start(alex, taskId).expect(201)).body;
    expect((await borrow(run.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(run.id, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(run.id, 100, 'stopped');

    const state = (await alex.agent.get(`/v1/workspaces/${ws}/spend/runs/${run.id}`).expect(200)).body;
    expect(state).toEqual({ runId: run.id, kind: 'task', refusedBy: { id: team.id, scope: 'team', name: 'Development', teamId: development.id, userId: null }, requestable: true, request: null });
    // Only the run's person.
    await dana.agent.get(`/v1/workspaces/${ws}/spend/runs/${run.id}`).expect(404);
    await ask(dana, { runId: run.id }).expect(404);

    const request = (await ask(alex, { runId: run.id }).expect(201)).body as Json;
    expect(request).toMatchObject({ run: { kind: 'task', taskId, stoppedRunId: run.id, title: 'Backfill churn scores' }, allowCents: 100_000 });
    // An owner can't answer her own request.
    await decide(alex, request.id, { decision: 'allow' }).expect(403);
    const allowed = (await decide(dana, request.id, { decision: 'allow' }).expect(200)).body as Json;
    const again = (await alex.agent.get(`/v1/runs/${allowed.startedRunId}`).expect(200)).body;
    expect(again).toMatchObject({ kind: 'task', taskId, status: 'queued' });
    expect((await alex.agent.get(`/v1/workspaces/${ws}/spend/runs/${run.id}`).expect(200)).body.request).toMatchObject({ id: request.id, status: 'allowed' });
    await finish(allowed.startedRunId, 0);

    // A run nothing stopped has nothing to ask for.
    expect((await ask(alex, { runId: allowed.startedRunId }).expect(400)).body.error.code).toBe('invalid');
  });

  it('carries on a run on Auto on Auto, at its effort (contracts/model-routing.md)', async () => {
    const research = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Research', color: 'saffron' }).expect(201)).body as Json;
    await setBudget({ scope: 'team', teamId: research.id, limitCents: 100 });
    const taskId = await newTask('Rank the inbound leads', research.id);
    const run = (await start(alex, taskId, { model: { provider: 'auto', id: 'auto' }, effort: 'xhigh' }).expect(201)).body;
    expect(run).toMatchObject({ auto: true, effort: 'xhigh' });
    expect((await borrow(run.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(run.id, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(run.id, 100, 'stopped');

    const request = (await ask(alex, { runId: run.id }).expect(201)).body as Json;
    const allowed = (await decide(dana, request.id, { decision: 'allow' }).expect(200)).body as Json;
    const again = (await alex.agent.get(`/v1/runs/${allowed.startedRunId}`).expect(200)).body;
    // Its model is Auto's default, as the stopped run's was: `auto` and `effort` carry on.
    expect(again).toMatchObject({ kind: 'task', taskId, auto: true, effort: 'xhigh', model: run.model });
    await finish(allowed.startedRunId, 0);
  });

  it('sends a chat message whose run a budget refused once it is allowed, and hides the chat from approvers', async () => {
    // Casey's runs spent $3.00 this month already (the allowed run above): $1.00 is left.
    const person = await setBudget({ scope: 'person', userId: casey.userId, limitCents: 400 });
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Webinar run of show' }).expect(201)).body.id as string;
    const first = (await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Outline the webinar.', agent: { id: 'otterflo' } }).expect(201)).body;
    expect((await borrow(first.runId, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    await finish(first.runId, 100);

    const refused = await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Now draft the speaker notes.', agent: { id: 'otterflo' } }).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'budget_spent', budget: { id: person.id, scope: 'person' }, requestable: true });
    // What the message is about waits with it.
    const parts = [{ kind: 'line', label: 'Speakers', text: 'Dana opens,\u0000 Sam closes' }];
    const about = { kind: 'chat', id: chatId, parts };
    const request = (await ask(casey, { chat: { chatId, content: 'Now draft the speaker notes.', about, agent: { id: 'otterflo' } } }).expect(201)).body as Json;
    // The asker sees the message it will send, so the chat can show it waiting instead of in the composer.
    expect(request.run).toMatchObject({ kind: 'chat', chatId, title: 'Webinar run of show', taskId: null, content: 'Now draft the speaker notes.' });
    const mine = (await inbox(casey, 'open')).find((item) => item.id === request.id);
    expect(mine).toMatchObject({ role: 'asker', status: 'pending', run: { chatId, content: 'Now draft the speaker notes.' } });
    // Asking again in the chat while it waits answers the same request, with the message it holds.
    const again = (await ask(casey, { chat: { chatId, content: 'Something else.', agent: { id: 'otterflo' } } }).expect(200)).body as Json;
    expect(again).toMatchObject({ id: request.id, run: { content: 'Now draft the speaker notes.' } });
    // The approver sees that a chat run asks, not the chat, nor what it says.
    const asked = (await dana.agent.get(`/v1/workspaces/${ws}/spend/requests/${request.id}`).expect(200)).body as Json;
    expect(asked.run).toMatchObject({
      kind: 'chat',
      chatId: null,
      title: null,
      content: null,
    });
    expect(JSON.stringify([asked, await inbox(dana, 'open')])).not.toMatch(/Speakers|Dana opens|Webinar/);

    const allowed = (await decide(dana, request.id, { decision: 'allow' }).expect(200)).body as Json;
    const messages = (await casey.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
    expect(messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'Now draft the speaker notes.',
      runId: allowed.startedRunId,
      about: { kind: 'chat', id: chatId, name: 'Webinar run of show', nodeId: null, parts: [{ ...parts[0]!, text: 'Dana opens, Sam closes' }] },
    });
    await finish(allowed.startedRunId, 0);
  });

  it("keeps what Otterflo and a script send once it is allowed apart from what the person typed", async () => {
    const riley = await join(await t.signUp('Riley Moore'), 'member');
    await setBudget({ scope: 'person', userId: riley.userId, limitCents: 100 });
    const chatId = (await riley.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Webinar follow-up' }).expect(201)).body.id as string;
    await riley.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: alex.userId, access: 'view' }] }).expect(200);
    const newest = async () => ((await riley.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).findLast((message) => message.role === 'user')!;
    /** The chat's row, for the other person in it. */
    const row = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/chat-work`).expect(200)).body.items as Json[]).find((item) => item.chatId === chatId)?.lastMessage;
    const typed = { authorId: riley.userId, authorName: 'Riley Moore', text: 'Write the follow-up emails', at: expect.any(String) };

    // The budget stops the run, and the allowed one goes on in words Riley never typed.
    const runId = (await riley.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write the follow-up emails', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    expect((await borrow(runId, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(runId, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(runId, 100, 'stopped');
    const carry = (await ask(riley, { runId }).expect(201)).body as Json;
    const carried = (await decide(dana, carry.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(await newest()).toMatchObject({ content: 'Carry on where you stopped.', author: { userId: riley.userId, agent: null }, runId: carried.startedRunId });
    expect(await row()).toEqual(typed);
    await finish(carried.startedRunId, 0);

    // A script asks with Riley's key: its message stays the script's.
    const key = (await riley.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Nightly check' }).expect(201)).body.key as string;
    const askWithKey = (body: Json) => t.browser().post(`/v1/workspaces/${ws}/spend/requests`).set('Authorization', `Bearer ${key}`).send(body).expect(201);
    const asked = (await askWithKey({ chat: { chatId, content: 'All 40 emails are out', agent: { id: 'otterflo' } } })).body as Json;
    const allowed = (await decide(dana, asked.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(await newest()).toMatchObject({ content: 'All 40 emails are out', author: { userId: riley.userId, agent: { id: 'api-key', name: 'Nightly check' } }, runId: allowed.startedRunId });
    expect(await row()).toEqual(typed);
    await finish(allowed.startedRunId, 0);

    // A task's run starts as the key would have started it too, so never on a computer only Riley may send a run to.
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    const starts = vi.spyOn(t.app.get(TaskRunsService), 'start');
    const task = (await askWithKey({ task: { taskId: await newTask('Check the links', general.id), agent: 'otterflo' } })).body as Json;
    const started = (await decide(dana, task.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(starts.mock.calls.map(([actor]) => [actor.userId, actor.apiKey])).toEqual([[riley.userId, { id: expect.any(String), name: 'Nightly check', workspaceId: ws }]]);
    starts.mockRestore();
    await finish(started.startedRunId, 0);
  });

  it('allows one run past every spent budget that charges it, each by at most the cap', async () => {
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.name === 'General')!;
    // Sam's own budget: a run that cost more than it borrowed spent $2.00 of $1.00.
    const own = await setBudget({ scope: 'person', userId: sam.userId, limitCents: 100 });
    const first = (await start(sam, await newTask('Tidy the CRM notes', general.id)).expect(201)).body;
    expect((await borrow(first.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    await finish(first.id, 200);
    // The workspace's budget is spent too: its limit is what the month spent so far.
    const spentSoFar = Math.ceil((await totals('workspace', ws)).spent);
    const workspace = await setBudget({ scope: 'workspace', limitCents: spentSoFar });

    const taskId = await newTask('Update the renewal emails', general.id);
    const refused = (await start(sam, taskId).expect(403)).body.error;
    expect(refused).toMatchObject({ code: 'budget_spent', budget: { id: own.id }, requestable: true });
    const request = (await ask(sam, { task: { taskId, agent: 'otterflo' } }).expect(201)).body as Json;
    expect(request.budgets.map((budget: Json) => [budget.id, budget.scope])).toEqual([
      [own.id, 'person'],
      [workspace.id, 'workspace'],
    ]);

    // One Allow covers both: the run starts although the workspace's budget is spent as well.
    const allowed = (await decide(dana, request.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(allowed).toMatchObject({ status: 'allowed', allowCents: 500, startedRunId: expect.any(String) });
    const runId = allowed.startedRunId as string;
    const grants = (await t.db.query(`SELECT budget_id, amount_cents, run_id FROM spend_grants WHERE request_id = $1 ORDER BY budget_id`, [request.id])).rows;
    expect(grants).toEqual(
      [
        { budget_id: own.id, amount_cents: 500, run_id: runId },
        { budget_id: workspace.id, amount_cents: 500, run_id: runId },
      ].sort((a, b) => a.budget_id.localeCompare(b.budget_id)),
    );

    // Each budget lends it up to its limit plus $5.00: Sam's own has $4.00 of that left, the
    // workspace's $5.00, so the run gets $4.00 and then stops, at one cap past Sam's limit.
    expect((await borrow(runId, { spentCents: 0, minCents: 1, wantCents: 600 })).body).toEqual({ grantedCents: 400, borrowedCents: 400, heldCents: 400 });
    const more = await borrow(runId, { spentCents: 0, minCents: 1, wantCents: 100 });
    expect(more.status).toBe(403);
    expect(more.body.error).toMatchObject({ code: 'budget_spent', budget: { id: own.id } });
    await finish(runId, 400);
    expect(await totals('person', sam.userId)).toMatchObject({ spent: 600, held: 0 });
    expect((await totals('workspace', ws)).spent).toBe(spentSoFar + 400);
    // Everyone else stays refused by the workspace's budget.
    expect((await start(alex, await newTask('Another one', general.id)).expect(403)).body.error.budget.id).toBe(workspace.id);
    await alex.agent.delete(`/v1/workspaces/${ws}/budgets/${workspace.id}`).expect(204);
  });

  it('asks only when a budget is what stops the run', async () => {
    const taskId = await newTask('Order team lunch', development.id);
    await setBudget({ scope: 'team', teamId: development.id, limitCents: 1_000_000 });
    expect((await ask(alex, { task: { taskId, agent: 'otterflo' } }).expect(409)).body.error.code).toBe('conflict');
    await ask(alex, {}).expect(400);
    await ask(alex, { task: { taskId, agent: 'otterflo' }, runId: '00000000-0000-0000-0000-000000000000' }).expect(400);
    // Other refusals come back as they are: the role cap.
    expect((await ask(casey, { task: { taskId: await newTask('Big one', marketing.id), agent: 'otterflo', budget: { maxCostCents: 5_000 } } }).expect(403)).body.error.code).toBe(
      'run_budget_over_cap',
    );
  });

  it('keeps plan first through a request to go over: carried on, asked, allowed, and refused at once where it cannot run', async () => {
    // contracts/agent-runs.md, "Plan first": a run started through a request plans first as it would have.
    const strategy = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Strategy', color: 'violet' }).expect(201)).body as { id: string };
    await setBudget({ scope: 'team', teamId: strategy.id, limitCents: 100 });

    // A run that plans first, stopped by the budget before its plan was approved.
    const stopped = (await start(alex, await newTask('Survey the pricing pages', strategy.id), { planFirst: true }).expect(201)).body as Json;
    expect(stopped).toMatchObject({ planFirst: true, planStatus: 'planning' });
    expect((await borrow(stopped.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(stopped.id, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(stopped.id, 100, 'stopped');
    // Carried on, it plans first again.
    const carry = (await ask(alex, { runId: stopped.id }).expect(201)).body as Json;
    expect(carry.run).toMatchObject({ stoppedRunId: stopped.id, planFirst: true });
    const carried = (await decide(dana, carry.id, { decision: 'allow' }).expect(200)).body as Json;
    expect((await alex.agent.get(`/v1/runs/${carried.startedRunId}`).expect(200)).body).toMatchObject({ planFirst: true, planStatus: 'planning' });
    await finish(carried.startedRunId, 0);

    // A start the budget refused, asked with plan first: the run the answer starts plans first.
    const taskId = await newTask('Rewrite the pricing FAQ', strategy.id);
    expect((await start(alex, taskId, { planFirst: true }).expect(403)).body.error.code).toBe('budget_spent');
    const asked = (await ask(alex, { task: { taskId, agent: 'otterflo', planFirst: true } }).expect(201)).body as Json;
    expect(asked.run).toMatchObject({ taskId, planFirst: true });
    const allowed = (await decide(dana, asked.id, { decision: 'allow' }).expect(200)).body as Json;
    expect((await alex.agent.get(`/v1/runs/${allowed.startedRunId}`).expect(200)).body).toMatchObject({ planFirst: true, planStatus: 'planning' });
    await finish(allowed.startedRunId, 0);
    // One without plan first stays without it.
    const plainTask = await newTask('Rename the pricing tiers', strategy.id);
    const plain = (await ask(alex, { task: { taskId: plainTask, agent: 'otterflo' } }).expect(201)).body as Json;
    expect(plain.run.planFirst).toBe(false);

    // Where plan first can't run, the request is refused as it is asked, not once it is allowed.
    const elsewhere = await ask(alex, { task: { taskId: await newTask('Elsewhere', strategy.id), agent: 'otterflo', planFirst: true, where: 'machine' } }).expect(400);
    expect(elsewhere.body.error.message).toBe("Plan first runs on Otterflo's runners and remote runners only, for now: not on a person's own Mac, server or cloud machine.");
    expect(elsewhere.body.error.reason).toBe('plan_first_not_here');
  });

  it('keeps Ask through a request to go over: carried on, asked and allowed', async () => {
    // contracts/agent-runs.md, "Ask": a run started through a request asks before each change as it would have.
    const ops = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Operations', color: 'saffron' }).expect(201)).body as { id: string };
    await setBudget({ scope: 'team', teamId: ops.id, limitCents: 100 });

    // A run in Ask, stopped by the budget: carried on, it asks again.
    const stopped = (await start(alex, await newTask('Audit the vendor list', ops.id), { permissionMode: 'ask' }).expect(201)).body as Json;
    expect(stopped.permissionMode).toBe('ask');
    expect((await borrow(stopped.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(stopped.id, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(stopped.id, 100, 'stopped');
    const carry = (await ask(alex, { runId: stopped.id }).expect(201)).body as Json;
    expect(carry.run).toMatchObject({ stoppedRunId: stopped.id, permissionMode: 'ask', planFirst: false });
    const carried = (await decide(dana, carry.id, { decision: 'allow' }).expect(200)).body as Json;
    expect((await alex.agent.get(`/v1/runs/${carried.startedRunId}`).expect(200)).body.permissionMode).toBe('ask');
    await finish(carried.startedRunId, 0);

    // A start the budget refused, asked with Ask: the run the answer starts asks.
    const taskId = await newTask('Renew the vendor contracts', ops.id);
    expect((await start(alex, taskId, { permissionMode: 'ask' }).expect(403)).body.error.code).toBe('budget_spent');
    const asked = (await ask(alex, { task: { taskId, agent: 'otterflo', permissionMode: 'ask' } }).expect(201)).body as Json;
    expect(asked.run).toMatchObject({ taskId, permissionMode: 'ask' });
    const allowed = (await decide(dana, asked.id, { decision: 'allow' }).expect(200)).body as Json;
    expect((await alex.agent.get(`/v1/runs/${allowed.startedRunId}`).expect(200)).body.permissionMode).toBe('ask');
    await finish(allowed.startedRunId, 0);
    // One without it stays without it.
    const plain = (await ask(alex, { task: { taskId: await newTask('Rename the vendor folders', ops.id), agent: 'otterflo' } }).expect(201)).body as Json;
    expect(plain.run.permissionMode).toBeNull();
  });

  it('keeps what a task is asked for through a request to go over: said once the run starts, and told again when it goes on', async () => {
    // contracts/tasks-api.md, "Words for the agent": no comment without a run, no run without the words.
    const brand = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Brand', color: 'violet' }).expect(201)).body as { id: string };
    const quinn = await join(await t.signUp('Quinn Foster'), 'member');
    await addToTeam(brand.id, quinn);
    await setBudget({ scope: 'team', teamId: brand.id, limitCents: 100 });
    const comments = async (taskId: string) =>
      ((await alex.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[]).filter((item) => item.type === 'comment').map((item) => [item.by.name, item.comment.content]);
    const instruction = async (runId: string) => (await t.db.query(`SELECT instruction FROM runs WHERE id = $1`, [runId])).rows[0].instruction as string;
    const said = (words: string) => `\n\nQuinn Foster asks for this now. Where the task was worked on before, change what is there instead of starting over:\n\n${words}`;

    // Stopped in the middle by the budget: the run that goes on hears the words too, and they stand on the task once.
    const taskId = await newTask('Draw the banner', brand.id);
    const stopped = (await start(quinn, taskId, { note: 'A calmer blue.' }).expect(201)).body as Json;
    expect((await borrow(stopped.id, { spentCents: 0, minCents: 1, wantCents: 100 })).status).toBe(200);
    expect((await borrow(stopped.id, { spentCents: 90, minCents: 20, wantCents: 100 })).status).toBe(403);
    await finish(stopped.id, 100, 'stopped');
    const carry = (await ask(quinn, { runId: stopped.id }).expect(201)).body as Json;
    const carried = (await decide(dana, carry.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(await instruction(carried.startedRunId)).toContain(said('A calmer blue.'));
    expect(await comments(taskId)).toEqual([['Quinn Foster', 'A calmer blue.']]);
    await finish(carried.startedRunId, 0);

    // Refused at its start: nothing is said while it waits, and only Quinn sees the words that wait.
    const next = await newTask('Draw the poster', brand.id);
    expect((await start(quinn, next, { note: 'No people on it.' }).expect(403)).body.error.code).toBe('budget_spent');
    const asked = (await ask(quinn, { task: { taskId: next, agent: 'otterflo', note: 'No people on it.' } }).expect(201)).body as Json;
    expect(asked.run).toMatchObject({ kind: 'task', taskId: next, content: 'No people on it.' });
    expect(await comments(next)).toEqual([]);
    const forDana = (await dana.agent.get(`/v1/workspaces/${ws}/spend/requests/${asked.id}`).expect(200)).body as Json;
    expect(forDana.run).toMatchObject({ kind: 'task', taskId: next, content: null });
    expect(JSON.stringify([forDana, await inbox(dana, 'open')])).not.toContain('No people');
    // Asking again while it waits answers the same request, with the words it holds.
    expect((await ask(quinn, { task: { taskId: next, agent: 'otterflo', note: 'Something else.' } }).expect(200)).body).toMatchObject({ id: asked.id, run: { content: 'No people on it.' } });
    // One that can't start says nothing either.
    vi.spyOn(t.app.get(TaskRunsService), 'start').mockRejectedValueOnce(new Error('Not now.'));
    await decide(dana, asked.id, { decision: 'allow' }).expect(500);
    vi.restoreAllMocks();
    expect(await comments(next)).toEqual([]);
    const allowed = (await decide(dana, asked.id, { decision: 'allow' }).expect(200)).body as Json;
    expect(await instruction(allowed.startedRunId)).toContain(said('No people on it.'));
    expect(await comments(next)).toEqual([['Quinn Foster', 'No people on it.']]);
    await finish(allowed.startedRunId, 0);
  });
});
