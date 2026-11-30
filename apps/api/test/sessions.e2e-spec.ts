// Sessions end to end (contracts/agent-runs.md, "Sessions"), with the test playing the runner:
// it reads runs' contexts, reports sessions' states and ends runs on otterflo:run-events.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('sessions (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let workspaceId: string;
  let chatId: string;

  const emit = (runId: string, type: string, data: Record<string, unknown> = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (who: Person, runId: string): Promise<Json> => (await who.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const finish = async (who: Person, runId: string) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await run(who, runId)).status === 'finished' ? true : undefined));
  };
  const send = async (who: Person, content: string): Promise<Json> => {
    const message = await who.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201);
    expect(message.body.runId).toEqual(expect.any(String));
    return run(who, message.body.runId);
  };
  const session = async (who: Person): Promise<Json | null> => (await who.agent.get(`/v1/chats/${chatId}/session`).expect(200)).body.session;
  const context = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const report = (sessionId: string, body: Json, token = AGENTS_TOKEN) =>
    fetch(`${t.url}/internal/sessions/${sessionId}/state`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    workspaceId = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, sam.userId]);
    await alex.agent.post(`/v1/workspaces/${workspaceId}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    chatId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  let first: string;

  it('gives two messages in one chat one session, and the runner its key', async () => {
    expect(await session(alex)).toBeNull();
    const one = await send(alex, 'Draft the launch plan.');
    first = one.sessionId;
    expect(first).toEqual(expect.any(String));
    expect(await session(alex)).toEqual({
      id: first,
      workspaceId,
      kind: 'chat',
      chatId,
      taskId: null,
      person: { userId: alex.userId, name: 'Alex Morgan' },
      state: 'resuming',
      agent: { id: 'otterflo', name: 'Otterflo' },
      folder: null,
      lastRunId: one.id,
      lastUsedAt: expect.any(String),
      stateSince: expect.any(String),
      expiresAt: expect.any(String),
      createdAt: expect.any(String),
      endedAt: null,
      endReason: null,
    });
    expect((await context(one.id)).session).toEqual({ id: first, key: `chat:${chatId}:${alex.userId}` });
    await finish(alex, one.id);

    const two = await send(alex, 'Now the budget.');
    expect(two.sessionId).toBe(first);
    expect(await session(alex)).toMatchObject({ id: first, lastRunId: two.id });
    expect((await context(two.id)).session).toEqual({ id: first, key: `chat:${chatId}:${alex.userId}` });

    // Start fresh waits for the run in the session to end.
    expect((await alex.agent.delete(`/v1/chats/${chatId}/session`).expect(409)).body.error.code).toBe('conflict');
    await finish(alex, two.id);
  });

  it("keeps what the runner reports, until the session ends", async () => {
    expect((await report(first, { state: 'paused', sandboxId: 'otterflo-sandbox-1a2b3c' })).status).toBe(204);
    const paused = await session(alex);
    expect(paused).toMatchObject({ id: first, state: 'paused', stateSince: expect.any(String) });
    // "Paused since …": the same report again doesn't move when the state began.
    expect((await report(first, { state: 'paused', sandboxId: 'otterflo-sandbox-1a2b3c' })).status).toBe(204);
    expect((await session(alex))?.stateSince).toBe(paused?.stateSince);
    const { rows } = await t.db.query('SELECT sandbox_id FROM agent_sessions WHERE id = $1', [first]);
    expect(rows[0].sandbox_id).toBe('otterflo-sandbox-1a2b3c');
    // Only the runner reports, with known states.
    expect((await report(first, { state: 'ready' }, 'not-the-token')).status).toBe(401);
    expect((await report(first, { state: 'asleep' })).status).toBe(400);
    expect((await report(randomUUID(), { state: 'ready' })).status).toBe(404);
    expect((await report('not-a-uuid', { state: 'ready' })).status).toBe(404);
  });

  it('starts fresh: the session ends, the runner hears of it, and the next message gets a new one', async () => {
    await t.redis.del('otterflo:sessions:ended');
    await alex.agent.delete(`/v1/chats/${chatId}/session`).expect(204);
    expect(await session(alex)).toBeNull();
    expect(Number(await t.redis.zscore('otterflo:sessions:ended', first))).toBeGreaterThan(Date.now() - 60_000);
    const { rows } = await t.db.query('SELECT state, end_reason, ended_at FROM agent_sessions WHERE id = $1', [first]);
    expect(rows[0]).toMatchObject({ state: 'gone', end_reason: 'start_fresh', ended_at: expect.any(Date) });
    // Nothing to end: still 204. A report about an ended session changes nothing.
    await alex.agent.delete(`/v1/chats/${chatId}/session`).expect(204);
    expect((await report(first, { state: 'ready' })).status).toBe(204);
    expect((await t.db.query('SELECT state FROM agent_sessions WHERE id = $1', [first])).rows[0].state).toBe('gone');

    const three = await send(alex, 'Start over: a shorter plan.');
    expect(three.sessionId).toEqual(expect.any(String));
    expect(three.sessionId).not.toBe(first);
    expect(await session(alex)).toMatchObject({ id: three.sessionId, lastRunId: three.id, state: 'resuming' });
    await finish(alex, three.id);

    // The runner removed the sandbox after its TTL: the session is gone, and stays gone.
    expect((await report(three.sessionId, { state: 'gone', reason: 'expired' })).status).toBe(204);
    expect(await session(alex)).toBeNull();
    expect((await t.db.query('SELECT end_reason FROM agent_sessions WHERE id = $1', [three.sessionId])).rows[0].end_reason).toBe('expired');
    expect((await report(three.sessionId, { state: 'paused' })).status).toBe(204);
    expect(await session(alex)).toBeNull();
  });

  it('gives each person their own session in a shared chat, and ends theirs when they leave', async () => {
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const alexRun = await send(alex, 'Who owns the budget?');
    await finish(alex, alexRun.id);
    const samRun = await send(sam, 'And the timeline?');
    expect(samRun.sessionId).not.toBe(alexRun.sessionId);
    expect((await context(samRun.id)).session.key).toBe(`chat:${chatId}:${sam.userId}`);
    // Each sees only their own.
    expect((await session(sam))!.id).toBe(samRun.sessionId);
    expect((await session(alex))!.id).toBe(alexRun.sessionId);
    await finish(sam, samRun.id);

    await t.redis.del('otterflo:sessions:ended');
    await sam.agent.delete(`/v1/workspaces/${workspaceId}/members/${sam.userId}`).expect(204);
    const { rows } = await t.db.query('SELECT end_reason FROM agent_sessions WHERE id = $1', [samRun.sessionId]);
    expect(rows[0].end_reason).toBe('access_lost');
    expect(await t.redis.zscore('otterflo:sessions:ended', samRun.sessionId)).not.toBeNull();
    expect((await session(alex))!.id).toBe(alexRun.sessionId);
  });

  it("ends a session in the sweep once its person can't open the chat", async () => {
    const casey = await t.signUp('Casey Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, casey.userId]);
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: casey.userId, access: 'reply' }] }).expect(200);
    const caseyRun = await send(casey, 'Summarize it for me.');
    await finish(casey, caseyRun.id);
    await alex.agent.delete(`/v1/chats/${chatId}/members/${casey.userId}`).expect(204);
    const { SessionsService } = await import('../src/sessions/services/sessions.service.js');
    // Other suites' sessions may end in the same sweep: this one must be among them.
    expect((await t.app.get(SessionsService).sweep()).accessLost).toBeGreaterThanOrEqual(1);
    expect((await t.db.query('SELECT end_reason FROM agent_sessions WHERE id = $1', [caseyRun.sessionId])).rows[0].end_reason).toBe('access_lost');
    // Alex's own session is untouched.
    expect(await session(alex)).not.toBeNull();
  });

  it("gives the runner a storage token for a task session's folder only, to save an evicted sandbox", async () => {
    const marketing = (await alex.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    const insert = async (kind: string, userId: string, rootId: string | null) =>
      (
        await t.db.query(
          `INSERT INTO agent_sessions (workspace_id, kind, key, task_id, chat_id, user_id, agent, folder, root_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            workspaceId,
            kind,
            `${kind}:${randomUUID()}:${userId}`,
            kind === 'task' ? 'MKT-9' : null,
            kind === 'chat' ? chatId : null,
            userId,
            JSON.stringify({ id: 'opencode', name: 'OpenCode' }),
            rootId ? '/Marketing' : null,
            rootId,
          ],
        )
      ).rows[0].id as string;
    const tokenFor = (sessionId: string, token = AGENTS_TOKEN) =>
      fetch(`${t.url}/internal/sessions/${sessionId}/storage-token`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });

    const alexes = await insert('task', alex.userId, marketing.rootId);
    const answer = await tokenFor(alexes);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(await answer.json()).toEqual({ token: expect.any(String), expiresAt: expect.any(String) });
    // Only with the agents service token.
    expect((await tokenFor(alexes, 'not-the-token')).status).toBe(401);
    // Sam doesn't open Marketing: no token for a folder he can't reach.
    expect((await tokenFor(await insert('task', sam.userId, marketing.rootId))).status).toBe(403);
    // A chat's session holds no folder; an ended or unknown one has none either.
    expect((await tokenFor(await insert('chat', alex.userId, null))).status).toBe(400);
    await t.db.query(`UPDATE agent_sessions SET ended_at = now(), end_reason = 'start_fresh' WHERE id = $1`, [alexes]);
    expect((await tokenFor(alexes)).status).toBe(404);
    expect((await tokenFor('not-a-uuid')).status).toBe(404);
  });

  it("answers 404 for a chat or task the caller can't open", async () => {
    const outsider = await t.signUp('Jordan Bailey');
    await outsider.agent.get(`/v1/chats/${chatId}/session`).expect(404);
    await outsider.agent.delete(`/v1/chats/${chatId}/session`).expect(404);
    await alex.agent.get(`/v1/chats/${randomUUID()}/session`).expect(404);
    await alex.agent.get(`/v1/tasks/NOPE-1/session?workspaceId=${workspaceId}`).expect(404);
    await alex.agent.delete(`/v1/tasks/NOPE-1/session?workspaceId=${workspaceId}`).expect(404);
  });

  it("keeps a key to its own workspace: not its owner's chat sessions in another", async () => {
    const other = (await t.createWorkspace(alex.agent, 'Acme Labs')).id;
    const key = (await alex.agent.post(`/v1/workspaces/${other}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const byKey = () => t.browser().set('Authorization', `Bearer ${key}`);
    await byKey().get(`/v1/chats/${chatId}/session`).expect(404);
    await byKey().delete(`/v1/chats/${chatId}/session`).expect(404);
    // The person's own session still answers for the chat.
    await alex.agent.get(`/v1/chats/${chatId}/session`).expect(200);
  });
});
