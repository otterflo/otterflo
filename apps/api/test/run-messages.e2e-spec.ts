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

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    for (const person of [sam, dana]) {
      await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    }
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
});
