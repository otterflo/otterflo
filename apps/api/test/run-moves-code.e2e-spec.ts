// Moving keeps the code, and running several at once, end to end (contracts/github.md, "Moving
// keeps the code" and "Running several at once"). The test plays a person's Macs over HTTP with
// their tokens and runs' leases: the Mac a run moves from hears a move's stop, pushes, and says on
// its run.finished what it pushed and what it couldn't; the new run's fallback and handoff note
// say what stayed behind. The fake provider stands in for GitHub.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const INSTALLATION = '9013';
const AVAILABLE = ['sandbox:docker|runner-1', 'opencode|runner-1'];
const CLAUDE = { version: '2.1.323', plan: 'max', email: 'alex@acme.example' };
const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const random = () => '00000000-0000-4000-8000-00000000abcd';

describe('moving keeps the code; several at once (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let engineering: { id: string };
  let moves: import('../src/run-locations/moves/services/run-moves.service.js').RunMovesService;
  const mounts = new Map<string, Json>();
  let macBook: Json & { id: string; token: string };
  let macMini: Json & { id: string; token: string };

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (token: string) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.0.1', agents: ['claude-code'], models: [], sandbox: false, sources: [], runs: [], claudeCode: CLAUDE });
  const newMac = async (name: string) => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name }).expect(201)).body as Json;
    expect((await heartbeat(created.token)).status).toBe(200);
    return created as Json & { id: string; token: string };
  };
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  /** A task run on the MacBook, claimed there: its id, lease and context. */
  const onMacBook = async (title: string, body: Json = {}) => {
    await heartbeat(macBook.token);
    const taskId = await newTask(title);
    const started = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${macBook.id}`, ...body }).expect(201)).body as Json;
    const lease = (await call(macBook.token, 'POST', `/v1/runner/runs/${started.id}/claim`)).body.lease as string;
    const context = (await call(lease, 'GET', `/v1/runner/runs/${started.id}/context`)).body as Json;
    return { taskId, runId: started.id as string, lease, context };
  };
  /** The control items the MacBook's inbox holds for a run. */
  const controlsFor = async (runId: string) =>
    ((await call(macBook.token, 'GET', '/v1/runner/work?wait=0&after=0-0')).body.items as Json[]).filter((item) => item.type === 'control' && item.control.runId === runId).map((item) => item.control);
  const instructionOf = async (runId: string) => (await t.db.query(`SELECT instruction FROM runs WHERE id = $1`, [runId])).rows[0].instruction as string;

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: 'e2e-github-webhook-secret' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const { RunMovesService } = await import('../src/run-locations/moves/services/run-moves.service.js');
    moves = t.app.get(RunMovesService);
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    for (const name of ['app', 'lib']) fake.addRepo(INSTALLATION, `acme/${name}`, { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    for (const name of ['app', 'lib']) {
      mounts.set(name, (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: `acme/${name}`, path: `/Engineering/${name}` }).expect(201)).body);
    }
    for (const field of AVAILABLE) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
    macBook = await newMac("Alex's MacBook Pro");
    macMini = await newMac("Alex's Mac mini");
  });

  afterAll(async () => {
    await t?.redis.hdel('otterflo:agents:available', ...AVAILABLE);
    await t?.close();
  });

  it('starts several tasks at once, each as one start would, and skips those that can\'t start with the start\'s own words', async () => {
    const [first, second, third] = [await newTask('Tidy the header'), await newTask('Tidy the footer'), await newTask('Tidy the sidebar')];
    await alex.agent.post(`/v1/tasks/${first}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201);
    const busy = (await alex.agent.post(`/v1/tasks/${first}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(409)).body.error.message as string;
    const missing = (await alex.agent.post(`/v1/tasks/ENG-999/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(404)).body.error.message as string;

    const answer = (await alex.agent.post(`/v1/workspaces/${ws}/task-runs`).send({ taskIds: [first, second, 'ENG-999', third], agent: 'opencode', mode: 'accept_edits' }).expect(200)).body;
    expect(answer.started.map((one: Json) => one.taskId)).toEqual([second, third]);
    expect(answer.started[0].run).toMatchObject({ kind: 'task', taskId: second, agent: { id: 'opencode' }, mode: 'accept_edits', status: 'queued' });
    expect(answer.skipped).toEqual([
      { taskId: first, reason: busy },
      { taskId: 'ENG-999', reason: missing },
    ]);
    // Each is a real start: its task is In progress, as for one start.
    expect((await alex.agent.get(`/v1/tasks/${second}?workspaceId=${ws}`).expect(200)).body.status).toBe('in_progress');

    await alex.agent.post(`/v1/workspaces/${ws}/task-runs`).send({ taskIds: Array.from({ length: 21 }, (_, i) => `ENG-${i + 1}`) }).expect(400);
    await alex.agent.post(`/v1/workspaces/${ws}/task-runs`).send({ taskIds: [] }).expect(400);
    const outsider = await t.signUp('Sam Taylor');
    expect([403, 404]).toContain((await outsider.agent.post(`/v1/workspaces/${ws}/task-runs`).send({ taskIds: [second] })).status);
    for (const started of answer.started) await alex.agent.post(`/v1/runs/${started.run.id}/stop`).expect(202);
  });

  it("asks an awake Mac to save the code when its run moves, and tells the new run what stayed behind", async () => {
    const { runId, lease, context } = await onMacBook('Fix the login page');
    const app = context.repos.find((repo: Json) => repo.repo === 'acme/app');
    const lib = context.repos.find((repo: Json) => repo.repo === 'acme/lib');
    expect([app.gitProxyUrl, app.gitToken]).toEqual([null, null]);
    moves.pushWaitMs = 10_000;
    const moving = alex.agent.post(`/v1/runs/${runId}/move`).send({ where: `mac:${macMini.id}` }).then((res) => res);

    // The MacBook hears a move's stop, naming itself: it commits, pushes, and says so on run.finished.
    const [control] = await eventually(async () => {
      const found = await controlsFor(runId);
      return found.length ? found : undefined;
    });
    expect(control).toEqual({ runId, type: 'stop', reason: 'moved', from: "Alex's MacBook Pro" });
    const finished = {
      status: 'stopped',
      summary: 'Stopped.',
      usage: ZERO_USAGE,
      changedFiles: [],
      conflicts: [],
      pushed: [{ mountId: app.mountId, branch: app.branch, sha: 'c'.repeat(40) }],
      unpushed: [{ mountId: lib.mountId, branch: lib.branch, reason: 'git_push is off' }],
    };
    expect((await call(lease, 'POST', `/v1/runner/runs/${runId}/events`, { events: [{ seq: 1, type: 'run.finished', data: finished }] })).status).toBe(202);

    const res = await moving;
    expect(res.status).toBe(201);
    const moved = res.body as Json;
    expect(moved).toMatchObject({ kind: 'task', sandbox: { kind: 'mac', runnerId: macMini.id } });
    expect((await run(moved.id)).fallback).toMatchObject({
      reason: 'moved',
      from: { where: `mac:${macBook.id}`, name: "Alex's MacBook Pro" },
      notPushed: [{ mountId: lib.mountId, repo: 'acme/lib', reason: 'git_push is off' }],
    });
    const note = await instructionOf(moved.id);
    expect(note).toContain(`Its work in acme/app was pushed to ${app.branch} before the move: the checkout here starts from it.`);
    expect(note).toContain("Changes in acme/lib on Alex's MacBook Pro weren't pushed: they are still there.");
    // The old run kept what its place said.
    const stored = (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'run.finished'`, [runId])).rows[0].data;
    expect(stored).toMatchObject({ status: 'stopped', pushed: finished.pushed, unpushed: finished.unpushed });
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
  });

  it("starts the new run after the wait when the Mac doesn't answer, saying the code may still be there", async () => {
    const { runId, lease, context } = await onMacBook('Speed up search');
    // The MacBook made the task's branch in both repos: the branches the run worked on.
    for (const repo of context.repos as Json[]) {
      expect((await call(lease, 'POST', `/v1/runner/runs/${runId}/github/branches`, { mountId: repo.mountId, branch: repo.branch })).status).toBe(200);
    }
    moves.pushWaitMs = 1_500;
    const began = Date.now();
    const moved = (await alex.agent.post(`/v1/runs/${runId}/move`).send({ where: `mac:${macMini.id}` }).expect(201)).body as Json;
    expect(Date.now() - began).toBeGreaterThanOrEqual(1_500);
    expect(await controlsFor(runId)).toEqual([{ runId, type: 'stop', reason: 'moved', from: "Alex's MacBook Pro" }]);
    const fallback = (await run(moved.id)).fallback as Json;
    expect(fallback.notPushed.map((entry: Json) => entry.repo).sort()).toEqual(['acme/app', 'acme/lib']);
    expect(fallback.notPushed[0].reason).toBe("Alex's MacBook Pro didn't say in time whether it pushed them.");
    expect(await instructionOf(moved.id)).toContain("Alex's MacBook Pro didn't say in time whether it pushed its work, so changes there may not be here yet.");
    await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
  });

  it('keeps the plain stop for a Mac that is asleep: it can\'t push', async () => {
    const { runId } = await onMacBook('Update the readme');
    await t.db.query(`UPDATE runners SET serves = serves || '{"state":"sleeping"}'::jsonb WHERE id = $1`, [macBook.id]);
    try {
      const moved = (await alex.agent.post(`/v1/runs/${runId}/move`).send({ where: `mac:${macMini.id}` }).expect(201)).body as Json;
      expect(await controlsFor(runId)).toEqual([expect.objectContaining({ runId, type: 'stop' })]);
      expect((await controlsFor(runId))[0].reason).toBeUndefined();
      const fallback = (await run(moved.id)).fallback as Json;
      expect(fallback).toMatchObject({ reason: 'moved', from: { name: "Alex's MacBook Pro" } });
      expect(fallback.notPushed).toBeUndefined();
      expect(await instructionOf(moved.id)).toContain("started this on Alex's MacBook Pro, which went to sleep before it finished.");
      expect(await instructionOf(moved.id)).not.toContain('pushed');
      await alex.agent.post(`/v1/runs/${moved.id}/stop`).expect(202);
    } finally {
      await t.db.query(`UPDATE runners SET serves = serves - 'state', last_seen_at = now() WHERE id = $1`, [macBook.id]);
    }
  });

  it('takes what the task was asked for along, however often its run moves', async () => {
    // contracts/tasks-api.md, "Words for the agent": told again before what the run before did, and said on the task once.
    const { runId, taskId } = await onMacBook('Update the install guide', { note: 'Add the steps for Linux.' });
    const asleep = (mac: { id: string }) => t.db.query(`UPDATE runners SET serves = serves || '{"state":"sleeping"}'::jsonb WHERE id = $1`, [mac.id]);
    const awake = async (mac: { id: string; token: string }) => {
      await heartbeat(mac.token);
      await t.db.query(`UPDATE runners SET serves = serves - 'state', last_seen_at = now() WHERE id = $1`, [mac.id]);
    };
    try {
      await asleep(macBook);
      const moved = (await alex.agent.post(`/v1/runs/${runId}/move`).send({ where: `mac:${macMini.id}` }).expect(201)).body as Json;
      expect(await instructionOf(moved.id)).toMatch(/Alex Morgan asks for this now\. [^\n]+:\n\nAdd the steps for Linux\.\n\n.*started this on Alex's MacBook Pro/);
      await awake(macBook);
      await asleep(macMini);
      const back = (await alex.agent.post(`/v1/runs/${moved.id}/move`).send({ where: `mac:${macBook.id}` }).expect(201)).body as Json;
      expect(await instructionOf(back.id)).toMatch(/Alex Morgan asks for this now\. [^\n]+:\n\nAdd the steps for Linux\.\n\n.*started this on Alex's Mac mini/);
      const items = (await alex.agent.get(`/v1/tasks/${taskId}/activity?workspaceId=${ws}`).expect(200)).body as Json[];
      expect(items.filter((item) => item.type === 'comment').map((item) => item.comment.content)).toEqual(['Add the steps for Linux.']);
      await alex.agent.post(`/v1/runs/${back.id}/stop`).expect(202);
    } finally {
      await awake(macBook);
      await awake(macMini);
    }
  });

  it('moves several runs at once, each by the same path, and skips those that can\'t move with the move\'s own words', async () => {
    const one = await onMacBook('Fix the date picker');
    const two = await onMacBook('Fix the time picker');
    const done = await onMacBook('Already done');
    await call(done.lease, 'POST', `/v1/runner/runs/${done.runId}/events`, {
      events: [{ seq: 1, type: 'run.finished', data: { status: 'finished', summary: 'Done.', usage: ZERO_USAGE, changedFiles: [], conflicts: [] } }],
    });
    await eventually(async () => ((await run(done.runId)).finishedAt ? true : undefined));
    const notWaiting = (await alex.agent.post(`/v1/runs/${done.runId}/move`).send({ where: `mac:${macMini.id}` }).expect(409)).body.error.message as string;
    moves.pushWaitMs = 1_000;
    const began = Date.now();
    const answer = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/runs/move`)
        .send({ runIds: [one.runId, done.runId, two.runId, random()], where: `mac:${macMini.id}` })
        .expect(200)
    ).body;
    // All at once: two waits of a second each take about one.
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(answer.moved.map((entry: Json) => entry.runId)).toEqual([one.runId, two.runId]);
    for (const entry of answer.moved) expect((await run(entry.run.id)).movedFrom).toEqual({ runId: entry.runId });
    expect(answer.skipped).toEqual([
      { runId: done.runId, reason: notWaiting },
      { runId: random(), reason: 'Run not found.' },
    ]);
    await alex.agent.post(`/v1/workspaces/${ws}/runs/move`).send({ runIds: ['nope'], where: `mac:${macMini.id}` }).expect(400);
    for (const entry of answer.moved) await alex.agent.post(`/v1/runs/${entry.run.id}/stop`).expect(202);
  });
});
