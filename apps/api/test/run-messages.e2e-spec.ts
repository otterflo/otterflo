// Messages to a chat's agent while it works (contracts/agent-runs.md, "Messages while a run works"),
// with the test playing the runner: it reads otterflo:run-control and writes otterflo:run-events.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const toFields = (flat: string[]): Record<string, string> =>
  Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));

describe('messages while a run works (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** The chats' creator. */
  let alex: Person;
  /** A member the chats are shared with to reply. */
  let sam: Person;
  /** A member the chats are shared with to view. */
  let dana: Person;
  /** A member the chats aren't shared with. */
  let casey: Person;
  /** An admin the chats aren't shared with. */
  let reese: Person;
  /** In another workspace. */
  let peyton: Person;
  /** Alex's API key in the workspace. */
  let alexKey: string;

  const newChat = async () => {
    const id = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    await alex.agent
      .put(`/v1/chats/${id}/members`)
      .send({ people: [{ userId: sam.userId, access: 'reply' }, { userId: dana.userId, access: 'view' }] })
      .expect(200);
    return id;
  };
  const ask = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const send = (person: Person, runId: string, content: string, delivery: 'steer' | 'follow_up') =>
    person.agent.post(`/v1/runs/${runId}/messages`).send({ content, delivery, agent: { id: 'otterflo' } });
  const messages = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const controls = async (runId: string) =>
    (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, fields]) => toFields(fields)).filter((f) => f.runId === runId);
  const stored = async (runId: string) =>
    (await t.db.query(`SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows as Array<{ type: string; data: Json }>;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const start = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  };
  /** Waits until every run-ended listener of the run succeeded. */
  const settledEnd = (runId: string) =>
    eventually(async () => ((await t.db.query(`SELECT "ended_hook_at" FROM "runs" WHERE "id" = $1`, [runId])).rows[0]?.ended_hook_at ? true : undefined));
  const row = async (messageId: string) =>
    (await t.db.query(`SELECT "run_id", "delivery_state", "created_at", "started_run_id" FROM "chat_messages" WHERE "id" = $1`, [messageId])).rows[0] as Json;
  const runRow = async (runId: string) => (await t.db.query(`SELECT "started_by", "my_files", "sandbox", "instruction" FROM "runs" WHERE "id" = $1`, [runId])).rows[0] as Json;
  const runsIn = async (chatId: string) => (await t.db.query(`SELECT "id", "status" FROM "runs" WHERE "chat_id" = $1 ORDER BY "created_at"`, [chatId])).rows as Json[];
  const withKey = (path: string) => t.browser().post(path).set({ Authorization: `Bearer ${alexKey}` });
  /** A decision card the chat's run asks Alex (contracts/agent-swarms.md, "Asking the person"). */
  const card = async (runId: string, key: string, title: string) =>
    (
      await t.db.query(
        `INSERT INTO "approvals" ("id", "tool", "title", "details", "input", "status", "card", "run_id", "workspace_id", "requested_for")
         VALUES (gen_random_uuid(), 'ask_person', $1, $2, '{}', 'pending', $3, $4, $5, $6) RETURNING "id"`,
        [title, `OpenCode asks: ${title}`, JSON.stringify({ key, options: [{ label: 'Blue' }, { label: 'Green' }] }), runId, ws, alex.userId],
      )
    ).rows[0]!.id as string;
  const cardRow = async (approvalId: string) => (await t.db.query(`SELECT "status", "message" FROM "approvals" WHERE "id" = $1`, [approvalId])).rows[0] as Json;
  /** The run's events as a person reads them, once the run has ended. */
  const readEvents = async (person: Person, runId: string) => {
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Reader' }).expect(201)).body.key as string;
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${key}` } });
    if (res.status !== 200) return { status: res.status, events: [] as Json[] };
    const events = (await res.text())
      .split('\n\n')
      .map((frame) => frame.split('\n').filter((line) => line.startsWith('event: ') || line.startsWith('data: ')))
      .filter((lines) => lines.length === 2)
      .map((lines) => ({ event: lines[0]!.slice(7), data: JSON.parse(lines[1]!.slice(6)) as Json }));
    return { status: 200, events };
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    casey = await t.signUp('Casey Carter');
    reese = await t.signUp('Reese Lane');
    for (const person of [sam, dana, casey]) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    }
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, reese.userId]);
    peyton = await t.signUp('Peyton Mills');
    await t.createWorkspace(peyton.agent, 'Elsewhere');
    alexKey = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Nightly script' }).expect(201)).body.key as string;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("puts its own person's message into the run: queued, then delivered where the agent got it", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Draft the launch post.');
    await start(runId);
    // A plain message still finds the chat busy, and says where to send instead.
    await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hello?', agent: { id: 'otterflo' } }).expect(409);

    const sent = (await send(alex, runId, 'Use the blue logo.', 'steer').expect(201)).body as Json;
    expect(sent).toMatchObject({ chatId, role: 'user', content: 'Use the blue logo.', runId, delivery: { mode: 'steer', state: 'queued' } });
    // The runner hears it as `message`, never as the swarm's `steer`.
    const control = await eventually(async () => (await controls(runId)).find((c) => c.type === 'message' && c.messageId === sent.id));
    expect(control).toMatchObject({ text: 'Use the blue logo.', name: 'Alex Morgan', delivery: 'steer' });
    expect((await controls(runId)).some((c) => c.type === 'steer')).toBe(false);
    // Everyone who reads the chat sees it waiting, and a runner that reads the context now finds it.
    const queued = await eventually(async () => (await stored(runId)).find((e) => e.type === 'message.queued'));
    expect(queued.data).toEqual({ messageId: sent.id, delivery: 'steer', text: 'Use the blue logo.', author: { userId: alex.userId, name: 'Alex Morgan' } });
    expect((await contextOf(runId)).messages).toEqual([{ messageId: sent.id, text: 'Use the blue logo.', name: 'Alex Morgan', delivery: 'steer' }]);
    expect((await messages(sam, chatId)).find((m) => m.id === sent.id)).toMatchObject({ delivery: { mode: 'steer', state: 'queued' } });

    // The agent's words so far, then the message reaches it: it enters the conversation after them.
    await emit(runId, 'message.completed', { text: 'Here is a first draft.' });
    await emit(runId, 'message.delivered', { messageId: sent.id, delivery: 'steer', via: 'steer' });
    const delivered = await eventually(async () => (await stored(runId)).find((e) => e.type === 'message.delivered'));
    expect(delivered.data).toEqual({ messageId: sent.id, delivery: 'steer', via: 'steer', text: 'Use the blue logo.', author: { userId: alex.userId, name: 'Alex Morgan' } });
    const listed = await messages(alex, chatId);
    expect(listed.map((m) => m.content)).toEqual(['Draft the launch post.', 'Here is a first draft.', 'Use the blue logo.']);
    expect(listed.at(-1)).toMatchObject({ delivery: { mode: 'steer', state: 'delivered' } });
    expect((await contextOf(runId)).messages).toEqual([]);
    // A delivered message stays: it can't be taken back.
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${sent.id}`).expect(409);
    await finish(runId);
  });

  it('takes a queued message back before the agent has it, for its sender only', async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Tidy the roadmap.');
    await start(runId);
    const sent = (await send(alex, runId, 'Then the changelog.', 'follow_up').expect(201)).body as Json;
    expect(sent.delivery).toEqual({ mode: 'follow_up', state: 'queued' });

    await sam.agent.delete(`/v1/chats/${chatId}/messages/${sent.id}`).expect(403);
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${sent.id}`).expect(204);
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${sent.id}`).expect(404);
    expect((await messages(alex, chatId)).some((m) => m.id === sent.id)).toBe(false);
    await eventually(async () => (await controls(runId)).find((c) => c.type === 'drop_message' && c.messageId === sent.id));
    await eventually(async () => (await stored(runId)).find((e) => e.type === 'message.removed' && e.data.messageId === sent.id));
    expect((await contextOf(runId)).messages).toEqual([]);
    // Ordinary messages can't be removed this way.
    const first = (await messages(alex, chatId))[0]!;
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${first.id}`).expect(404);

    // Gone from the next run's history too.
    await finish(runId);
    const next = await ask(alex, chatId, 'And now?');
    expect(JSON.stringify((await contextOf(next)).history)).not.toContain('Then the changelog.');
    await finish(next);
  });

  it("holds anyone else's message for the chat's next run, which acts for them", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Summarize the quarter.');
    await start(runId);
    // View access sends nothing.
    await send(dana, runId, 'Me too.', 'steer').expect(403);

    const held = (await send(sam, runId, 'Add the hiring numbers.', 'steer').expect(201)).body as Json;
    expect(held).toMatchObject({ runId: null, delivery: { mode: 'steer', state: 'queued' }, author: { userId: sam.userId, name: 'Sam Taylor' } });
    expect((await controls(runId)).some((c) => c.messageId === held.id)).toBe(false);

    await finish(runId);
    const moved = await eventually(async () => {
      const message = (await messages(alex, chatId)).find((m) => m.id === held.id);
      return message?.runId ? message : undefined;
    });
    expect(moved.delivery).toEqual({ mode: 'steer', state: 'delivered' });
    const next = await run(moved.runId);
    expect(next).toMatchObject({ kind: 'chat', chatId, startedBy: { userId: sam.userId } });
    expect((await contextOf(moved.runId)).instruction).toContain('Add the hiring numbers.');
    await finish(moved.runId);
  });

  it("starts the chat's next run with a message the run ended before delivering", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Plan the offsite.');
    await start(runId);
    const first = (await send(alex, runId, 'Book the venue.', 'follow_up').expect(201)).body as Json;
    const second = (await send(alex, runId, 'And the catering.', 'steer').expect(201)).body as Json;
    await finish(runId);
    const nextRunId = await eventually(async () => {
      const listed = await messages(alex, chatId);
      const message = listed.find((m) => m.id === first.id);
      return message?.runId && message.runId !== runId ? (message.runId as string) : undefined;
    });
    const listed = await messages(alex, chatId);
    expect(listed.find((m) => m.id === second.id)).toMatchObject({ runId: nextRunId, delivery: { state: 'delivered' } });
    const context = await contextOf(nextRunId);
    expect(context.instruction).toContain('Book the venue.\n\nAnd the catering.');
    expect(context.messages).toEqual([]);
    await finish(nextRunId);

    // A run that has ended takes no message: it goes as the chat's next one.
    const late = (await send(alex, runId, 'One more thing.', 'steer').expect(201)).body as Json;
    expect(late.delivery).toBeNull();
    expect(late.runId).toEqual(expect.any(String));
    expect(late.runId).not.toBe(runId);
    await finish(late.runId);
  });

  it('keeps what was queued for a run someone stopped in the chat, and starts nothing', async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Plan the launch.');
    await start(runId);
    const sent = (await send(alex, runId, 'And the press list.', 'follow_up').expect(201)).body as Json;
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: ZERO, changedFiles: [] });
    const kept = await eventually(async () => {
      const message = (await messages(alex, chatId)).find((m) => m.id === sent.id);
      return message && message.delivery === null ? message : undefined;
    });
    expect(kept.runId).toBe(runId);
    expect((await alex.agent.get(`/v1/chats/${chatId}`).expect(200)).body.activeRun).toBeNull();
  });

  it("refuses a task run, and a run the caller can't see or reply to", async () => {
    // A task run: its comments are its messages.
    const taskRun = (
      await t.db.query(
        `INSERT INTO "runs" ("kind", "task_id", "agent", "model", "budget", "instruction", "workspace_id", "started_by", "status")
         VALUES ('task', 'DEV-1', $1, $2, $3, 'Work on DEV-1', $4, $5, 'running') RETURNING "id"`,
        [{ id: 'otterflo', name: 'Otterflo', harness: 'otterflo' }, { provider: 'anthropic', id: 'claude-sonnet-5-5' }, { maxCostCents: 100, maxMinutes: 30 }, ws, alex.userId],
      )
    ).rows[0]!.id as string;
    await send(alex, taskRun, 'Also the footer.', 'steer').expect(400);
    await t.db.query(`UPDATE "runs" SET "status" = 'stopped', "finished_at" = now() WHERE "id" = $1`, [taskRun]);

    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Draft the launch post.');
    await start(runId);
    // A member it isn't shared with, and someone of another workspace: no such run.
    await send(casey, runId, 'Let me in.', 'steer').expect(404);
    await send(peyton, runId, 'Hello.', 'steer').expect(404);
    // An admin sees that the run exists, but not the chat: no message.
    await send(reese, runId, 'Admin here.', 'steer').expect(403);
    // View access sends nothing.
    await send(dana, runId, 'Me too.', 'follow_up').expect(403);
    // Taking back a message of another chat: none here.
    const sent = (await send(alex, runId, 'Then the footer.', 'follow_up').expect(201)).body as Json;
    const other = await newChat();
    await alex.agent.delete(`/v1/chats/${other}/messages/${sent.id}`).expect(404);
    await alex.agent.delete(`/v1/chats/${chatId}/messages/not-an-id`).expect(404);
    // Its events: every reader of the chat, the message with them; an admin outside it, none.
    await finish(runId);
    const asSam = await readEvents(sam, runId);
    expect(asSam.events.find((event) => event.event === 'message.queued')?.data).toMatchObject({ messageId: sent.id, text: 'Then the footer.', author: { userId: alex.userId } });
    expect((await readEvents(reese, runId)).status).toBe(403);
    await settledEnd(runId);

    // A deleted chat's run takes nothing.
    const gone = await newChat();
    const goneRun = await ask(alex, gone, 'Plan the week.');
    await start(goneRun);
    await alex.agent.delete(`/v1/chats/${gone}`).expect(204);
    await send(alex, goneRun, 'Wait!', 'steer').expect(404);
  });

  it("never puts an API key's message into a run, and starts the next run with the key's own context", async () => {
    const chatId = await newChat();
    // Alex's own run reads his My files, chosen signed in.
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Sort my notes.', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body.runId as string;
    await start(runId);
    expect((await runRow(runId)).my_files).toBe(true);
    // A key can't choose My files, as for any chat message.
    await withKey(`/v1/runs/${runId}/messages`).send({ content: 'Nightly check.', delivery: 'steer', agent: { id: 'otterflo', myFiles: true } }).expect(400);
    const keyed = (await withKey(`/v1/runs/${runId}/messages`).send({ content: 'Nightly check.', delivery: 'steer', agent: { id: 'otterflo' } }).expect(201)).body as Json;
    // Held: it isn't Alex signed in, so it goes into no run, whatever run is going.
    expect(keyed).toMatchObject({ runId: null, delivery: { mode: 'steer', state: 'queued' }, author: { userId: alex.userId, agent: { id: 'api-key', name: 'Nightly script' } } });
    expect((await controls(runId)).some((control) => control.messageId === keyed.id)).toBe(false);
    // Alex, signed in, then queues into his run; the run ends before it gets either.
    const mine = (await send(alex, runId, 'And file them by month.', 'follow_up').expect(201)).body as Json;
    expect(mine.runId).toBe(runId);

    // A run of Alex's starts as this one ends (another tab): his own message moves into it, the key's never.
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    const runs = t.app.get(RunsService);
    const actor = { userId: alex.userId, name: 'Alex Morgan', email: alex.email, image: null, apiKey: null, activeWorkspaceId: ws };
    const other = await runs.create({ workspaceId: ws, kind: 'chat', startedBy: actor, instruction: 'Meanwhile.', agent: 'otterflo', chatId });
    await finish(runId);
    await settledEnd(runId);
    expect(await row(mine.id)).toMatchObject({ run_id: other.id, delivery_state: 'queued' });
    expect(await row(keyed.id)).toMatchObject({ run_id: null, delivery_state: 'queued' });

    // That run ends: the key's message starts the next run, as the key: no My files, nothing of Alex's signed-in run.
    await start(other.id);
    await emit(other.id, 'message.delivered', { messageId: mine.id, delivery: 'follow_up', via: 'prompt' });
    await eventually(async () => ((await row(mine.id)).delivery_state === 'delivered' ? true : undefined));
    await finish(other.id);
    const started = await eventually(async () => ((await row(keyed.id)).run_id ?? undefined) as string | undefined);
    expect(await row(keyed.id)).toMatchObject({ delivery_state: 'delivered', started_run_id: started });
    expect(await runRow(started)).toMatchObject({ started_by: alex.userId, my_files: false, sandbox: null });
    expect((await contextOf(started)).instruction).toContain('Nightly check.');
    await finish(started);
    await settledEnd(started);

    // A key that no longer works starts nothing: its message stays as a plain message.
    const doomed = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Old script' }).expect(201)).body.key as string;
    const later = await ask(alex, chatId, 'One more pass.');
    await start(later);
    const orphan = (await t.browser().post(`/v1/runs/${later}/messages`).set({ Authorization: `Bearer ${doomed}` }).send({ content: 'From a deleted key.', delivery: 'follow_up' }).expect(201)).body as Json;
    await t.db.query(`DELETE FROM "api_keys" WHERE "reference_id" = $1 AND "name" = 'Old script'`, [alex.userId]);
    await finish(later);
    await settledEnd(later);
    expect(await row(orphan.id)).toMatchObject({ run_id: null, delivery_state: null });
    expect((await runsIn(chatId)).every((one) => one.status !== 'queued' && one.status !== 'running')).toBe(true);
  });

  it('answers a decision card a message names only when the agent gets it, and never with one taken back', async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Pick the logo with me.');
    await start(runId);
    const logo = await card(runId, 'logo-pick', 'Which logo do we use?');
    const footer = await card(runId, 'footer-pick', 'Which footer do we use?');
    const answer = (await send(alex, runId, 'logo-pick: the blue one.', 'steer').expect(201)).body as Json;
    const takenBack = (await send(alex, runId, 'footer-pick: the dark one.', 'follow_up').expect(201)).body as Json;
    // Not at send: the agent doesn't have them yet.
    await eventually(async () => ((await stored(runId)).filter((event) => event.type === 'message.queued').length === 2 ? true : undefined));
    expect(await cardRow(logo)).toMatchObject({ status: 'pending', message: null });
    // Taken back before the agent had it: it answers nothing.
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${takenBack.id}`).expect(204);
    // The agent gets the first: now it answers its card, in the sender's words.
    await emit(runId, 'message.delivered', { messageId: answer.id, delivery: 'steer', via: 'steer' });
    await eventually(async () => ((await cardRow(logo)).status === 'allowed' ? true : undefined));
    expect(await cardRow(logo)).toMatchObject({ status: 'allowed', message: 'logo-pick: the blue one.' });
    expect(await cardRow(footer)).toMatchObject({ status: 'pending', message: null });
    expect((await stored(runId)).some((event) => event.type === 'approval.resolved' && event.data.message === 'footer-pick: the dark one.')).toBe(false);

    // A message removed as it went out: the agent saw it, so it comes back as delivered.
    await emit(runId, 'message.delivered', { messageId: takenBack.id, delivery: 'follow_up', via: 'prompt' });
    await eventually(async () => ((await row(takenBack.id)).delivery_state === 'delivered' ? true : undefined));
    expect((await messages(alex, chatId)).find((message) => message.id === takenBack.id)).toMatchObject({ delivery: { mode: 'follow_up', state: 'delivered' } });
    await finish(runId);
  });

  it("keeps a held queue's order through a run-ended hook that runs again, and gives moved messages strictly increasing times", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Plan the offsite.');
    await start(runId);
    const samFirst = (await send(sam, runId, 'Add a dinner.', 'steer').expect(201)).body as Json;
    const alexOwn = (await send(alex, runId, 'And the agenda.', 'follow_up').expect(201)).body as Json;
    const samLater = (await send(sam, runId, 'And a budget line.', 'follow_up').expect(201)).body as Json;
    // Stopped: Alex's own queued message stays in the chat; Sam's held ones start the next run, for Sam.
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: ZERO, changedFiles: [] });
    await settledEnd(runId);
    const next = (await row(samFirst.id)).run_id as string;
    expect(next).toBeTruthy();
    expect(await row(alexOwn.id)).toMatchObject({ run_id: runId, delivery_state: null });
    expect(await row(samLater.id)).toMatchObject({ run_id: next, delivery_state: 'delivered', started_run_id: next });
    // No two share a time: Alex's kept message, then Sam's that start the next run, in order.
    const times = await Promise.all([alexOwn, samFirst, samLater].map(async (message) => new Date((await row(message.id)).created_at).getTime()));
    expect(times[0]).toBeLessThan(times[1]!);
    expect(times[1]).toBeLessThan(times[2]!);
    // Sam's run hears what came before its first message: Alex's kept one included.
    expect(JSON.stringify((await contextOf(next)).history)).toContain('And the agenda.');
    // The chat lists Sam's run last.
    expect((await messages(alex, chatId)).at(-1)).toMatchObject({ id: samLater.id, runId: next });

    // While Sam's run works, a held message of Alex's waits its turn, even if the first run's hook runs again.
    await start(next);
    const alexHeld = (await withKey(`/v1/runs/${next}/messages`).send({ content: 'Nightly: book the room.', delivery: 'follow_up' }).expect(201)).body as Json;
    const { ChatsService } = await import('../src/chats/services/chats.service.js');
    const chats = t.app.get(ChatsService) as unknown as { settleQueued(event: Json): Promise<void> };
    await chats.settleQueued({ runId, workspaceId: ws, kind: 'chat', chatId, status: 'stopped', summary: 'Stopped.', changedFiles: [], startedBy: { userId: alex.userId, name: 'Alex Morgan' } });
    expect(await row(alexHeld.id)).toMatchObject({ run_id: null, delivery_state: 'queued' });
    expect((await runsIn(chatId)).filter((one) => one.status === 'running' || one.status === 'queued')).toHaveLength(1);
    await finish(next);
    await settledEnd(next);
    expect((await row(alexHeld.id)).delivery_state).toBe('delivered');
  });

  it("leaves a moved run's queued messages to the run that carries it on", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Write the release notes.');
    await start(runId);
    const delivered = (await send(alex, runId, 'Mention the new search.', 'steer').expect(201)).body as Json;
    await emit(runId, 'message.delivered', { messageId: delivered.id, delivery: 'steer', via: 'steer' });
    await eventually(async () => ((await row(delivered.id)).delivery_state === 'delivered' ? true : undefined));
    const queued = (await send(alex, runId, 'Then a short summary.', 'follow_up').expect(201)).body as Json;
    const held = (await send(sam, runId, 'Credit the docs team.', 'steer').expect(201)).body as Json;
    // Finish in Otterflo cloud's stop: a handoff. The run-ended listener leaves everything as it is.
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    const runs = t.app.get(RunsService);
    const actor = { userId: alex.userId, name: 'Alex Morgan', email: alex.email, image: null, apiKey: null, activeWorkspaceId: ws };
    await runs.stop(actor, runId, undefined, undefined, { handoff: true });
    await emit(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: ZERO, changedFiles: [] });
    await settledEnd(runId);
    expect((await stored(runId)).find((event) => event.type === 'run.stopped')?.data).toMatchObject({ handoff: true });
    expect(await row(queued.id)).toMatchObject({ run_id: runId, delivery_state: 'queued' });
    expect(await row(held.id)).toMatchObject({ run_id: null, delivery_state: 'queued' });
    expect(await runsIn(chatId)).toHaveLength(1);
    // The run that carries it on takes Alex's queued message; Sam's waits for its end.
    const carried = await runs.create({ workspaceId: ws, kind: 'chat', startedBy: actor, instruction: 'Write the release notes.', agent: 'otterflo', chatId });
    await runs.handOffMessages({ id: runId, chatId, startedBy: alex.userId }, carried.id);
    expect(await row(queued.id)).toMatchObject({ run_id: carried.id, delivery_state: 'queued' });
    expect(await row(held.id)).toMatchObject({ run_id: null, delivery_state: 'queued' });
    await eventually(async () => (await controls(carried.id)).find((control) => control.type === 'message' && control.messageId === queued.id));
    expect((await contextOf(carried.id)).messages).toEqual([{ messageId: queued.id, text: 'Then a short summary.', name: 'Alex Morgan', delivery: 'follow_up' }]);
    // A move that failed after its stop: what was queued stays in the chat, as a stop leaves it.
    await runs.handOffMessages({ id: carried.id, chatId, startedBy: alex.userId }, null);
    expect(await row(queued.id)).toMatchObject({ run_id: carried.id, delivery_state: null });
    await t.db.query(`UPDATE "runs" SET "status" = 'stopped', "finished_at" = now() WHERE "id" = $1`, [carried.id]);
  });

  it("keeps a removed message out of search and out of a file's chats, and refuses My files a run can't read", async () => {
    const chatId = await newChat();
    const runId = await ask(alex, chatId, 'Tidy the plan.');
    await start(runId);
    const taken = (await send(alex, runId, 'Mention the quillwort budget.', 'follow_up').expect(201)).body as Json;
    await eventually(async () => {
      const results = (await alex.agent.get(`/v1/workspaces/${ws}/search?q=quillwort`).expect(200)).body.results as Json[];
      return results.some((result) => result.chatId === chatId) ? true : undefined;
    });
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${taken.id}`).expect(204);
    const results = (await alex.agent.get(`/v1/workspaces/${ws}/search?q=quillwort`).expect(200)).body.results as Json[];
    expect(results.some((result) => result.chatId === chatId)).toBe(false);

    // A file a taken-back message attached: the file's chats don't list the chat for it.
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    const general = teams.find((team) => team.isGeneral)!;
    const session = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
    const token = session.token as string;
    const made = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${general.rootId}&name=budget.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: '# Budget',
    });
    expect(made.status).toBe(201);
    const nodeId = ((await made.json()) as Json).node.id as string;
    const attached = (await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'Use this.', delivery: 'follow_up', attachments: [{ nodeId }] }).expect(201)).body as Json;
    const listed = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/chats?file=${nodeId}`).expect(200)).body as Json[]).map((chat) => chat.id);
    expect(await listed()).toContain(chatId);
    await alex.agent.delete(`/v1/chats/${chatId}/messages/${attached.id}`).expect(204);
    expect(await listed()).not.toContain(chatId);

    // A file of Alex's own My files, into a run that started without them: refused, never sent on unread.
    const own = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${session.myFilesRootId}&name=salary.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      body: '# Raises',
    });
    expect(own.status).toBe(201);
    const ownNode = ((await own.json()) as Json).node.id as string;
    const refused = await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'Use my salary notes.', delivery: 'steer', attachments: [{ nodeId: ownNode }] }).expect(400);
    expect(refused.body.error.message).toContain("can't read your own My files");
    await finish(runId);
  });
});
