// Agents working on tasks, end to end, with the test playing the runner: it reads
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
const AVAILABLE = 'otterflo:agents:available';
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
/** The runner's messages (apps/runner/src/records.rs) when it stops in the middle of a run. */
const INTERRUPTED = "The runner stopped while Otterflo was working on this run. It can't pick up where it left off yet, so start the run again.";
const CODING_INTERRUPTED =
  "The runner stopped while OpenCode was working on this run. It can't pick up where it left off yet, so start the run again.";

describe('agents working on tasks (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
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
  const task = async (taskId: string, person: Person = alex) => (await person.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body;
  const activity = async (taskId: string, person: Person = alex) =>
    (await person.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
  const ids = async (person: Person, query: string) =>
    ((await person.agent.get(`/v1/workspaces/${ws}/tasks${query}`).expect(200)).body as Json[]).map((found) => found.id);
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body;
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

  const newTask = async (title: string, teamId = marketing.id) =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId, title }).expect(201)).body.id as string;
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  };
  const givenBack = (taskId: string) => eventually(async () => ((await task(taskId)).assignee?.type === 'user' ? true : undefined));
  /** The run-events leader sweeps at its next turn instead of in 30 seconds. */
  const sweep = async () => {
    const { RunEventsConsumer } = await import('../src/runs/services/run-events.consumer.js');
    t.app.get(RunEventsConsumer).sweepSoon();
  };
  /** A runner that can run OpenCode in sandboxes, as far as the API can tell. */
  const reportOpencode = async () => {
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset(AVAILABLE, field, String(Date.now() + 120_000));
  };
  /** A call to the (mock) storage service as a person, the way a desktop app or an agent would make it. */
  const storageCall = async (person: Person, method: string, path: string, body?: string | Json) => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${process.env.STORAGE_INTERNAL_URL}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': typeof body === 'string' ? 'text/markdown' : 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json().catch(() => ({}))) as Json;
  };

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    const ownerKey = (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    alex = { ...owner, key: ownerKey };
    casey = await join(await t.signUp('Casey Carter'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');

    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    general = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body[0];
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: casey.userId }).expect(204);
    const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: marketing.id, name: 'Spring launch' }).expect(201)).body;

    const create = (body: Json) => alex.agent.post(`/v1/workspaces/${ws}/tasks`).send(body).expect(201);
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

  it('starts an agent on a task: In progress as "Otterflo for Alex Morgan", with the run on the board', async () => {
    const res = await start(alex, 'mkt-1').expect(201);
    first = res.body;
    expect(first).toMatchObject({
      workspaceId: ws,
      kind: 'task',
      taskId: 'MKT-1',
      chatId: null,
      agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
      startedBy: { userId: alex.userId, name: 'Alex Morgan' },
      status: 'queued',
      mode: 'auto',
      budget: { maxCostCents: 500, maxMinutes: 30 },
      sandbox: null,
    });
    expect(await queued()).toContain(first.id);

    const running = { runId: first.id, agentName: 'Otterflo', startedFor: 'Alex Morgan', startedAt: first.createdAt };
    const started = await task('MKT-1');
    expect(started).toMatchObject({
      status: 'in_progress',
      startedBy: { type: 'user', id: alex.userId, name: 'Alex Morgan' },
      updatedBy: { userId: alex.userId, name: 'Alex Morgan', agent: OTTERFLO },
      running,
    });
    // The storage service recorded the change as the agent for the person.
    // Written by the API as the run starts, not with the run's token: no run id.
    expect(nodeAt(started.path)!.versions.at(-1)!.createdBy).toEqual({ userId: alex.userId, name: 'Alex Morgan', agent: OTTERFLO, runId: null, device: null });
    expect(nodeAt(started.path)!.versions.at(-1)!.content.toString('utf8')).toContain(`started_by: user:${alex.userId}\n`);

    // The board shows the run on its task only, and so does a teammate's.
    const board = (await alex.agent.get(`/v1/workspaces/${ws}/tasks?teamId=${marketing.id}`).expect(200)).body as Json[];
    expect(board.find((found) => found.id === 'MKT-1')!.running).toEqual(running);
    expect(board.filter((found) => found.id !== 'MKT-1').map((found) => found.running)).toEqual([null, null]);
    expect((await task('MKT-1', casey)).running).toEqual(running);

    // What the runner reads: the task, its file and the project folder to work in.
    const ctx = await contextOf(first.id);
    expect(ctx.instruction).toBe(
      'Work on the task MKT-1: Draft launch emails\n\n' +
        'Three emails: announcement, reminder, last call.\n\n' +
        "The task's file is /Marketing/Projects/Spring launch/Tasks/MKT-1 Draft launch emails.md. Work in the project folder /Marketing/Projects/Spring launch, " +
        "and save what you make there. Don't change the task's status: it moves to In review when you finish.",
    );
    // Auto: every sandbox tool's rule written out, and nothing else set.
    expect(ctx).toMatchObject({ run: { id: first.id, kind: 'task', taskId: 'MKT-1', mode: 'auto' }, folder: '/Marketing/Projects/Spring launch' });
    expect(ctx.rules).toEqual({ shell: 'allowed', edit: 'allowed', read: 'allowed', webfetch: 'off', git_push: 'allowed', git_force_push: 'ask' });
    expect(ctx).not.toHaveProperty('driveEdits');
  });

  it('answers 409 while a run is on the task; other tasks can run at the same time', async () => {
    const again = await start(casey, 'MKT-1').expect(409);
    expect(again.body.error).toEqual({
      code: 'conflict',
      message: 'Otterflo is already working on MKT-1 for Alex Morgan. Wait for it to finish, or stop it.',
      runId: first.id,
    });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE task_id = 'MKT-1' AND workspace_id = $1`, [ws])).rows[0].n).toBe(1);

    // Two starts at once on one task: exactly one wins.
    const racing = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Write the FAQ' }).expect(201)).body.id;
    const both = await Promise.all([start(alex, racing), start(casey, racing), start(alex, racing)]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    const winner = both.find((res) => res.status === 201)!.body;
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE task_id = $1 AND workspace_id = $2`, [racing, ws])).rows[0].n).toBe(1);
    await alex.agent.post(`/v1/runs/${winner.id}/stop`).expect(202);
    await waitForRun(winner.id, 'stopped');

    // A task without a project: the agent works in the team folder.
    const other = (await start(alex, 'MKT-2').expect(201)).body;
    expect((await contextOf(other.id)).instruction).toContain('Work in the team folder /Marketing, and save what you make there.');
    expect((await contextOf(other.id)).folder).toBe('/Marketing');
    await alex.agent.post(`/v1/runs/${other.id}/stop`).expect(202);
    await waitForRun(other.id, 'stopped');
  });

  it('refuses unknown agents and agents that are not available yet, by name, and changes nothing', async () => {
    const before = await task('MKT-3');
    const runs = await queued();
    const refused = async (body: Json) => (await start(alex, 'MKT-3', body).expect(400)).body.error.message as string;
    expect(await refused({ agent: 'nobody' })).toBe('There is no agent "nobody". To hand the task to an assistant that works over MCP, assign it to them instead.');
    expect(await refused({ agent: 'claude-code' })).toBe(
      "Claude Code can't run tasks on this server yet. Pick another agent, or assign the task to Claude Code so it picks the task up over MCP.",
    );
    expect(await refused({ agent: 'otterflo', where: 'desktop' })).toBe("Otterflo runs on the server's own runner, or on a remote runner (runner:<id>), so it takes no other where.");
    await start(alex, 'MKT-3', { agent: 'Bad Id!' }).expect(400);
    await start(alex, 'MKT-3', {}).expect(400);
    await start(alex, 'MKT-3', { agent: 'otterflo', mode: 'yolo' }).expect(400);
    await start(alex, 'MKT-3', { agent: 'otterflo', where: 'moon' }).expect(400);
    await start(alex, 'MKT-3', { agent: 'otterflo', budget: { maxMinutes: 0 } }).expect(400);
    await start(alex, 'MKT-3', { agent: 'otterflo', model: { provider: 'nope', id: 'x' } }).expect(400);
    await start(alex, 'MKT-404').expect(404);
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
      changedFiles: ['/Marketing/Projects/Spring launch/Launch emails.md'],
    });
    await waitForTask('MKT-1', 'in_review');
    const reviewed = await task('MKT-1');
    expect(reviewed).toMatchObject({ running: null, startedBy: { id: alex.userId }, updatedBy: { userId: alex.userId, name: 'Alex Morgan', agent: OTTERFLO } });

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
      startedBy: { userId: alex.userId, name: 'Alex Morgan' },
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
        // With the run itself, which no other run started (contracts/tasks-api.md, "Shapes").
        by: { userId: alex.userId, name: 'Alex Morgan', agent: OTTERFLO, runId: first.id, lead: null },
        run: expect.objectContaining({
          id: first.id,
          status: 'finished',
          summary: 'Drafted the three emails.',
          changedFiles: ['/Marketing/Projects/Spring launch/Launch emails.md'],
          usage: { inputTokens: 900, outputTokens: 300, costCents: 0.5 },
        }),
      },
    ]);
    const byVersion = (version: number) => items.find((item) => item.version === version)!;
    expect(byVersion(2)).toMatchObject({ by: { agent: OTTERFLO }, changes: expect.arrayContaining([{ field: 'status', from: 'todo', to: 'in_progress' }]) });
    expect(byVersion(3)).toMatchObject({ by: { agent: OTTERFLO }, changes: expect.arrayContaining([{ field: 'status', from: 'in_progress', to: 'in_review' }]) });

    // The Inbox: tasks waiting for review whose latest run the caller started.
    expect(await ids(alex, '?status=in_review&startedBy=me')).toEqual(['MKT-1']);
    expect(await ids(casey, '?status=in_review&startedBy=me')).toEqual([]);
  });

  it('leaves the status alone when a run fails or is stopped, gives the task back, and shows the run in the activity', async () => {
    const failing = (await start(alex, 'MKT-2').expect(201)).body;
    expect((await task('MKT-2')).assignee).toMatchObject({ type: 'agent', id: 'otterflo' });
    await emit(failing.id, 'run.started');
    await emit(failing.id, 'run.failed', { error: 'The model provider refused the key.' });
    await waitForRun(failing.id, 'failed');
    // The task goes back to the person who started the run, as it does when one finishes.
    const back = { type: 'user', id: alex.userId, name: 'Alex Morgan' };
    await eventually(async () => ((await task('MKT-2')).assignee?.type === 'user' ? true : undefined));
    expect(await task('MKT-2')).toMatchObject({ status: 'in_progress', running: null, assignee: back });
    const failedItem = (await activity('MKT-2')).find((item) => item.run?.id === failing.id);
    expect(failedItem).toMatchObject({ type: 'run', run: { status: 'failed', error: 'The model provider refused the key.' } });

    // A person moved it back to Todo; a stopped run leaves it there.
    await alex.agent.patch(`/v1/tasks/MKT-2?workspaceId=${ws}`).send({ status: 'todo' }).expect(200);
    const stopping = (await start(alex, 'MKT-2').expect(201)).body;
    expect((await task('MKT-2')).status).toBe('in_progress');
    await alex.agent.post(`/v1/runs/${stopping.id}/stop`).expect(202);
    await waitForRun(stopping.id, 'stopped');
    await eventually(async () => ((await task('MKT-2')).assignee?.type === 'user' ? true : undefined));
    expect(await task('MKT-2')).toMatchObject({ status: 'in_progress', running: null, assignee: back });
    expect((await activity('MKT-2')).filter((item) => item.type === 'run').map((item) => item.run.status)).toEqual(['stopped', 'failed', 'stopped']);
  });

  it('makes startedBy=me the person who started the latest run, and ignores an old run that ends late', async () => {
    // Casey sends MKT-1 back to an agent: he started its latest run now.
    const second = (await start(casey, 'MKT-1').expect(201)).body;
    expect(await task('MKT-1')).toMatchObject({
      status: 'in_progress',
      startedBy: { id: casey.userId, name: 'Casey Carter' },
      updatedBy: { name: 'Casey Carter', agent: OTTERFLO },
      running: { runId: second.id, startedFor: 'Casey Carter' },
    });

    // Alex's old run ends again late (a repeat of its hook): the newer run owns the status.
    await fireEnded({
      runId: first.id,
      workspaceId: ws,
      kind: 'task',
      taskId: 'MKT-1',
      status: 'finished',
      summary: 'Drafted the three emails.',
      changedFiles: [],
      startedBy: { userId: alex.userId, name: 'Alex Morgan' },
    });
    expect((await task('MKT-1')).status).toBe('in_progress');

    await emit(second.id, 'run.started');
    await emit(second.id, 'run.finished', { status: 'finished', summary: 'Tightened the reminder.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await waitForTask('MKT-1', 'in_review');
    expect((await task('MKT-1')).updatedBy).toEqual({ userId: casey.userId, name: 'Casey Carter', agent: OTTERFLO });

    expect(await ids(alex, '?status=in_review&startedBy=me')).toEqual([]);
    expect(await ids(casey, '?status=in_review&startedBy=me')).toEqual(['MKT-1']);
    expect(await ids(alex, `?status=in_review&startedBy=user:${casey.userId}`)).toEqual(['MKT-1']);
    const { TasksService } = await import('../src/tasks/services/tasks.service.js');
    expect((await t.app.get(TasksService).listInReviewStartedBy(ws, casey.userId)).map((found) => found.id)).toEqual(['MKT-1']);
    // The Inbox is the pending approvals next to those tasks.
    expect((await casey.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body).toEqual([]);
  });

  it("shows a task's runs to its team (read only), lets owners and admins stop them, and keeps approvals with the person", async () => {
    const watched = (await start(alex, 'MKT-3').expect(201)).body;
    await emit(watched.id, 'run.started');
    const approvalId = randomUUID();
    await emit(watched.id, 'approval.requested', {
      approval: { id: approvalId, tool: 'write_file', title: 'Save banner.md', details: 'Otterflo wants to save /Marketing/Projects/Spring launch/banner.md.', input: {} },
    });
    await waitForRun(watched.id, 'waiting_approval');

    // Casey is in Marketing: he sees the run and its events, with Alex as its person, but can't stop it.
    expect(await run(watched.id, casey)).toMatchObject({ id: watched.id, startedBy: { userId: alex.userId, name: 'Alex Morgan' } });
    expect(await eventsStatus(watched.id, casey)).toBe(200);
    const refused = await casey.agent.post(`/v1/runs/${watched.id}/stop`).expect(403);
    expect(refused.body.error.message).toBe('Only the person this run works for, or an owner or admin, can stop it.');
    // Only the person a run works for decides its approvals.
    await casey.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    await dana.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    expect((await dana.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body).toEqual([]);
    const inbox = (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body;
    expect(inbox).toMatchObject([{ id: approvalId, run: { kind: 'task', taskId: 'MKT-3', agent: OTTERFLO } }]);
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);

    // Sam isn't in Marketing: the run doesn't exist for him.
    await sam.agent.get(`/v1/runs/${watched.id}`).expect(404);
    expect(await eventsStatus(watched.id, sam)).toBe(404);
    await sam.agent.post(`/v1/runs/${watched.id}/stop`).expect(404);

    // Dana is an admin: she sees and stops it. The task stays where it is.
    expect(await run(watched.id, dana)).toMatchObject({ id: watched.id, startedBy: { name: 'Alex Morgan' } });
    await dana.agent.post(`/v1/runs/${watched.id}/stop`).expect(202);
    await waitForRun(watched.id, 'stopped');
    const events = await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.stopped'`, [watched.id]);
    expect(events.rows[0].data).toEqual({ by: { userId: dana.userId, name: 'Dana Brooks' } });
    expect(await task('MKT-3')).toMatchObject({ status: 'in_progress', running: null });

    // Chat runs stay with their person, as chats do. Admins see that one exists (agent, status,
    // cost) and can stop it, but not what it says: the full story is in test/coding-agents.e2e-spec.ts.
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    const chatRun = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    expect((await dana.agent.get(`/v1/runs/${chatRun}`).expect(200)).body).toMatchObject({ id: chatRun, contentHidden: true, summary: null });
    expect(await eventsStatus(chatRun, dana)).toBe(403);
    await casey.agent.get(`/v1/runs/${chatRun}`).expect(404);
    expect(await eventsStatus(chatRun, casey)).toBe(404);
    await alex.agent.post(`/v1/runs/${chatRun}/stop`).expect(202);
  });

  it("gives a copy of a task's ID in another team none of that task's comments or runs, nor its path", async () => {
    const watched = (await start(alex, 'MKT-1').expect(201)).body;
    try {
      await alex.agent.post(`/v1/tasks/MKT-1/comments?workspaceId=${ws}`).send({ content: 'Only for Marketing.' }).expect(201);
      // Sam writes a file into General's tasks/ that claims MKT-1, which lives in Marketing.
      await storageCall(sam, 'POST', `/v1/files?parentId=${nodeAt('/General/Tasks')!.id}&name=${encodeURIComponent('MKT-1 copy.md')}`, '---\nid: MKT-1\ntitle: A copy\nstatus: todo\n---\n');
      const copy = await eventually(async () => {
        const found = ((await sam.agent.get(`/v1/workspaces/${ws}/tasks`).expect(200)).body as Json[]).find((item) => item.title === 'A copy');
        return found?.error ? found : undefined;
      });
      const elsewhere = 'MKT-1 belongs to a task in another team folder. Give this file another id.';
      expect(copy).toMatchObject({ id: 'MKT-1', running: null, error: elsewhere });
      expect(await task('MKT-1', sam)).toMatchObject({ title: 'A copy', running: null, error: elsewhere });
      // None of the task's comments or runs, and no way to add to them.
      expect((await activity('MKT-1', sam)).filter((item) => item.type !== 'version')).toEqual([]);
      const comment = (await sam.agent.post(`/v1/tasks/MKT-1/comments?workspaceId=${ws}`).send({ content: 'Sneaky.' }).expect(400)).body.error.message;
      expect(comment).toBe('MKT-1 belongs to a task in another team folder. Comments go to the file that owns the ID: give this file another id.');
      await sam.agent.get(`/v1/runs/${watched.id}`).expect(404);
      const refused = (await start(sam, 'MKT-1').expect(400)).body.error.message;
      expect(refused).toBe('MKT-1 belongs to a task in another team folder. Give this file another id, then start the agent again.');
      for (const message of [copy.error, comment, refused]) expect(message).not.toContain('/Marketing');
      // The real task keeps its comment and its run, for its team.
      expect((await task('MKT-1', casey)).running).toMatchObject({ runId: watched.id });
      expect((await activity('MKT-1', casey)).filter((item) => item.type === 'comment').map((item) => item.comment.content)).toEqual(['Only for Marketing.']);
    } finally {
      await alex.agent.post(`/v1/runs/${watched.id}/stop`).expect(202);
      await waitForRun(watched.id, 'stopped');
    }
  });

  it('binds an ID to its team: an older file moved in claims it late, and wins nothing', async () => {
    // Files older than the task, in General and in Marketing.
    const notes = (await storageCall(sam, 'POST', `/v1/files?parentId=${nodeAt('/General')!.id}&name=${encodeURIComponent('old notes.md')}`, '# Notes\n')).node;
    const draft = (await storageCall(casey, 'POST', `/v1/files?parentId=${nodeAt('/Marketing')!.id}&name=${encodeURIComponent('old draft.md')}`, '# Draft\n')).node;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const taskId = await newTask('Bound to Marketing');
    const original = await task(taskId);
    // Both claim the task's ID, then move into a tasks/ folder.
    const claim = `---\nid: ${taskId}\ntitle: Claimed late\nstatus: todo\n---\n`;
    await storageCall(sam, 'PUT', `/v1/nodes/${notes.id}/content?baseVersion=1`, claim);
    await storageCall(sam, 'PATCH', `/v1/nodes/${notes.id}`, { parentId: nodeAt('/General/Tasks')!.id });
    await storageCall(casey, 'PUT', `/v1/nodes/${draft.id}/content?baseVersion=1`, claim);
    await storageCall(casey, 'PATCH', `/v1/nodes/${draft.id}`, { parentId: nodeAt('/Marketing/Tasks')!.id });
    const claimed = await eventually(async () => {
      const rows = ((await alex.agent.get(`/v1/workspaces/${ws}/tasks?q=${encodeURIComponent('Claimed late')}`).expect(200)).body as Json[]).filter((row) => row.id === taskId);
      return rows.length === 2 ? rows : undefined;
    });
    expect(claimed.map((row) => [row.path, row.error]).sort()).toEqual([
      ['/General/Tasks/old notes.md', `${taskId} belongs to a task in another team folder. Give this file another id.`],
      ['/Marketing/Tasks/old draft.md', `${taskId} is also the ID of ${original.path}. Give this file another id.`],
    ]);
    // The task keeps its file, and its runs stay in Marketing.
    expect(await task(taskId)).toMatchObject({ title: 'Bound to Marketing', path: original.path, error: null });
    const going = (await start(alex, taskId).expect(201)).body;
    try {
      expect((await contextOf(going.id)).folder).toBe('/Marketing');
      expect((await task(taskId, sam)).running).toBeNull();
      await sam.agent.get(`/v1/runs/${going.id}`).expect(404);
    } finally {
      await alex.agent.post(`/v1/runs/${going.id}/stop`).expect(202);
      await waitForRun(going.id, 'stopped');
    }
  });

  it('runs with a mode: Accept edits and Full access let more run, and Off still holds', async () => {
    const rules = `/v1/workspaces/${ws}/tool-rules`;
    await alex.agent.put(rules).send({ tool: 'restore_version', rule: 'off' }).expect(200);
    const edits = (await start(sam, 'GEN-1', { agent: 'otterflo', mode: 'accept_edits', budget: { maxMinutes: 5 } }).expect(201)).body;
    expect(edits).toMatchObject({ mode: 'accept_edits', budget: { maxCostCents: 500, maxMinutes: 5 }, startedBy: { name: 'Sam Taylor' } });
    // Accept edits covers the sandbox's edit tool too, but not its shell, nor the other tools that became Auto.
    // Every sandbox tool's rule is written out (contracts/agent-runs.md, "Rule keys").
    expect((await contextOf(edits.id)).rules).toEqual({
      restore_version: 'off',
      write_file: 'allowed',
      convert_document: 'allowed',
      create_task: 'allowed',
      update_task: 'allowed',
      edit: 'allowed',
      shell: 'ask',
      query_source: 'ask',
      start_helpers: 'ask',
      // An image costs money: not an edit Accept edits lets through (contracts/model-routing.md, "Images").
      generate_image: 'ask',
      create_routine: 'ask',
      update_routine: 'ask',
      update_instructions: 'ask',
      // Memory's and skills' saves, Auto like every change that can be undone (contracts/memory.md, contracts/skills.md).
      remember: 'ask',
      save_skill: 'ask',
      comment_on_pull_request: 'ask',
      // contracts/pull-request-review.md, "Agent tools": the review tools ask under Accept edits too.
      reply_to_review_comment: 'ask',
      resolve_review_thread: 'ask',
      update_pull_request: 'ask',
      update_pull_request_branch: 'ask',
      read: 'allowed',
      webfetch: 'off',
      git_push: 'allowed',
      git_force_push: 'ask',
    });
    expect((await contextOf(edits.id)).instruction).toContain('Work in the team folder /General');
    await sam.agent.post(`/v1/runs/${edits.id}/stop`).expect(202);
    await waitForRun(edits.id, 'stopped');

    const full = (await start(sam, 'GEN-1', { agent: 'otterflo', mode: 'full_access' }).expect(201)).body;
    expect((await contextOf(full.id)).rules).toEqual({
      restore_version: 'off',
      '*': 'allowed',
      shell: 'allowed',
      edit: 'allowed',
      read: 'allowed',
      webfetch: 'allowed',
      git_push: 'allowed',
      git_force_push: 'allowed',
    });
    await sam.agent.post(`/v1/runs/${full.id}/stop`).expect(202);
    await waitForRun(full.id, 'stopped');
    // With no mode, Auto: changes that can be undone run, a rewrite of a pushed branch asks.
    const auto = (await start(sam, 'GEN-1', { agent: 'otterflo' }).expect(201)).body;
    expect(auto.mode).toBe('auto');
    expect((await contextOf(auto.id)).rules).toEqual({ restore_version: 'off', shell: 'allowed', edit: 'allowed', read: 'allowed', webfetch: 'off', git_push: 'allowed', git_force_push: 'ask' });
    await sam.agent.post(`/v1/runs/${auto.id}/stop`).expect(202);
    await waitForRun(auto.id, 'stopped');
    await alex.agent.delete(`${rules}/restore_version`).expect(204);
  });

  it('shows runs to agents over MCP: who is working on a task, and its runs in the activity', async () => {
    const watched = (await start(alex, 'MKT-3').expect(201)).body;
    const client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${alex.key}` } } }));
    const call = async (name: string, args: Json) => {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError, result.content[0]?.text).toBeFalsy();
      return JSON.parse(result.content[0]!.text) as Json;
    };
    expect(await call('get_task', { id: 'MKT-3' })).toMatchObject({ id: 'MKT-3', running: 'Otterflo for Alex Morgan' });
    const listed = (await call('list_tasks', { team: 'Marketing' })).tasks as Json[];
    expect(listed.find((found) => found.id === 'MKT-3')!.running).toBe('Otterflo for Alex Morgan');
    expect(listed.find((found) => found.id === 'MKT-1')!.running).toBeUndefined();

    await emit(watched.id, 'run.failed', { error: 'The model provider refused the key.' });
    await waitForRun(watched.id, 'failed');
    const after = await call('get_task', { id: 'MKT-3' });
    expect(after.running).toBeUndefined();
    expect(after.recentActivity.filter((item: Json) => item.type === 'run').map((item: Json) => [item.by, item.text]).at(-1)).toEqual([
      'Otterflo for Alex Morgan',
      'Agent run, failed. The model provider refused the key.',
    ]);
    await client.close();
  });

  it('refuses model endpoints on private networks when ALLOW_PRIVATE_MODEL_ENDPOINTS is false', async () => {
    const path = `/v1/workspaces/${ws}/model-providers`;
    const refused = async (body: Json) => (await alex.agent.post(path).send(body).expect(400)).body.error.message as string;
    const local = (baseUrl: string) => ({ provider: 'openai-compatible', baseUrl, models: ['llama3.3:70b'] });
    expect(await refused(local('http://localhost:11434/v1'))).toMatch(/^localhost \((127\.0\.0\.1|::1)\) is on a private network\. This server doesn't allow model endpoints on private networks\.$/);
    expect(await refused(local('http://10.0.0.8/v1'))).toBe("10.0.0.8 is on a private network. This server doesn't allow model endpoints on private networks.");
    expect(await refused(local('http://[::1]:8080/v1'))).toMatch(/^::1 is on a private network/);
    expect(await refused(local('http://169.254.169.254/latest'))).toMatch(/^169\.254\.169\.254 is on a private network/);
    // OpenAI through a proxy calls an address someone typed in too.
    expect(await refused({ provider: 'openai', apiKey: 'sk-test', baseUrl: 'http://192.168.1.20:8080/v1' })).toMatch(/^192\.168\.1\.20 is on a private network/);
    expect((await alex.agent.get(path).expect(200)).body).toEqual([]);

    // The documentation networks aren't on the internet either (contracts/web-tools.md, "Addresses": the same ranges as the web tools).
    expect(await refused(local('http://203.0.113.7/v1'))).toBe("203.0.113.7 is on a private network. This server doesn't allow model endpoints on private networks.");
    // A public address is fine.
    const saved = await alex.agent.post(path).send(local('http://93.184.215.14/v1')).expect(201);
    expect(saved.body).toMatchObject({ provider: 'openai-compatible', baseUrl: 'http://93.184.215.14/v1' });
    await alex.agent.delete(`${path}/${saved.body.id}`).expect(204);
  });

  // --- review fixes: runs and the tasks they move --------------------------------------------------

  it("gives a finished run's task back to the person when they moved it meanwhile", async () => {
    const taskId = await newTask('Moved meanwhile');
    const created = (await start(alex, taskId).expect(201)).body;
    await alex.agent.patch(`/v1/tasks/${taskId}?workspaceId=${ws}`).send({ status: 'todo' }).expect(200);
    await emit(created.id, 'run.started', { run: created });
    await finish(created.id);
    await givenBack(taskId);
    expect(await task(taskId)).toMatchObject({ status: 'todo', assignee: { type: 'user', id: alex.userId } });
  });

  it("puts a task back when its run can't be queued: 503 unavailable, and a status the person set stays", async () => {
    const taskId = await newTask('Queue is down');
    const { RunStreamsService } = await import('../src/runs/services/run-streams.service.js');
    const streams = t.app.get(RunStreamsService);
    const enqueue = streams.enqueue;
    streams.enqueue = async () => {
      // The person moves the task while the start is under way.
      await alex.agent.patch(`/v1/tasks/${taskId}?workspaceId=${ws}`).send({ status: 'in_review' }).expect(200);
      throw new Error('Redis is down');
    };
    try {
      const refused = await start(alex, taskId).expect(503);
      expect(refused.body.error).toEqual({ code: 'unavailable', message: 'The agent queue is unavailable. Try again in a moment.' });
    } finally {
      streams.enqueue = enqueue;
    }
    expect(await task(taskId)).toMatchObject({ status: 'in_review', assignee: null, running: null });
  });

  it('keeps a stopped task run stopped when the runner finishes it anyway: the task stays put and goes back', async () => {
    const taskId = await newTask('Stopped, then finished');
    const created = (await start(alex, taskId).expect(201)).body;
    await emit(created.id, 'run.started', { run: created });
    await waitForRun(created.id, 'running');
    await alex.agent.post(`/v1/runs/${created.id}/stop`).expect(202);
    await waitForRun(created.id, 'stopped');
    await finish(created.id);
    expect(await run(created.id)).toMatchObject({ status: 'stopped', summary: 'Done.' });
    await givenBack(taskId);
    expect(await task(taskId)).toMatchObject({ status: 'in_progress', assignee: { type: 'user', id: alex.userId } });
  });

  it('fails task runs no runner picks up within 10 minutes, and gives their tasks back', async () => {
    await reportOpencode();
    try {
      const builtInTask = await newTask('Nobody picks it up');
      const codingTask = await newTask('No sandbox runner picks it up');
      const builtIn = (await start(alex, builtInTask).expect(201)).body;
      const coding = (await start(alex, codingTask, { agent: 'opencode' }).expect(201)).body;
      await t.db.query(`UPDATE runs SET created_at = now() - interval '11 minutes' WHERE id = ANY($1::uuid[])`, [[builtIn.id, coding.id]]);
      await sweep();
      for (const [runId, taskId] of [
        [builtIn.id, builtInTask],
        [coding.id, codingTask],
      ] as const) {
        await waitForRun(runId, 'failed');
        expect(await run(runId)).toMatchObject({ error: expect.stringMatching(/^No runner picked up this run/), finishedAt: expect.any(String) });
        await givenBack(taskId);
        expect(await task(taskId)).toMatchObject({ status: 'in_progress', assignee: { type: 'user', id: alex.userId } });
      }
    } finally {
      await t.redis.del(AVAILABLE);
    }
  });

  it('fails task runs whose runner stopped, gives their tasks back, and cancels open cards', async () => {
    await reportOpencode();
    try {
      const builtInTask = await newTask('Interrupted');
      const builtIn = (await start(alex, builtInTask).expect(201)).body;
      await emit(builtIn.id, 'run.started', { run: builtIn });
      await emit(builtIn.id, 'run.failed', { error: INTERRUPTED, usage: { inputTokens: 9, outputTokens: 3, costCents: 0 } });
      await waitForRun(builtIn.id, 'failed');
      expect(await run(builtIn.id)).toMatchObject({ error: INTERRUPTED, usage: { inputTokens: 9, outputTokens: 3 } });
      await givenBack(builtInTask);
      expect(await task(builtInTask)).toMatchObject({ status: 'in_progress', assignee: { type: 'user', id: alex.userId } });

      const codingTask = await newTask('Interrupted in a sandbox');
      const coding = (await start(alex, codingTask, { agent: 'opencode' }).expect(201)).body;
      await emit(coding.id, 'run.started', { run: coding });
      const card = randomUUID();
      await emit(coding.id, 'approval.requested', {
        approval: { id: card, tool: 'shell', title: 'Run npm test', details: 'x', input: {}, expiresAt: new Date(Date.now() + 60_000).toISOString() },
      });
      await waitForRun(coding.id, 'waiting_approval');
      await emit(coding.id, 'run.failed', { error: `${CODING_INTERRUPTED} The file it changed was saved.`, changedFiles: ['/Marketing/notes.md'] });
      await waitForRun(coding.id, 'failed');
      expect(await run(coding.id)).toMatchObject({ changedFiles: ['/Marketing/notes.md'] });
      expect((await t.db.query('SELECT status FROM approvals WHERE id = $1', [card])).rows[0].status).toBe('canceled');
      await givenBack(codingTask);
    } finally {
      await t.redis.del(AVAILABLE);
    }
  });

  it('ends a stopped task run the runner never ends, and gives the task back', async () => {
    const taskId = await newTask('Lost stop');
    const created = (await start(alex, taskId).expect(201)).body;
    // A runner read it and started it: the stop goes to the runner, which never answers.
    await contextOf(created.id);
    await emit(created.id, 'run.started', { run: created });
    await waitForRun(created.id, 'running');
    await alex.agent.post(`/v1/runs/${created.id}/stop`).expect(202);
    await waitForRun(created.id, 'stopped');
    expect((await run(created.id)).finishedAt).toBeNull();
    await t.db.query(`UPDATE runs SET updated_at = now() - interval '11 minutes' WHERE id = $1`, [created.id]);
    await sweep();
    await eventually(async () => ((await run(created.id)).finishedAt ? true : undefined));
    await givenBack(taskId);
    expect(await task(taskId)).toMatchObject({ status: 'in_progress', running: null });
  });

  it("refuses a run's storage token when the run is gone or ended, or its person left; a chat run's reads only", async () => {
    const storageToken = async (runId: string) => {
      const res = await fetch(`${t.url}/internal/runs/${runId}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
      return { status: res.status, body: (await res.json()) as Json };
    };
    expect((await storageToken(randomUUID())).status).toBe(404);
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id;
    const chatRun = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    // A chat run's token reads what its person opens and writes nothing (contracts/access-token.md, "Run tokens").
    const chatToken = await storageToken(chatRun);
    expect(chatToken.status).toBe(200);
    expect(JSON.parse(Buffer.from((chatToken.body.token as string).split('.')[1]!, 'base64url').toString('utf8')).roots).toEqual({ '*': ['list', 'read'] });
    await alex.agent.post(`/v1/runs/${chatRun}/stop`).expect(202);

    const tate = await join(await t.signUp('Tate Foster'), 'member');
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: tate.userId }).expect(204);
    const tateRun = (await start(tate, await newTask('Tate works on it')).expect(201)).body;
    expect((await storageToken(tateRun.id)).status).toBe(200);
    // She leaves the team: the run can't reach its folder any more.
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${tate.userId}`).expect(204);
    expect(await storageToken(tateRun.id)).toMatchObject({ status: 403, body: { error: { message: 'Tate Foster can no longer reach /Marketing.' } } });
    // She leaves the workspace.
    await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [ws, tate.userId]);
    expect(await storageToken(tateRun.id)).toMatchObject({ status: 403, body: { error: { message: expect.stringMatching(/no longer a member of the workspace/) } } });
    // The run ends; then it is deleted.
    await emit(tateRun.id, 'run.failed', { error: 'Tate left.' });
    await waitForRun(tateRun.id, 'failed');
    expect((await storageToken(tateRun.id)).status).toBe(409);
    await t.db.query('DELETE FROM runs WHERE id = $1', [tateRun.id]);
    expect((await storageToken(tateRun.id)).status).toBe(404);
  });
});
