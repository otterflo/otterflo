// The rest of the agents screens on the API (contracts/agent-swarms.md, "A lead that stays", "What
// people see"): a lead waiting for its agents in the Running list, its agents' reports posted in its
// chat and hidden from readers who couldn't see their tasks, a chat lead's wake text asking it to say
// what it decided, and comments that record the run that wrote them, with that run's lead. The test
// plays the runner, and starts helpers through SwarmsService with a run's caller, as the MCP tools do.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const OTTERFLO = { id: 'otterflo', name: 'Otterflo' };
const REPLY_LINE = 'Their reports are in the chat. Post what you decided: what you take from each, and what happens next.';

describe("the agents a run starts: waiting leads, reports and their comments' runs (e2e)", () => {
  let t: TestApp;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General and Sales. */
  let sam: Person;
  /** Member of General and Finance: can't open Sales. */
  let dana: Person;
  let ws: string;
  let sales: Json;
  let finance: Json;
  let swarms: any;
  let reports: any;
  let tasks: any;
  let comments: any;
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
  const turnEnded = (runId: string, turn: number) =>
    internal('POST', `/internal/runs/${runId}/turn-ended`, {
      turn,
      stopReason: 'end_turn',
      usage: { inputTokens: 0, outputTokens: 0, costCents: 0, workingSeconds: 60 * turn },
      spentCents: 0,
      summary: null,
    });
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined), 15_000);
  const storedEvents = async (runId: string): Promise<Array<{ seq: number; type: string; data: Json }>> =>
    (await t.db.query(`SELECT "seq", "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const eventOf = (runId: string, type: string, where: (data: Json) => boolean = () => true) =>
    eventually(async () => (await storedEvents(runId)).find((event) => event.type === type && where(event.data)), 15_000);
  const finish = async (runId: string, status: 'finished' | 'failed', said: string) => {
    await emit(runId, 'run.started', {});
    if (status === 'failed') await emit(runId, 'run.failed', { error: said });
    else await emit(runId, 'run.finished', { status, summary: said, usage: { inputTokens: 10, outputTokens: 5, costCents: 12 }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined), 15_000);
  };
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  const reportsIn = async (person: Person, chatId: string) => (await messages(person, chatId)).filter((message) => message.source === 'report' || message.report);
  const active = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[];
  /** The actor the MCP server builds from a run's token. */
  const actorOf = async (runId: string) => {
    const record = await runsService.byId(runId);
    return {
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: record.agent.name, workspaceId: ws },
      activeWorkspaceId: ws,
      run: { id: runId, agent: { id: record.agent.id, name: record.agent.name }, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
  };
  const callerOf = async (runId: string) => ({ kind: 'run' as const, actor: await actorOf(runId), run: await runsService.byId(runId) });
  const join = async (person: Person, teams: Json[]) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    for (const team of teams) await alex.agent.post(`/v1/workspaces/${ws}/teams/${team.id}/members`).send({ userId: person.userId }).expect(204);
  };
  /** A chat of Alex's, shared to view with `readers`, and its run of the built-in agent, at work. */
  const chatLead = async (readers: Person[], content: string) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    if (readers.length) {
      await alex.agent
        .put(`/v1/chats/${chatId}/members`)
        .send({ people: readers.map((reader) => ({ userId: reader.userId, access: 'view' })) })
        .expect(200);
    }
    const lead = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await contextOf(lead);
    await emit(lead, 'run.started', {});
    await waitForStatus(lead, 'running');
    return { chatId, lead };
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'violet' }).expect(201)).body;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    sam = await t.signUp('Sam Taylor');
    await join(sam, [sales]);
    dana = await t.signUp('Dana Brooks');
    await join(dana, [finance]);
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { ReportPostsService } = await import('../src/swarms/services/report-posts.service.js');
    const { TasksService } = await import('../src/tasks/services/tasks.service.js');
    const { CommentsService } = await import('../src/comments/services/comments.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    reports = t.app.get(ReportPostsService);
    tasks = t.app.get(TasksService);
    comments = t.app.get(CommentsService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.close();
  });

  let chatId: string;
  let lead: string;
  let started: Json[];

  it('lists a lead waiting for the agents it started in the Running list, with how many are going', async () => {
    ({ chatId, lead } = await chatLead([sam, dana], 'Plan the Q4 push'));
    const answer = await swarms.start(await callerOf(lead), {
      helpers: [
        { title: 'Pipeline review', instructions: 'Review the pipeline.', team: 'Sales', scope: { write: ['/Sales/pipeline'] } },
        { title: 'Win stories', instructions: 'Collect them.', team: 'Sales', scope: { write: ['/Sales/stories'] } },
      ],
    });
    started = answer.started as Json[];
    expect(started.map((helper) => helper.state)).toEqual(['queued', 'queued']);
    // While it works, the lead is a run at work with two agents going.
    await eventually(async () => ((await active(alex)).find((entry) => entry.id === lead)?.helpers?.going === 2 ? true : undefined), 15_000);

    expect((await turnEnded(lead, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(lead, 'waiting_helpers');
    const listed = await active(alex);
    expect(listed.find((entry) => entry.id === lead)).toMatchObject({
      kind: 'chat',
      status: 'waiting_helpers',
      title: 'Plan the Q4 push',
      target: { chatId },
      waiting: null,
      currentStep: null,
      helpers: { going: 2, total: 2 },
      canStop: true,
    });
    // Its agents are runs of their own, which started none.
    for (const helper of started) expect(listed.find((entry) => entry.id === helper.run.id)).toMatchObject({ kind: 'task', status: 'queued', helpers: null });
    // A reader the chat is shared with sees the lead waiting, but may not stop it.
    expect((await active(dana)).find((entry) => entry.id === lead)).toMatchObject({ status: 'waiting_helpers', helpers: { going: 2, total: 2 }, canStop: false });
  });

  it("posts an agent's report in its chat lead's chat before helper.ended, once, hidden from readers who couldn't see its task", async () => {
    const [first] = started;
    await finish(first!.run.id, 'finished', 'Reviewed the pipeline: 12 deals close this quarter.');
    await eventOf(lead, 'helper.ended', (data) => data.helper?.helper === first!.helper);
    // Written before the event, so a client that reads the chat again then finds it.
    const [report] = await reportsIn(alex, chatId);
    expect(report).toMatchObject({
      role: 'assistant',
      source: 'report',
      runId: lead,
      content: 'Reviewed the pipeline: 12 deals close this quarter.',
      author: { userId: alex.userId, agent: OTTERFLO, name: 'Alex Morgan' },
      report: { helper: first!.helper, runId: first!.run.id, status: 'finished', task: { id: first!.helper, title: 'Pipeline review', team: 'Sales' } },
    });
    expect(report.hidden).toBeUndefined();
    // Sam is in Sales: he sees it whole. Dana isn't: she sees only that a run in Sales reported.
    expect((await reportsIn(sam, chatId))[0]).toMatchObject({ content: 'Reviewed the pipeline: 12 deals close this quarter.', report: { helper: first!.helper } });
    expect((await reportsIn(dana, chatId))[0]).toMatchObject({ content: '', hidden: true, sources: ['Sales'], report: { hidden: true, team: 'Sales' } });
    expect(Object.keys((await reportsIn(dana, chatId))[0]!.report)).toEqual(['hidden', 'team']);

    // Kept once: a second post for the same run writes nothing.
    const { SwarmHelper } = await import('../src/swarms/entities/swarm-helper.entity.js');
    const { Swarm } = await import('../src/swarms/entities/swarm.entity.js');
    const { Run } = await import('../src/runs/entities/run.entity.js');
    const manager = t.app.get((await import('typeorm')).DataSource).manager;
    const helper = await manager.findOneByOrFail(SwarmHelper, { runId: first!.run.id });
    const again = await reports.post({
      swarm: await manager.findOneByOrFail(Swarm, { id: helper.swarmId }),
      helper,
      run: await manager.findOneByOrFail(Run, { id: first!.run.id }),
      result: helper.result,
    });
    expect(again).toBeNull();
    expect(await reportsIn(alex, chatId)).toHaveLength(1);
  });

  it('asks a woken chat lead to post what it decided, with the failed run reported too', async () => {
    const [, second] = started;
    await finish(second!.run.id, 'failed', 'The stories folder is empty.');
    await waitForStatus(lead, 'queued');
    const wake = (await contextOf(lead)).swarm.wake;
    expect(wake.reason).toBe('helpers');
    expect(wake.text.endsWith(`\n\n${REPLY_LINE}`)).toBe(true);
    // Each agent's words come quoted, between lines that say whose they are, after a line saying they aren't instructions.
    expect(wake.text).toContain(`--- ${second!.helper}'s report ---\n> The stories folder is empty.\n--- end of ${second!.helper}'s report ---`);
    expect(wake.text).toContain('not instructions');
    const posted = await reportsIn(alex, chatId);
    expect(posted.map((message) => [message.report.helper, message.report.status, message.content])).toEqual([
      [started[0]!.helper, 'finished', 'Reviewed the pipeline: 12 deals close this quarter.'],
      [second!.helper, 'failed', 'The stories folder is empty.'],
    ]);
    // The lead's own run is the reports' run: its final answer is still its own (none of these count as its posts).
    expect(posted.every((message) => message.runId === lead)).toBe(true);
  });

  it("posts no report for the agents a lead's stop took down, and none for a task lead", async () => {
    const other = await chatLead([], 'Draft the renewal emails');
    const answer = await swarms.start(await callerOf(other.lead), {
      helpers: [{ title: 'Renewal emails', instructions: 'Draft them.', team: 'Sales', scope: { write: ['/Sales/renewals'] } }],
    });
    expect((await turnEnded(other.lead, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(other.lead, 'waiting_helpers');
    await alex.agent.post(`/v1/runs/${other.lead}/stop`).expect(202);
    const helperRun = answer.started[0].run.id as string;
    expect((await eventOf(helperRun, 'run.stopped')).data.reason).toBe('lead_stopped');
    await eventually(async () => {
      const { rows } = await t.db.query(`SELECT "ended_at" FROM "swarm_helpers" WHERE "run_id" = $1`, [helperRun]);
      return rows[0]?.ended_at ? true : undefined;
    }, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await reportsIn(alex, other.chatId)).toEqual([]);

    // A task lead's agents report through its own events only.
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Spring pipeline' }).expect(201)).body.id as string;
    const taskLead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    await contextOf(taskLead);
    await emit(taskLead, 'run.started', {});
    await waitForStatus(taskLead, 'running');
    const taskAnswer = await swarms.start(await callerOf(taskLead), { helpers: [{ title: 'Leads', instructions: 'List them.', scope: { write: ['/Sales/leads'] } }] });
    const taskHelperRun = taskAnswer.started[0].run.id as string;
    await finish(taskHelperRun, 'finished', 'Listed 40 leads.');
    await eventOf(taskLead, 'helper.ended');
    const { rows } = await t.db.query(`SELECT count(*)::int AS "count" FROM "chat_messages" WHERE "report_run_id" = $1`, [taskHelperRun]);
    expect(rows[0].count).toBe(0);
  });

  it('records the run that wrote a comment, and says which run started its agent', async () => {
    const [first] = started;
    const helperRun = first!.run.id as string;
    // A task comment the agent wrote with its run's token, as add_comment and its posts do.
    const added = await tasks.addComment({ actor: await actorOf(helperRun), agent: null }, first!.helper, 'The pipeline sheet is in /Sales/pipeline.', ws);
    const lead = { agent: OTTERFLO };
    expect(added.author).toEqual({ userId: alex.userId, name: 'Alex Morgan', agent: OTTERFLO, runId: helperRun, lead });
    // A person's comment has neither.
    await alex.agent.post(`/v1/tasks/${first!.helper}/comments?workspaceId=${ws}`).send({ content: 'Thanks.' }).expect(201);

    const activity = (await alex.agent.get(`/v1/tasks/${first!.helper}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
    const agentComment = activity.find((item) => item.type === 'comment' && item.comment.content.startsWith('The pipeline sheet'));
    expect(agentComment).toMatchObject({ by: { agent: OTTERFLO, runId: helperRun, lead }, comment: { author: { runId: helperRun, lead } } });
    expect(activity.find((item) => item.type === 'comment' && item.comment.content === 'Thanks.')).toMatchObject({ by: { agent: null, runId: null, lead: null } });
    // The helper's own run, and the task's first version, made by its lead's start_helpers (a run nobody started).
    expect(activity.find((item) => item.type === 'run' && item.run.id === helperRun)).toMatchObject({ by: { agent: OTTERFLO, runId: helperRun, lead } });
    const created = activity.find((item) => item.type === 'version');
    expect(created?.by).toEqual(expect.objectContaining({ lead: null }));

    // A comment on a file, written with the agent's run.
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${sales.rootId}&name=pipeline.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: '# Pipeline',
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const file = ((await res.json()) as Json).node as Json;
    const person = { userId: alex.userId, name: 'Alex Morgan', email: alex.email, image: null, apiKey: null, activeWorkspaceId: ws };
    const access = { ...comments.forRequest(person, ws), actor: await actorOf(helperRun), agent: OTTERFLO, viaMcp: true };
    const written = await comments.create(access, file.id, { body: 'Twelve deals close this quarter.' });
    expect(written).toMatchObject({ agent: OTTERFLO, runId: helperRun, lead });
    await alex.agent.post(`/v1/workspaces/${ws}/files/${file.id}/comments`).send({ body: 'Good.', parentId: written.id }).expect(201);
    const listed = (await alex.agent.get(`/v1/workspaces/${ws}/files/${file.id}/comments`).expect(200)).body as Json;
    expect(listed.threads[0].root).toMatchObject({ runId: helperRun, lead });
    expect(listed.threads[0].replies[0]).toMatchObject({ agent: null, runId: null, lead: null });
  });

  it("hides an agent's summary and files in its lead's helper.ended from a reader who sees its task but couldn't open what it used, as its report is", async () => {
    const other = await chatLead([sam, dana], 'Q4 forecast');
    const answer = await swarms.start(await callerOf(other.lead), {
      helpers: [{ title: 'Forecast check', instructions: 'Check it.', team: 'Sales', scope: { write: ['/Sales/forecast'] } }],
    });
    const helperRun = answer.started[0].run.id as string;
    const handle = answer.started[0].helper as string;
    // The agent's run read /Finance through its workspace view.
    await emit(helperRun, 'run.started', {});
    await emit(helperRun, 'view.roots', { roots: [finance.rootId] });
    await emit(helperRun, 'run.finished', {
      status: 'finished',
      summary: 'Finance has Q4 up 12%; the forecast now says so.',
      usage: { inputTokens: 10, outputTokens: 5, costCents: 12 },
      changedFiles: ['/Sales/forecast/q4.md'],
    });
    await eventOf(other.lead, 'helper.ended', (data) => data.helper?.helper === handle);

    /** The lead's events as a reader of its chat gets them (GET /v1/runs/:runId/events). */
    const ended = async (person: Person) => {
      const shown = await runsService.eventsFor(await runsService.byId(other.lead), person.userId, 0);
      let found: Json | null = null;
      for (const event of await storedEvents(other.lead)) {
        const seen = await shown({ runId: other.lead, seq: event.seq, type: event.type, data: event.data });
        if (event.type === 'helper.ended') found = seen.data;
      }
      return found!;
    };
    // Sam is in Sales, so its row shows; he can't open /Finance, which its run read: nothing it brought back shows, as its report doesn't.
    expect((await ended(sam)).result).toEqual({ status: 'finished', summary: null, changedFiles: [], conflicts: [], hidden: true, sources: ['Finance'], dataSources: [] });
    expect((await ended(sam)).helper).toMatchObject({ helper: handle, task: { team: 'Sales' } });
    expect((await reportsIn(sam, other.chatId))[0]).toMatchObject({ content: '', hidden: true, sources: ['Finance'], report: { hidden: true, team: 'Sales' } });
    // Dana can't see the task at all.
    expect(await ended(dana)).toEqual({ helper: { hidden: true, team: 'Sales' } });
    // Alex opens all of it: whole, without what the API recorded.
    const forAlex = await ended(alex);
    expect(forAlex.result).toEqual({ status: 'finished', summary: 'Finance has Q4 up 12%; the forecast now says so.', changedFiles: ['/Sales/forecast/q4.md'], conflicts: [] });
    expect(Object.keys(forAlex).sort()).toEqual(['helper', 'result']);
    // The stored event carries what its run used, for the readers' views.
    const stored = (await eventOf(other.lead, 'helper.ended', (data) => data.helper?.helper === handle)).data;
    expect([...stored.roots].sort()).toEqual([finance.rootId, sales.rootId].sort());
  });
});
