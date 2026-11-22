// Agents working on tasks, end to end, with the test playing the agent worker: it reads
// otterflo:runs, fetches a run's context and writes events to otterflo:run-events.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// This suite runs the API as a shared server would: no model endpoints on private networks.
process.env.ALLOW_PRIVATE_MODEL_ENDPOINTS = 'false';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;

const toFields = (flat: string[]) => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));
const OTTERFLO = { id: 'otterflo', name: 'Otterflo' };

describe('agents working on tasks (e2e)', () => {
  let t: TestApp;
  let priya: Person;
  let marcus: Person;
  let sam: Person;
  let dana: Person;
  let ws: string;
  let marketing: { id: string; rootId: string };
  let general: { id: string; rootId: string };
  let fireEnded: (event: Json) => Promise<void>;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };

  const start = (person: Person, taskId: string, body: Json = { agent: 'otterflo' }) =>
    person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send(body);
  const task = async (taskId: string, person: Person = priya) => (await person.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body;
  const activity = async (taskId: string, person: Person = priya) =>
    (await person.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
  const ids = async (person: Person, query: string) =>
    ((await person.agent.get(`/v1/workspaces/${ws}/tasks${query}`).expect(200)).body as Json[]).map((found) => found.id);
  const run = async (runId: string, person: Person = priya) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const waitForRun = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const waitForTask = (taskId: string, status: string) => eventually(async () => ((await task(taskId)).status === status ? true : undefined));

  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const queued = async () => (await t.redis.xrange('otterflo:runs', '-', '+')).map(([, fields]) => toFields(fields).runId);
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;

  /** Status of GET /v1/runs/:runId/events, without waiting for a stream that is still open. */
  const eventsStatus = async (runId: string, person: Person) => {
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` }, signal: controller.signal });
    controller.abort();
    return res.status;
  };

  /** The live file at a path in the mock storage service. */
  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((n) => n.workspaceId === ws && !n.deleted && t.storage.pathOf(n) === path);

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Priya Shah');
    ws = (await t.createWorkspace(owner.agent, 'Northwind')).id;
    const ownerKey = (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    priya = { ...owner, key: ownerKey };
    marcus = await join(await t.signUp('Marcus Lee'), 'member');
    sam = await join(await t.signUp('Sam Okafor'), 'member');
    dana = await join(await t.signUp('Dana Reyes'), 'admin');

    marketing = (await priya.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    general = (await priya.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body[0];
    await priya.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: marcus.userId }).expect(204);
    const project = (await priya.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201)).body;

    const create = (body: Json) => priya.agent.post(`/v1/workspaces/${ws}/tasks`).send(body).expect(201);
    await create({ teamId: marketing.id, projectId: project.id, title: 'Draft launch emails', description: 'Three emails: announcement, reminder, last call.' });
    await create({ teamId: marketing.id, title: 'Plan the webinar' });
    await create({ teamId: marketing.id, projectId: project.id, title: 'Design the banner' });
    await create({ teamId: general.id, title: 'Order team lunch' });

    const { RunHooks } = await import('../src/runs/services/run-hooks.js');
    const hooks = t.app.get(RunHooks);
    fireEnded = (event) => hooks.ended(event as never);
  });
  afterAll(async () => {
    await t?.close();
  });

  let first: Json;

  it('starts an agent on a task: In progress as "Otterflo for Priya Shah", with the run on the board', async () => {
    const res = await start(priya, 'mkt-1').expect(201);
    first = res.body;
    expect(first).toMatchObject({
      workspaceId: ws,
      kind: 'task',
      taskId: 'MKT-1',
      chatId: null,
      agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
      startedBy: { userId: priya.userId, name: 'Priya Shah' },
      status: 'queued',
      mode: 'ask_before_changes',
      budget: { maxCostCents: 500, maxMinutes: 30 },
      sandbox: null,
    });
    expect(await queued()).toContain(first.id);

    const running = { runId: first.id, agentName: 'Otterflo', startedFor: 'Priya Shah', startedAt: first.createdAt };
    const started = await task('MKT-1');
    expect(started).toMatchObject({
      status: 'in_progress',
      startedBy: { type: 'user', id: priya.userId, name: 'Priya Shah' },
      updatedBy: { userId: priya.userId, name: 'Priya Shah', agent: OTTERFLO },
      running,
    });
    // The storage service recorded the change as the agent for the person.
    expect(nodeAt(started.path)!.versions.at(-1)!.createdBy).toEqual({ userId: priya.userId, name: 'Priya Shah', agent: OTTERFLO });
    expect(nodeAt(started.path)!.versions.at(-1)!.content.toString('utf8')).toContain(`started_by: user:${priya.userId}\n`);

    // The board shows the run on its task only, and so does a teammate's.
    const board = (await priya.agent.get(`/v1/workspaces/${ws}/tasks?teamId=${marketing.id}`).expect(200)).body as Json[];
    expect(board.find((found) => found.id === 'MKT-1')!.running).toEqual(running);
    expect(board.filter((found) => found.id !== 'MKT-1').map((found) => found.running)).toEqual([null, null]);
    expect((await task('MKT-1', marcus)).running).toEqual(running);

    // What the worker reads: the task, its file and the project folder to work in.
    const ctx = await contextOf(first.id);
    expect(ctx.instruction).toBe(
      'Work on the task MKT-1: Draft launch emails\n\n' +
        'Three emails: announcement, reminder, last call.\n\n' +
        "The task's file is /Marketing/Spring launch/tasks/MKT-1 Draft launch emails.md. Work in the project folder /Marketing/Spring launch, " +
        "and save what you make there. Don't change the task's status: it moves to In review when you finish.",
    );
    expect(ctx).toMatchObject({ run: { id: first.id, kind: 'task', taskId: 'MKT-1', mode: 'ask_before_changes' }, folder: '/Marketing/Spring launch', rules: {} });
  });

  it('answers 409 while a run is on the task; other tasks can run at the same time', async () => {
    const again = await start(marcus, 'MKT-1').expect(409);
    expect(again.body.error).toEqual({
      code: 'conflict',
      message: 'Otterflo is already working on MKT-1 for Priya Shah. Wait for it to finish, or stop it.',
      runId: first.id,
    });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE task_id = 'MKT-1' AND workspace_id = $1`, [ws])).rows[0].n).toBe(1);

    // Two starts at once on one task: exactly one wins.
    const racing = (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Write the FAQ' }).expect(201)).body.id;
    const both = await Promise.all([start(priya, racing), start(marcus, racing), start(priya, racing)]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    const winner = both.find((res) => res.status === 201)!.body;
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE task_id = $1 AND workspace_id = $2`, [racing, ws])).rows[0].n).toBe(1);
    await priya.agent.post(`/v1/runs/${winner.id}/stop`).expect(202);
    await waitForRun(winner.id, 'stopped');

    // A task without a project: the agent works in the team folder.
    const other = (await start(priya, 'MKT-2').expect(201)).body;
    expect((await contextOf(other.id)).instruction).toContain('Work in the team folder /Marketing, and save what you make there.');
    expect((await contextOf(other.id)).folder).toBe('/Marketing');
    await priya.agent.post(`/v1/runs/${other.id}/stop`).expect(202);
    await waitForRun(other.id, 'stopped');
  });

  it('refuses unknown agents and agents that are not available yet, by name, and changes nothing', async () => {
    const before = await task('MKT-3');
    const runs = await queued();
    const refused = async (body: Json) => (await start(priya, 'MKT-3', body).expect(400)).body.error.message as string;
    expect(await refused({ agent: 'nobody' })).toBe('There is no agent "nobody". To hand the task to an assistant that works over MCP, assign it to them instead.');
    expect(await refused({ agent: 'claude-code' })).toBe(
      "Claude Code can't run tasks on this server yet. Pick another agent, or assign the task to Claude Code so it picks the task up over MCP.",
    );
    expect(await refused({ agent: 'otterflo', where: 'desktop' })).toBe('Otterflo runs inside the agent worker, so it takes no where.');
    await start(priya, 'MKT-3', { agent: 'Bad Id!' }).expect(400);
    await start(priya, 'MKT-3', {}).expect(400);
    await start(priya, 'MKT-3', { agent: 'otterflo', mode: 'yolo' }).expect(400);
    await start(priya, 'MKT-3', { agent: 'otterflo', where: 'moon' }).expect(400);
    await start(priya, 'MKT-3', { agent: 'otterflo', budget: { maxMinutes: 0 } }).expect(400);
    await start(priya, 'MKT-3', { agent: 'otterflo', model: { provider: 'nope', id: 'x' } }).expect(400);
    await start(priya, 'MKT-404').expect(404);
    // Sam isn't in Marketing: its tasks don't exist for him.
    await start(sam, 'MKT-3').expect(404);

    expect(await task('MKT-3')).toMatchObject({ status: 'todo', version: before.version, running: null });
    expect(await queued()).toEqual(runs);
  });

  it('moves the task to In review when the run finishes, as the agent for the person, once', async () => {
    await emit(first.id, 'run.started');
    await emit(first.id, 'step.started', { stepId: 'call-1', tool: { name: 'write_file', server: 'otterflo' }, title: 'Save Launch emails.md' });
    await emit(first.id, 'step.finished', { stepId: 'call-1', status: 'ok', summary: 'Created version 1' });
    await emit(first.id, 'run.finished', {
      status: 'finished',
      summary: 'Drafted the three emails.',
      usage: { inputTokens: 900, outputTokens: 300, costCents: 0.5 },
      changedFiles: ['/Marketing/Spring launch/Launch emails.md'],
    });
    await waitForTask('MKT-1', 'in_review');
    const reviewed = await task('MKT-1');
    expect(reviewed).toMatchObject({ running: null, startedBy: { id: priya.userId }, updatedBy: { userId: priya.userId, name: 'Priya Shah', agent: OTTERFLO } });

    // The run-ended hook fires at least once: firing it again changes nothing.
    const versions = nodeAt(reviewed.path)!.versions.length;
    const ended = {
      runId: first.id,
      workspaceId: ws,
      kind: 'task',
      taskId: 'MKT-1',
      status: 'finished',
      summary: 'Drafted the three emails.',
      changedFiles: [],
      startedBy: { userId: priya.userId, name: 'Priya Shah' },
    };
    await fireEnded(ended);
    await fireEnded(ended);
    expect(nodeAt(reviewed.path)!.versions.length).toBe(versions);

    // The activity: versions, and the run with its summary and changed files, merged by time.
    const items = await activity('MKT-1');
    expect(items.map((item) => item.at)).toEqual([...items.map((item) => item.at)].sort());
    expect(items.filter((item) => item.type === 'version').map((item) => item.version)).toEqual([1, 2, 3]);
    const runs = items.filter((item) => item.type === 'run');
    expect(runs).toEqual([
      {
        type: 'run',
        at: first.createdAt,
        by: { userId: priya.userId, name: 'Priya Shah', agent: OTTERFLO },
        run: expect.objectContaining({
          id: first.id,
          status: 'finished',
          summary: 'Drafted the three emails.',
          changedFiles: ['/Marketing/Spring launch/Launch emails.md'],
          usage: { inputTokens: 900, outputTokens: 300, costCents: 0.5 },
        }),
      },
    ]);
    const byVersion = (version: number) => items.find((item) => item.version === version)!;
    expect(byVersion(2)).toMatchObject({ by: { agent: OTTERFLO }, changes: expect.arrayContaining([{ field: 'status', from: 'todo', to: 'in_progress' }]) });
    expect(byVersion(3)).toMatchObject({ by: { agent: OTTERFLO }, changes: expect.arrayContaining([{ field: 'status', from: 'in_progress', to: 'in_review' }]) });

    // The Inbox: tasks waiting for review whose latest run the caller started.
    expect(await ids(priya, '?status=in_review&startedBy=me')).toEqual(['MKT-1']);
    expect(await ids(marcus, '?status=in_review&startedBy=me')).toEqual([]);
  });

  it('leaves the status alone when a run fails or is stopped, gives the task back, and shows the run in the activity', async () => {
    const failing = (await start(priya, 'MKT-2').expect(201)).body;
    expect((await task('MKT-2')).assignee).toMatchObject({ type: 'agent', id: 'otterflo' });
    await emit(failing.id, 'run.started');
    await emit(failing.id, 'run.failed', { error: 'The model provider refused the key.' });
    await waitForRun(failing.id, 'failed');
    // The task goes back to the person who started the run, as it does when one finishes.
    const back = { type: 'user', id: priya.userId, name: 'Priya Shah' };
    await eventually(async () => ((await task('MKT-2')).assignee?.type === 'user' ? true : undefined));
    expect(await task('MKT-2')).toMatchObject({ status: 'in_progress', running: null, assignee: back });
    const failedItem = (await activity('MKT-2')).find((item) => item.run?.id === failing.id);
    expect(failedItem).toMatchObject({ type: 'run', run: { status: 'failed', error: 'The model provider refused the key.' } });

    // A person moved it back to Todo; a stopped run leaves it there.
    await priya.agent.patch(`/v1/tasks/MKT-2?workspaceId=${ws}`).send({ status: 'todo' }).expect(200);
    const stopping = (await start(priya, 'MKT-2').expect(201)).body;
    expect((await task('MKT-2')).status).toBe('in_progress');
    await priya.agent.post(`/v1/runs/${stopping.id}/stop`).expect(202);
    await waitForRun(stopping.id, 'stopped');
    await eventually(async () => ((await task('MKT-2')).assignee?.type === 'user' ? true : undefined));
    expect(await task('MKT-2')).toMatchObject({ status: 'in_progress', running: null, assignee: back });
    expect((await activity('MKT-2')).filter((item) => item.type === 'run').map((item) => item.run.status)).toEqual(['stopped', 'failed', 'stopped']);
  });

  it('makes startedBy=me the person who started the latest run, and ignores an old run that ends late', async () => {
    // Marcus sends MKT-1 back to an agent: he started its latest run now.
    const second = (await start(marcus, 'MKT-1').expect(201)).body;
    expect(await task('MKT-1')).toMatchObject({
      status: 'in_progress',
      startedBy: { id: marcus.userId, name: 'Marcus Lee' },
      updatedBy: { name: 'Marcus Lee', agent: OTTERFLO },
      running: { runId: second.id, startedFor: 'Marcus Lee' },
    });

    // Priya's old run ends again late (a repeat of its hook): the newer run owns the status.
    await fireEnded({
      runId: first.id,
      workspaceId: ws,
      kind: 'task',
      taskId: 'MKT-1',
      status: 'finished',
      summary: 'Drafted the three emails.',
      changedFiles: [],
      startedBy: { userId: priya.userId, name: 'Priya Shah' },
    });
    expect((await task('MKT-1')).status).toBe('in_progress');

    await emit(second.id, 'run.started');
    await emit(second.id, 'run.finished', { status: 'finished', summary: 'Tightened the reminder.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await waitForTask('MKT-1', 'in_review');
    expect((await task('MKT-1')).updatedBy).toEqual({ userId: marcus.userId, name: 'Marcus Lee', agent: OTTERFLO });

    expect(await ids(priya, '?status=in_review&startedBy=me')).toEqual([]);
    expect(await ids(marcus, '?status=in_review&startedBy=me')).toEqual(['MKT-1']);
    expect(await ids(priya, `?status=in_review&startedBy=user:${marcus.userId}`)).toEqual(['MKT-1']);
    const { TasksService } = await import('../src/tasks/services/tasks.service.js');
    expect((await t.app.get(TasksService).listInReviewStartedBy(ws, marcus.userId)).map((found) => found.id)).toEqual(['MKT-1']);
    // The Inbox is the pending approvals next to those tasks.
    expect((await marcus.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body).toEqual([]);
  });

  it("shows a task's runs to its team (read only), lets owners and admins stop them, and keeps approvals with the person", async () => {
    const watched = (await start(priya, 'MKT-3').expect(201)).body;
    await emit(watched.id, 'run.started');
    const approvalId = randomUUID();
    await emit(watched.id, 'approval.requested', {
      approval: { id: approvalId, tool: 'write_file', title: 'Save banner.md', details: 'Otterflo wants to save /Marketing/Spring launch/banner.md.', input: {} },
    });
    await waitForRun(watched.id, 'waiting_approval');

    // Marcus is in Marketing: he sees the run and its events, with Priya as its person, but can't stop it.
    expect(await run(watched.id, marcus)).toMatchObject({ id: watched.id, startedBy: { userId: priya.userId, name: 'Priya Shah' } });
    expect(await eventsStatus(watched.id, marcus)).toBe(200);
    const refused = await marcus.agent.post(`/v1/runs/${watched.id}/stop`).expect(403);
    expect(refused.body.error.message).toBe('Only the person this run works for, or an owner or admin, can stop it.');
    // Only the person a run works for decides its approvals.
    await marcus.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    await dana.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    expect((await dana.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body).toEqual([]);
    const inbox = (await priya.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body;
    expect(inbox).toMatchObject([{ id: approvalId, run: { kind: 'task', taskId: 'MKT-3', agent: OTTERFLO } }]);
    await priya.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);

    // Sam isn't in Marketing: the run doesn't exist for him.
    await sam.agent.get(`/v1/runs/${watched.id}`).expect(404);
    expect(await eventsStatus(watched.id, sam)).toBe(404);
    await sam.agent.post(`/v1/runs/${watched.id}/stop`).expect(404);

    // Dana is an admin: she sees and stops it. The task stays where it is.
    expect(await run(watched.id, dana)).toMatchObject({ id: watched.id, startedBy: { name: 'Priya Shah' } });
    await dana.agent.post(`/v1/runs/${watched.id}/stop`).expect(202);
    await waitForRun(watched.id, 'stopped');
    const events = await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [watched.id]);
    expect(events.rows[0].data).toEqual({ by: { userId: dana.userId, name: 'Dana Reyes' } });
    expect(await task('MKT-3')).toMatchObject({ status: 'in_progress', running: null });

    // Chat runs stay with their person, as chats do. Admins see that one exists (agent, status,
    // cost) and can stop it, but not what it says: the full story is in test/coding-agents.e2e-spec.ts.
    const chatId = (await priya.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    const chatRun = (await priya.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    expect((await dana.agent.get(`/v1/runs/${chatRun}`).expect(200)).body).toMatchObject({ id: chatRun, contentHidden: true, summary: null });
    expect(await eventsStatus(chatRun, dana)).toBe(403);
    await marcus.agent.get(`/v1/runs/${chatRun}`).expect(404);
    expect(await eventsStatus(chatRun, marcus)).toBe(404);
    await priya.agent.post(`/v1/runs/${chatRun}/stop`).expect(202);
  });

  it("gives a copy of a task's ID none of that task's runs", async () => {
    const watched = (await start(priya, 'MKT-1').expect(201)).body;
    // Sam writes a file into General's tasks/ that claims MKT-1, which lives in Marketing.
    const token = (await sam.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token;
    const folder = nodeAt('/General/tasks')!;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${folder.id}&name=${encodeURIComponent('MKT-1 copy.md')}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: '---\nid: MKT-1\ntitle: A copy\nstatus: todo\n---\n',
    });
    expect(res.status).toBe(201);
    const copy = await eventually(async () => {
      const found = ((await sam.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).find((item) => item.title === 'A copy');
      return found?.error ? found : undefined;
    });
    expect(copy).toMatchObject({ id: 'MKT-1', running: null, error: expect.stringMatching(/MKT-1 is also the ID of/) });
    expect(await task('MKT-1', sam)).toMatchObject({ title: 'A copy', running: null });
    expect((await activity('MKT-1', sam)).filter((item) => item.type === 'run')).toEqual([]);
    await sam.agent.get(`/v1/runs/${watched.id}`).expect(404);
    expect((await start(sam, 'MKT-1').expect(400)).body.error.message).toMatch(/^MKT-1 is also the ID of \/Marketing\/Spring launch\/tasks\/MKT-1 /);
    // The real task still shows its run to its team.
    expect((await task('MKT-1', marcus)).running).toMatchObject({ runId: watched.id });
    await priya.agent.post(`/v1/runs/${watched.id}/stop`).expect(202);
  });

  it('runs with a mode: Accept edits and Full access let more run, and Off still holds', async () => {
    const rules = `/v1/workspaces/${ws}/tool-rules`;
    await priya.agent.put(rules).send({ tool: 'restore_version', rule: 'off' }).expect(200);
    const edits = (await start(sam, 'GEN-1', { agent: 'otterflo', mode: 'accept_edits', budget: { maxMinutes: 5 } }).expect(201)).body;
    expect(edits).toMatchObject({ mode: 'accept_edits', budget: { maxCostCents: 500, maxMinutes: 5 }, startedBy: { name: 'Sam Okafor' } });
    // Accept edits covers the sandbox's edit tool too, but not its shell.
    expect((await contextOf(edits.id)).rules).toEqual({ restore_version: 'off', write_file: 'allowed', create_task: 'allowed', update_task: 'allowed', edit: 'allowed' });
    expect((await contextOf(edits.id)).instruction).toContain('Work in the team folder /General');
    await sam.agent.post(`/v1/runs/${edits.id}/stop`).expect(202);
    await waitForRun(edits.id, 'stopped');

    const full = (await start(sam, 'GEN-1', { agent: 'otterflo', mode: 'full_access' }).expect(201)).body;
    expect((await contextOf(full.id)).rules).toEqual({ restore_version: 'off', '*': 'allowed' });
    await sam.agent.post(`/v1/runs/${full.id}/stop`).expect(202);
    await priya.agent.delete(`${rules}/restore_version`).expect(204);
  });

  it('shows runs to agents over MCP: who is working on a task, and its runs in the activity', async () => {
    const watched = (await start(priya, 'MKT-3').expect(201)).body;
    const client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${priya.key}` } } }));
    const call = async (name: string, args: Json) => {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError, result.content[0]?.text).toBeFalsy();
      return JSON.parse(result.content[0]!.text) as Json;
    };
    expect(await call('get_task', { id: 'MKT-3' })).toMatchObject({ id: 'MKT-3', running: 'Otterflo for Priya Shah' });
    const listed = (await call('list_tasks', { team: 'Marketing' })).tasks as Json[];
    expect(listed.find((found) => found.id === 'MKT-3')!.running).toBe('Otterflo for Priya Shah');
    expect(listed.find((found) => found.id === 'MKT-1')!.running).toBeUndefined();

    await emit(watched.id, 'run.failed', { error: 'The model provider refused the key.' });
    await waitForRun(watched.id, 'failed');
    const after = await call('get_task', { id: 'MKT-3' });
    expect(after.running).toBeUndefined();
    expect(after.recentActivity.filter((item: Json) => item.type === 'run').map((item: Json) => [item.by, item.text]).at(-1)).toEqual([
      'Otterflo for Priya Shah',
      'Agent run, failed. The model provider refused the key.',
    ]);
    await client.close();
  });

  it('refuses model endpoints on private networks when ALLOW_PRIVATE_MODEL_ENDPOINTS is false', async () => {
    const path = `/v1/workspaces/${ws}/model-providers`;
    const refused = async (body: Json) => (await priya.agent.post(path).send(body).expect(400)).body.error.message as string;
    const local = (baseUrl: string) => ({ provider: 'openai-compatible', baseUrl, models: ['llama3.3:70b'] });
    expect(await refused(local('http://localhost:11434/v1'))).toMatch(/^localhost \((127\.0\.0\.1|::1)\) is on a private network\. This server doesn't allow model endpoints on private networks\.$/);
    expect(await refused(local('http://10.0.0.8/v1'))).toBe("10.0.0.8 is on a private network. This server doesn't allow model endpoints on private networks.");
    expect(await refused(local('http://[::1]:8080/v1'))).toMatch(/^::1 is on a private network/);
    expect(await refused(local('http://169.254.169.254/latest'))).toMatch(/^169\.254\.169\.254 is on a private network/);
    // OpenAI through a proxy calls an address someone typed in too.
    expect(await refused({ provider: 'openai', apiKey: 'sk-test', baseUrl: 'http://192.168.1.20:8080/v1' })).toMatch(/^192\.168\.1\.20 is on a private network/);
    expect((await priya.agent.get(path).expect(200)).body).toEqual([]);

    // A public address is fine.
    const saved = await priya.agent.post(path).send(local('http://203.0.113.7/v1')).expect(201);
    expect(saved.body).toMatchObject({ provider: 'openai-compatible', baseUrl: 'http://203.0.113.7/v1' });
    await priya.agent.delete(`${path}/${saved.body.id}`).expect(204);
  });
});
