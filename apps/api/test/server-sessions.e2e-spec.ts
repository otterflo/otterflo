// Sessions and the workspace view on a server (contracts/run-locations.md, "Sessions on a server",
// "The workspace's files there"): a runner whose heartbeat says `sessions: true` gets a session per
// conversation and person in its runs' contexts, reports their states and takes eviction tokens
// with its runner token, for its own sessions only, and hears of the ones the API ends through its
// work poll. One that says `view: true` gets the view's storage tokens, chat runs included. The
// runner is played over HTTP.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
type RunnerRow = { id: string; token: string };

const LOCAL_MODEL = { provider: 'openai-compatible', id: 'local-model' };
const claimsOf = (jwt: string): Json => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

describe('sessions and the view on a server (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let general: string;
  let engineering: { id: string; rootId: string };
  let box: RunnerRow;
  let copier: RunnerRow;
  /** Runs each runner holds, for its heartbeats. */
  const holds = new Map<string, string[]>();

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (runner: RunnerRow, extra: Json) =>
    call(runner.token, 'POST', '/v1/runner/heartbeat', {
      version: '0.4.0',
      agents: ['opencode', 'otterflo'],
      models: ['openai-compatible'],
      sandbox: true,
      sources: [],
      runs: holds.get(runner.id) ?? [],
      ...extra,
    });
  const newRunner = async (name: string, serves: Json): Promise<RunnerRow> => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name }).expect(201)).body as RunnerRow;
    expect((await heartbeat(created, serves)).status).toBe(200);
    return created;
  };
  const poll = (runner: RunnerRow, query: string) => call(runner.token, 'GET', `/v1/runner/work?${query}`);
  const cursorOf = async (runner: RunnerRow) => (await poll(runner, 'wait=0&runs=0')).body.cursor as string;
  /** Polls from `cursor` until a `session` item for `id` comes. */
  const ended = (runner: RunnerRow, cursor: { at: string }, id: string): Promise<Json> =>
    eventually(async () => {
      const answer = (await poll(runner, `wait=1&runs=0&after=${cursor.at}`)).body;
      cursor.at = answer.cursor;
      return (answer.items as Json[]).find((item) => item.type === 'session' && item.session.id === id);
    }, 20_000);
  const claim = async (runner: RunnerRow, runId: string): Promise<string> => {
    const claimed = await call(runner.token, 'POST', `/v1/runner/runs/${runId}/claim`);
    expect(claimed.status).toBe(200);
    holds.set(runner.id, [...(holds.get(runner.id) ?? []), runId]);
    return claimed.body.lease as string;
  };
  const taskRun = async (runner: RunnerRow, taskId: string, who: Person = alex): Promise<{ runId: string; lease: string }> => {
    const runId = (await who.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'opencode', model: LOCAL_MODEL, where: `runner:${runner.id}` }).expect(201)).body
      .id as string;
    return { runId, lease: await claim(runner, runId) };
  };
  const chatRun = async (runner: RunnerRow, chatId: string, who: Person = alex): Promise<{ runId: string; lease: string }> => {
    const sent = (
      await who.agent
        .post(`/v1/chats/${chatId}/messages`)
        .send({ content: 'Summarize the launch plan.', agent: { id: 'otterflo', model: LOCAL_MODEL, where: `runner:${runner.id}` } })
        .expect(201)
    ).body;
    return { runId: sent.runId as string, lease: await claim(runner, sent.runId) };
  };
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const newChat = async (who: Person = alex) => (await who.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
  const context = (run: { runId: string; lease: string }) => call(run.lease, 'GET', `/v1/runner/runs/${run.runId}/context`);
  const finish = async (run: { runId: string; lease: string }) => {
    const events = [
      { seq: 1, type: 'run.started', data: {} },
      { seq: 2, type: 'run.finished', data: { status: 'finished', summary: 'Done.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] } },
    ];
    expect((await call(run.lease, 'POST', `/v1/runner/runs/${run.runId}/events`, { events })).status).toBe(202);
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${run.runId}`)).body.finishedAt ? true : undefined));
  };
  const report = (runner: RunnerRow, sessionId: string, body: Json) => call(runner.token, 'POST', `/v1/runner/sessions/${sessionId}/state`, body);
  const evictionToken = (runner: RunnerRow, sessionId: string) => call(runner.token, 'POST', `/v1/runner/sessions/${sessionId}/storage-token`);
  const sessionRow = async (id: string) => (await t.db.query('SELECT state, sandbox_id, end_reason, ended_at, key FROM agent_sessions WHERE id = $1', [id])).rows[0] as Json;
  const sweep = async () => {
    const { SessionsService } = await import('../src/sessions/services/sessions.service.js');
    return t.app.get(SessionsService).sweep();
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    // An admin: a team server takes owners' and admins' runs.
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!.rootId as string;
    box = await newRunner('build-box', { sessions: true, view: true });
    copier = await newRunner('copy-box', {});
  });
  afterAll(async () => {
    await t?.close();
  });

  let taskSession: string;
  let taskId: string;

  it("gives a task run on a server that keeps sessions its session there, and the next run the same one", async () => {
    taskId = await newTask('Fix the login page');
    const one = await taskRun(box, taskId);
    const first = await context(one);
    expect(first.status).toBe(200);
    expect(first.body.session).toEqual({ id: expect.any(String), key: `runner:${box.id}:task:${ws}:${taskId}:${alex.userId}` });
    taskSession = first.body.session.id;
    expect((await alex.agent.get(`/v1/runs/${one.runId}`).expect(200)).body.sessionId).toBe(taskSession);
    // Reading the context again names the same session.
    expect((await context(one)).body.session.id).toBe(taskSession);
    // The person's own session for the task is the server's: their latest run went there.
    expect((await alex.agent.get(`/v1/tasks/${taskId}/session?workspaceId=${ws}`).expect(200)).body.session).toMatchObject({
      id: taskSession,
      kind: 'task',
      folder: '/Engineering',
      lastRunId: one.runId,
    });
    await finish(one);

    const two = await taskRun(box, taskId);
    expect((await context(two)).body.session).toEqual({ id: taskSession, key: `runner:${box.id}:task:${ws}:${taskId}:${alex.userId}` });
    await finish(two);
  });

  it('takes state reports and gives eviction tokens with the runner token, for its own sessions only', async () => {
    expect((await report(box, taskSession, { state: 'paused', sandboxId: 'otterflo-sandbox-9f8e7d' })).status).toBe(204);
    expect(await sessionRow(taskSession)).toMatchObject({ state: 'paused', sandbox_id: 'otterflo-sandbox-9f8e7d' });
    expect((await alex.agent.get(`/v1/tasks/${taskId}/session?workspaceId=${ws}`).expect(200)).body.session).toMatchObject({ state: 'paused' });

    const eviction = await evictionToken(box, taskSession);
    expect(eviction.status).toBe(200);
    expect(eviction.headers.get('cache-control')).toBe('no-store');
    // The session's folder only, as the internal route's.
    expect(claimsOf(eviction.body.token as string)).toMatchObject({ sub: alex.userId, ws, roots: { [engineering.rootId]: ['list', 'read', 'write'] } });

    // Another runner, an unknown session, a run lease or the agents service token: none of it opens them.
    expect((await report(copier, taskSession, { state: 'ready' })).status).toBe(404);
    expect((await evictionToken(copier, taskSession)).status).toBe(404);
    expect((await report(box, randomUUID(), { state: 'ready' })).status).toBe(404);
    expect((await report(box, 'not-a-uuid', { state: 'ready' })).status).toBe(404);
    expect((await call(AGENTS_TOKEN, 'POST', `/v1/runner/sessions/${taskSession}/state`, { state: 'ready' })).status).toBe(401);
    expect((await report(box, taskSession, { state: 'asleep' })).status).toBe(400);
    expect((await sessionRow(taskSession)).state).toBe('paused');
  });

  it("never opens a cloud session, or one on the runner none of its runs used, to the runner", async () => {
    // A session on the runner's key that no run leased to it was in.
    const unleased = (
      await t.db.query(
        `INSERT INTO agent_sessions (workspace_id, kind, key, task_id, user_id, agent, folder, root_id)
         VALUES ($1, 'task', $2, 'ENG-99', $3, '{"id":"opencode","name":"OpenCode"}', '/Engineering', $4) RETURNING id`,
        [ws, `runner:${box.id}:task:${ws}:ENG-99:${alex.userId}`, alex.userId, engineering.rootId],
      )
    ).rows[0].id as string;
    expect((await report(box, unleased, { state: 'ready' })).status).toBe(404);
    expect((await evictionToken(box, unleased)).status).toBe(404);
    // A cloud session of one of its own runs: the key isn't the runner's.
    await t.db.query(`UPDATE agent_sessions SET key = $2 WHERE id = $1`, [unleased, `task:${ws}:ENG-99:${alex.userId}`]);
    await t.db.query(`UPDATE runs SET session_id = $2 WHERE id = (SELECT run_id FROM runner_leases WHERE runner_id = $1 LIMIT 1)`, [box.id, unleased]);
    expect((await report(box, unleased, { state: 'ready' })).status).toBe(404);
    expect((await sessionRow(unleased)).state).toBe('resuming');
  });

  it("gives a server with the view the view's storage tokens, chat runs included", async () => {
    const run = await taskRun(box, await newTask('Tidy the README'));
    expect((await context(run)).status).toBe(200);
    const task = await call(run.lease, 'POST', `/v1/runner/runs/${run.runId}/storage-token`);
    expect(task.status).toBe(200);
    // As a cloud run's: what the person can open (an owner, every root), writes in the task's folder only.
    expect(claimsOf(task.body.token as string).roots).toEqual({ '*': ['list', 'read'], [engineering.rootId]: ['list', 'read', 'write'] });
    await finish(run);

    const chat = await chatRun(box, await newChat());
    const chatContext = await context(chat);
    expect(chatContext.body.session).toEqual({ id: expect.any(String), key: expect.stringMatching(new RegExp(`^runner:${box.id}:chat:[0-9a-f-]{36}:${alex.userId}$`)) });
    const chatToken = await call(chat.lease, 'POST', `/v1/runner/runs/${chat.runId}/storage-token`);
    expect(chatToken.status).toBe(200);
    // A chat run reads what its person can open and writes nothing.
    expect(claimsOf(chatToken.body.token as string).roots).toEqual({ '*': ['list', 'read'] });
    // A chat's session holds no folder: nothing to save at an eviction.
    expect((await evictionToken(box, chatContext.body.session.id as string)).status).toBe(400);
    await finish(chat);

    // In a chat already shared, what every reader can open: Dana, a member, opens General only.
    const dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
    const shared = await newChat();
    await alex.agent.put(`/v1/chats/${shared}/members`).send({ people: [{ userId: dana.userId, access: 'reply' }] }).expect(200);
    const narrowed = await chatRun(box, shared);
    expect((await context(narrowed)).status).toBe(200);
    const sharedToken = await call(narrowed.lease, 'POST', `/v1/runner/runs/${narrowed.runId}/storage-token`);
    expect(claimsOf(sharedToken.body.token as string).roots).toEqual({ [general]: ['list', 'read'] });
    await finish(narrowed);

    // Once the runner stops saying `view: true`, its next token is the task's folder alone again.
    const later = await taskRun(box, await newTask('Bump the version'));
    expect((await context(later)).status).toBe(200);
    expect((await heartbeat(box, { sessions: true })).status).toBe(200);
    const folderOnly = await call(later.lease, 'POST', `/v1/runner/runs/${later.runId}/storage-token`);
    expect(claimsOf(folderOnly.body.token as string).roots).toEqual({ [engineering.rootId]: ['list', 'read', 'write'] });
    await finish(later);
    expect((await heartbeat(box, { sessions: true, view: true })).status).toBe(200);
  });

  it('keeps one sandbox per run on a runner that keeps no sessions, with folder-only tokens and none for a chat', async () => {
    const run = await taskRun(copier, await newTask('Copy it in'));
    const copied = await context(run);
    expect(copied.status).toBe(200);
    expect(copied.body.session).toBeNull();
    expect((await alex.agent.get(`/v1/runs/${run.runId}`).expect(200)).body.sessionId).toBeNull();
    const token = await call(run.lease, 'POST', `/v1/runner/runs/${run.runId}/storage-token`);
    expect(claimsOf(token.body.token as string).roots).toEqual({ [engineering.rootId]: ['list', 'read', 'write'] });
    await finish(run);

    const chat = await chatRun(copier, await newChat());
    expect((await context(chat)).body.session).toBeNull();
    expect((await call(chat.lease, 'POST', `/v1/runner/runs/${chat.runId}/storage-token`)).status).toBe(400);
    await finish(chat);
  });

  it('tells the runner through its work poll when Start fresh ends its session, and gives the next run a new one', async () => {
    const cursor = { at: await cursorOf(box) };
    await alex.agent.delete(`/v1/tasks/${taskId}/session?workspaceId=${ws}`).expect(204);
    expect(await sessionRow(taskSession)).toMatchObject({ state: 'gone', end_reason: 'start_fresh' });
    expect(await ended(box, cursor, taskSession)).toEqual({ type: 'session', session: { id: taskSession, action: 'end', reason: 'start_fresh' } });
    // Not through the server runners' set: it isn't theirs.
    expect(await t.redis.zscore('otterflo:sessions:ended', taskSession)).toBeNull();
    // A report about it now changes nothing; its folder gets no more tokens.
    expect((await report(box, taskSession, { state: 'ready' })).status).toBe(204);
    expect((await sessionRow(taskSession)).state).toBe('gone');
    expect((await evictionToken(box, taskSession)).status).toBe(404);

    // A runner that started again (a poll from the start) hears of it too.
    const fresh = (await poll(box, 'wait=0&runs=0')).body.items as Json[];
    expect(fresh).toContainEqual({ type: 'session', session: { id: taskSession, action: 'end', reason: 'start_fresh' } });
    // One that keeps no sessions hears of none.
    expect(((await poll(copier, 'wait=0&runs=0')).body.items as Json[]).filter((item) => item.type === 'session')).toEqual([]);

    const next = await taskRun(box, taskId);
    const session = (await context(next)).body.session;
    expect(session.key).toBe(`runner:${box.id}:task:${ws}:${taskId}:${alex.userId}`);
    expect(session.id).not.toBe(taskSession);
    await finish(next);
  });

  it('ends the sessions of someone who leaves, and tells the runner', async () => {
    const run = await chatRun(box, await newChat(sam), sam);
    const session = (await context(run)).body.session.id as string;
    await finish(run);
    const cursor = { at: await cursorOf(box) };
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${sam.userId}`).expect(204);
    expect(await sessionRow(session)).toMatchObject({ end_reason: 'access_lost' });
    expect(await ended(box, cursor, session)).toEqual({ type: 'session', session: { id: session, action: 'end', reason: 'access_lost' } });
  });

  it('ends the sessions of a runner that was removed in the sweep', async () => {
    const old = await newRunner('old-box', { sessions: true });
    const run = await taskRun(old, await newTask('On the old box'));
    const session = (await context(run)).body.session.id as string;
    await finish(run);
    await alex.agent.delete(`/v1/runners/${old.id}`).expect(204);
    expect((await sweep()).runnerGone).toBeGreaterThanOrEqual(1);
    expect(await sessionRow(session)).toMatchObject({ state: 'gone', end_reason: 'sandbox_lost' });
  });

  it("ends the sessions on people's own servers once the workspace turns them off", async () => {
    // A person's server, as its sign-in code makes one, and a session on it.
    const server = (
      await t.db.query(
        `INSERT INTO runners (workspace_id, name, token_hash, token_start, created_by, personal_user_id, kind, serves)
         VALUES ($1, 'alex-server', $2, 'ofrn_e2e', $3, $3, 'server', '{"sessions": true}') RETURNING id`,
        [ws, randomUUID(), alex.userId],
      )
    ).rows[0].id as string;
    const chatId = await newChat();
    const session = (
      await t.db.query(
        `INSERT INTO agent_sessions (workspace_id, kind, key, chat_id, user_id, agent) VALUES ($1, 'chat', $2, $3, $4, '{"id":"claude-code","name":"Claude Code"}') RETURNING id`,
        [ws, `runner:${server}:chat:${chatId}:${alex.userId}`, chatId, alex.userId],
      )
    ).rows[0].id as string;
    await sweep();
    expect((await sessionRow(session)).ended_at).toBeNull();
    await t.db.query(
      `INSERT INTO workspace_run_locations (workspace_id, allow) VALUES ($1, '{"server": false}') ON CONFLICT (workspace_id) DO UPDATE SET allow = '{"server": false}'`,
      [ws],
    );
    expect((await sweep()).accessLost).toBeGreaterThanOrEqual(1);
    expect(await sessionRow(session)).toMatchObject({ state: 'gone', end_reason: 'access_lost' });
    // A team's server is not a personal one: its sessions stay.
    const chat = await chatRun(box, await newChat());
    const teamSession = (await context(chat)).body.session.id as string;
    await finish(chat);
    await sweep();
    expect((await sessionRow(teamSession)).ended_at).toBeNull();
  });
});
