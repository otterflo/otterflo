// Nested spend and privacy for the agents a run starts (contracts/spend.md, "Runs that start runs";
// contracts/access-token.md, "Run tokens"; contracts/chat-sharing.md, "Hidden parts"), end to end,
// with the test playing the runner: it reads contexts, borrows slices, writes events and calls
// turn-ended. Helpers are started through SwarmsService with a run's caller, as the MCP tools do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const READ = ['list', 'read'];
const WRITE = ['list', 'read', 'write'];

describe('nested spend and privacy for agents a run starts (e2e)', () => {
  let t: TestApp;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General, Sales and Marketing. */
  let sam: Person;
  /** Member of General and Finance. */
  let dana: Person;
  let ws: string;
  let general: Json;
  let sales: Json;
  let marketing: Json;
  let finance: Json;
  let swarms: any;
  let shareCheck: any;
  let runsService: any;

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
  const borrow = (runId: string, body: Json) => internal('POST', `/internal/runs/${runId}/spend/borrow`, body);
  const turnEnded = (runId: string, turn: number, spentCents = 0) =>
    internal('POST', `/internal/runs/${runId}/turn-ended`, {
      turn,
      stopReason: 'end_turn',
      usage: { inputTokens: 0, outputTokens: 0, costCents: spentCents, workingSeconds: 60 * turn },
      spentCents,
      summary: null,
    });
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined), 15_000);
  const storedEvents = async (runId: string): Promise<Array<{ seq: number; type: string; data: Json }>> =>
    (await t.db.query(`SELECT "seq", "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const eventOf = (runId: string, type: string) => eventually(async () => (await storedEvents(runId)).find((event) => event.type === type), 15_000);
  /** A run's ledger row, in cents. */
  const ledger = async (runId: string) =>
    (
      await t.db.query(
        `SELECT "team_id", "parent_run_id", "limit_cents", "borrowed_cents"::float AS "borrowed", "held_cents"::float AS "held", "spent_cents"::float AS "spent",
           "reserved_cents"::float AS "reserved", "helpers_spent_cents"::float AS "helpers_spent", "settled_at"
         FROM "run_spend" WHERE "run_id" = $1`,
        [runId],
      )
    ).rows[0] as Json;
  const workspaceTotals = async () =>
    (await t.db.query(`SELECT "spent_cents"::float AS "spent", "held_cents"::float AS "held" FROM "spend_totals" WHERE "workspace_id" = $1 AND "scope" = 'workspace'`, [ws]))
      .rows[0] as { spent: number; held: number };
  const settled = (runId: string) => eventually(async () => ((await ledger(runId))?.settled_at ? true : undefined), 15_000);
  /** Ends a run as the runner would, with what it cost, and waits for its spend to settle. */
  const finishWith = async (runId: string, costCents: number) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 100, outputTokens: 10, costCents }, changedFiles: [] });
    await settled(runId);
  };
  /** The run's storage token's roots, as the runner gets them. */
  const tokenRoots = async (runId: string): Promise<Json> => {
    const res = await fetch(`${t.url}/internal/runs/${runId}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')).roots;
  };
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
  const join = async (person: Person, role: string, teams: Json[]) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    for (const team of teams) await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
  };
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'saffron' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    sam = await t.signUp('Sam Taylor');
    await join(sam, 'member', [sales, marketing]);
    dana = await t.signUp('Dana Brooks');
    await join(dana, 'member', [finance]);
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { HelperShareCheckService } = await import('../src/sharing/services/helper-share-check.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    shareCheck = t.app.get(HelperShareCheckService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.close();
  });

  let chatId: string;
  let lead: string;
  let first: string;
  let second: string;

  it("asks before a chat lead starts agents in a team that couldn't open what the chat used", async () => {
    chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    // Shared with Dana before the run starts: it reads only what Alex and Dana both open.
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: dana.userId, access: 'view' }] }).expect(200);
    lead = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Plan the Q4 push', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    await contextOf(lead);
    await emit(lead, 'run.started', {});
    await waitForStatus(lead, 'running');
    // The lead read Finance's numbers.
    await emit(lead, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await emit(lead, 'message.completed', { text: 'Finance has the Q4 numbers.' });
    await eventOf(lead, 'message.completed');

    // Sales (Sam, and Alex as an owner) can't all open Finance: the start must ask, whatever its rule.
    // Two tasks for Sales, by name and by id.
    // Its map listed Finance too, but it read there: Finance counts as used.
    expect(await shareCheck.check(lead, ['Sales', sales.id])).toEqual({
      ask: true,
      teams: [{ teamId: sales.id, name: 'Sales', tasks: 2, people: 1, folders: ['/Finance'], listed: [], dataSources: [], plugins: [] }],
      words: "This chat used /Finance, which some of Sales can't open. Everyone on Sales will see these 2 tasks and what the subagents do on them.",
    });
    // Finance (Dana, and Alex) opens everything the chat used: the call follows its rule.
    expect(await shareCheck.check(lead, [finance.id])).toEqual({ ask: false, teams: [], words: null });
    await expect(shareCheck.check(lead, ['Support'])).rejects.toMatchObject({ message: 'No team "Support" in this workspace.' });
  });

  it("charges a helper to its own task's team and reserves its slice from its lead's pool, whose grants fit what is left", async () => {
    const started = await swarms.start(await callerOf(lead), {
      helpers: [
        { title: 'Pipeline review', instructions: 'Review the pipeline.', team: 'Sales', scope: { write: ['/Sales/pipeline'] }, budget: { maxCostCents: 100 } },
        { title: 'Win stories', instructions: 'Collect them.', team: 'Sales', scope: { write: ['/Sales/stories'] }, budget: { maxCostCents: 150 } },
      ],
    });
    expect(started.started.map((helper: Json) => helper.state)).toEqual(['queued', 'queued']);
    first = started.started[0].run.id;
    second = started.started[1].run.id;
    expect(await ledger(lead)).toMatchObject({ team_id: null, reserved: 250, helpers_spent: 0 });
    // Each helper charges Sales (a chat charges no team), its limit is its slice, and it names its lead.
    expect(await ledger(first)).toMatchObject({ team_id: sales.id, parent_run_id: lead, limit_cents: 100 });
    expect(await ledger(second)).toMatchObject({ team_id: sales.id, parent_run_id: lead, limit_cents: 150 });

    // The lead can't spend its helpers' money: $5.00 less their $2.50.
    expect(await borrow(lead, { spentCents: 0, minCents: 1, wantCents: 500 })).toMatchObject({ status: 200, body: { grantedCents: 250 } });
    const refused = await borrow(lead, { spentCents: 10, minCents: 1, wantCents: 100 });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'budget_spent',
      message: "This run's spending limit of $5.00 is used up: $2.50 of it is for the agents it started.",
      budget: null,
      summary: 'The run reached its spending limit of $5.00, with $2.50 of it for the subagents it started.',
    });
    // A start that no longer fits is refused before anything is made.
    const tasks = (await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length;
    await expect(
      swarms.start(await callerOf(lead), { helpers: [{ title: 'More', instructions: 'More.', team: 'Sales', scope: { write: ['/Sales/more'] }, budget: { maxCostCents: 10 } }] }),
    ).rejects.toMatchObject({ code: 'helper_budget' });
    expect((await alex.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body.length).toBe(tasks);

    // The first helper borrows its slice and spends 40 of it: the rest goes back to the lead's pool.
    expect(await borrow(first, { spentCents: 0, minCents: 1, wantCents: 100 })).toMatchObject({ status: 200, body: { grantedCents: 100 } });
    await finishWith(first, 40);
    expect(await ledger(lead)).toMatchObject({ reserved: 150, helpers_spent: 40 });
    expect(await borrow(lead, { spentCents: 10, minCents: 1, wantCents: 100 })).toMatchObject({ status: 200, body: { grantedCents: 60 } });
  });

  it("narrows a helper to what both its team and its lead may read", async () => {
    // Sales opens General, Sales and Marketing; the lead, shared with Dana, General and Finance.
    expect(await tokenRoots(second)).toEqual({ [general.rootId]: READ, [sales.rootId]: WRITE });
    const { rows } = await t.db.query(`SELECT "shared", "roots" FROM "run_storage_scopes" WHERE "run_id" = $1`, [second]);
    expect(rows).toEqual([{ shared: true, roots: [general.rootId] }]);
  });

  it('gives back what a parked lead held, refuses it money while it waits, and reads a woken lead\'s reports as its totals', async () => {
    const before = await workspaceTotals();
    expect((await ledger(lead)).held).toBe(300);
    expect((await turnEnded(lead, 1, 35)).body).toEqual({ next: 'park' });
    await waitForStatus(lead, 'waiting_helpers');
    // It spent 35 in all: charged, and the 300 it held and didn't spend gone back.
    expect(await ledger(lead)).toMatchObject({ spent: 35, held: 0, borrowed: 35, reserved: 150 });
    expect(await workspaceTotals()).toEqual({ spent: before.spent + 25, held: before.held - 300 });
    const waiting = await borrow(lead, { spentCents: 35, minCents: 1, wantCents: 100 });
    expect(waiting.status).toBe(409);

    // The second helper ends: its slice becomes what it spent, and the lead wakes.
    expect(await borrow(second, { spentCents: 0, minCents: 1, wantCents: 50 })).toMatchObject({ status: 200, body: { grantedCents: 50 } });
    await finishWith(second, 20);
    await waitForStatus(lead, 'queued');
    expect(await ledger(lead)).toMatchObject({ reserved: 0, helpers_spent: 60 });
    expect((await contextOf(lead)).budget).toEqual(expect.objectContaining({ maxCostCents: 405 }));
    await emit(lead, 'run.started', { turn: 2 });
    await waitForStatus(lead, 'running');
    // The runner reports the run's totals, its turns before the wake included: 35, then 50.
    expect(await borrow(lead, { spentCents: 35, minCents: 1, wantCents: 100 })).toMatchObject({ status: 200, body: { grantedCents: 100 } });
    expect(await borrow(lead, { spentCents: 50, minCents: 1, wantCents: 10 })).toMatchObject({ status: 200, body: { grantedCents: 10 } });
    expect(await ledger(lead)).toMatchObject({ spent: 50, held: 95 });
  });

  it("counts the helpers' results as used once the lead is woken with them, hiding what it says next from a reader who can't open them", async () => {
    const woken = (await eventOf(lead, 'run.woken'))!;
    const { rows } = await t.db.query(`SELECT "seq", "roots" FROM "run_roots" WHERE "run_id" = $1 AND "ref" = 'helpers'`, [lead]);
    expect(rows).toEqual([{ seq: woken.seq, roots: [sales.rootId] }]);
    await emit(lead, 'message.completed', { text: 'Sales closed 12 deals.' });
    await eventually(async () => ((await messages(alex, chatId)).some((message) => message.content === 'Sales closed 12 deals.') ? true : undefined), 15_000);
    const forDana = (await messages(dana, chatId)).filter((message) => message.role === 'assistant');
    // Before the helpers' results: shown. After: hidden, naming Sales, which Dana can't open.
    expect(forDana[0]).toMatchObject({ content: 'Finance has the Q4 numbers.' });
    expect(forDana.at(-1)).toMatchObject({ content: '', hidden: true, sources: ['Sales'] });
  });

  it("settles a woken lead's whole run, and rolls its tree up on its row in Usage", async () => {
    expect((await turnEnded(lead, 2, 65)).body).toEqual({ next: 'finish' });
    // Its last event says the run's total: 35 before it waited, and 30 since its wake.
    await finishWith(lead, 65);
    expect(await ledger(lead)).toMatchObject({ spent: 65, held: 0 });
    expect((await run(lead)).usage.costCents).toBe(65);
    const usage = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
    const rows = usage.topRuns as Json[];
    expect(rows.find((row) => row.runId === lead)).toMatchObject({ costCents: 65, helpers: 2, treeCostCents: 125, team: null });
    expect(rows.find((row) => row.runId === first)).toMatchObject({ costCents: 40, helpers: 0, treeCostCents: 40, team: { id: sales.id, name: 'Sales' } });
  });

  it("gives a waiting helper's slice back when it is stopped before it starts, and a stopped one's when it settles", async () => {
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: { maxAtOnce: 1 } }).expect(200);
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Spring pipeline' }).expect(201)).body.id as string;
    const taskLead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await contextOf(taskLead);
    await emit(taskLead, 'run.started', {});
    await waitForStatus(taskLead, 'running');
    // A task lead's helpers are in its own team: no share-check.
    expect(await shareCheck.check(taskLead, ['Sales'])).toEqual({ ask: false, teams: [], words: null });
    const caller = await callerOf(taskLead);
    const answer = await swarms.start(caller, {
      helpers: [
        { title: 'Leads', instructions: 'List them.', scope: { write: ['/Sales/leads'] }, budget: { maxCostCents: 100 } },
        { title: 'Follow-ups', instructions: 'Draft them.', scope: { write: ['/Sales/follow-ups'] }, budget: { maxCostCents: 120 } },
      ],
    });
    expect(answer.started.map((helper: Json) => helper.state)).toEqual(['queued', 'pending']);
    expect((await ledger(taskLead)).reserved).toBe(220);
    await swarms.stopHelper(caller, { helper: answer.started[1].helper });
    expect((await ledger(taskLead)).reserved).toBe(100);
    // Stopping the lead stops its helper, whose run settles and gives the rest back.
    await alex.agent.post(`/v1/runs/${taskLead}/stop`).expect(202);
    await eventually(async () => ((await ledger(taskLead)).reserved === 0 ? true : undefined), 15_000);
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ helpers: null }).expect(200);
  });

  it("says a private chat only listed the workspace's folders while its map is all it holds against a team, and names them once it reads there", async () => {
    // A chat only Alex reads: its run's map lists every team folder Alex opens.
    const privateChat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const privateLead = (await alex.agent.post(`/v1/chats/${privateChat}/messages`).send({ content: 'Plan the spring push', agent: { id: 'otterflo' } }).expect(201))
      .body.runId as string;
    await contextOf(privateLead);
    const mapped = (await t.db.query(`SELECT "roots" FROM "run_roots" WHERE "run_id" = $1 AND "ref" = 'workspace-map'`, [privateLead])).rows[0] as { roots: string[] };
    expect([...mapped.roots].sort()).toEqual([general.rootId, sales.rootId, marketing.rootId, finance.rootId].sort());
    await emit(privateLead, 'run.started', {});
    await waitForStatus(privateLead, 'running');

    // Sam, on Sales, can't open Finance, which the chat only listed: the start still asks, and says why.
    const listedOnly = {
      ask: true,
      teams: [{ teamId: sales.id, name: 'Sales', tasks: 1, people: 1, folders: ['/Finance'], listed: ['/Finance'], dataSources: [], plugins: [] }],
      words: "This chat listed the workspace's folders, including some Sales can't open. Everyone on Sales will see this task and what the subagent does on it.",
    };
    expect(await shareCheck.check(privateLead, ['Sales'])).toEqual(listedOnly);
    // Asking for the map lists it again, and the agent's answer reads nothing more.
    await emit(privateLead, 'step.started', { stepId: 'map', tool: { name: 'workspace_map', server: 'otterflo' }, title: 'Workspace map', input: {} });
    await emit(privateLead, 'step.finished', { stepId: 'map', status: 'ok', summary: 'Mapped the workspace' });
    await emit(privateLead, 'message.completed', { text: 'Finance and Sales both have plans.' });
    await eventually(async () => ((await messages(alex, privateChat)).some((message) => message.content === 'Finance and Sales both have plans.') ? true : undefined), 15_000);
    expect((await t.db.query(`SELECT "ref" FROM "run_roots" WHERE "run_id" = $1 ORDER BY "seq"`, [privateLead])).rows.map((row) => row.ref)).toEqual(['workspace-map', 'map']);
    expect(await shareCheck.check(privateLead, ['Sales'])).toEqual(listedOnly);

    // Once it reads in Finance, Finance is something it used, by name.
    await emit(privateLead, 'step.started', { stepId: 'read', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM "run_roots" WHERE "run_id" = $1 AND "ref" = 'read'`, [privateLead])).rows.length ? true : undefined), 15_000);
    expect(await shareCheck.check(privateLead, ['Sales'])).toEqual({
      ask: true,
      teams: [{ teamId: sales.id, name: 'Sales', tasks: 1, people: 1, folders: ['/Finance'], listed: [], dataSources: [], plugins: [] }],
      words: "This chat used /Finance, which some of Sales can't open. Everyone on Sales will see this task and what the subagent does on it.",
    });
    // Dana, on Finance, opens Finance, but not Sales or Marketing, which the chat only listed.
    const forFinance = await shareCheck.check(privateLead, ['Finance']);
    expect(forFinance).toMatchObject({
      ask: true,
      words: "This chat listed the workspace's folders, including some Finance can't open. Everyone on Finance will see this task and what the subagent does on it.",
    });
    expect([...forFinance.teams[0].listed].sort()).toEqual(['/Marketing', '/Sales']);
    await alex.agent.post(`/v1/runs/${privateLead}/stop`).expect(202);
  });
});
