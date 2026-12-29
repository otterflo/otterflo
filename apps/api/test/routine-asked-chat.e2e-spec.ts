// The chat a routine was asked for in (contracts/routines.md, "The chat it was asked in"), over the MCP
// tools a chat's run calls: it becomes the routine's own chat, under its name, and its runs answer
// there; and it doesn't when others read it, when it is another routine's, when more was said in it,
// when its agent leads others, works in another team's folder or read its person's own account.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const ASKED = 'Every Monday before nine, tell us which bugs hit the most customers.';
const TITLE = 'Every Monday before nine, tell us which bugs hit the most…';

describe('the chat a routine was asked for in (e2e)', () => {
  let t: TestApp;
  let alex: Person; // owner
  let casey: Person; // member, in Marketing and Support: the agents here work for her
  let sam: Person; // member, in Support
  let ws: string;
  let marketing: Json;
  let support: Json;
  const clients: Client[] = [];

  const emit = (runId: string, type: string, data: Json) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const connect = async (runId: string) => {
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const client = new Client({ name: 'opencode', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${context.mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  const say = async (chatId: string, content = ASKED) => (await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  /** A chat of Casey's whose first message is being answered, titled as the web titles it. */
  const asked = async (body: Json = {}) => {
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: TITLE, ...body }).expect(201)).body.id as string;
    const runId = await say(chatId);
    return { chatId, runId, client: await connect(runId) };
  };
  const make = async (client: Client, args: Json = {}): Promise<Json> => {
    const result = (await client.callTool({
      name: 'create_routine',
      arguments: { name: 'Weekly bug digest', team: 'Marketing', instruction: 'Write the digest.', triggers: [{ kind: 'webhook' }], ...args },
    })) as ToolResult;
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const end = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', changedFiles: [], usage: {} });
    await eventually(async () => ((await t.db.query(`SELECT ended_hook_at FROM runs WHERE id = $1`, [runId])).rows[0]?.ended_hook_at ? true : undefined));
  };
  const chat = async (chatId: string) => (await casey.agent.get(`/v1/chats/${chatId}`).expect(200)).body as Json;
  const get = async (id: string) => (await casey.agent.get(`/v1/routines/${id}`).expect(200)).body as Json;
  const run = async (id: string) => (await casey.agent.post(`/v1/routines/${id}/run`).expect(202)).body as Json;

  beforeAll(async () => {
    t = await startTestApp({ env: { ROUTINE_JITTER_SECONDS: '0' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await t.signUp('Casey Reed');
    sam = await t.signUp('Sam Taylor');
    for (const person of [casey, sam]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    const team = async (name: string, color: string, people: Person[]) => {
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color }).expect(201)).body as Json;
      for (const person of people) await alex.agent.post(`/v1/workspaces/${ws}/teams/${made.id}/members`).send({ userId: person.userId }).expect(204);
      return made;
    };
    marketing = await team('Marketing', 'violet', [casey]);
    support = await team('Support', 'orange', [casey, sam]);
    await allowKeyWrites(casey.agent, ws, ['create_routine', 'update_routine']);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('becomes its own, under its name, and its runs answer there', async () => {
    const { chatId, runId, client } = await asked();
    const { routine, note } = await make(client);
    expect(routine.action).toMatchObject({ kind: 'chat', chatId });
    expect(note).toBe('Its runs answer in this chat from now on.');
    expect(await chat(chatId)).toMatchObject({ title: 'Weekly bug digest', agentId: 'otterflo' });
    // Not a second chat beside it.
    const chats = (await casey.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[];
    expect(chats.filter((one) => one.title === 'Weekly bug digest').map((one) => one.id)).toEqual([chatId]);
    // The record says where it was asked for, in the chat it kept too.
    expect((await casey.agent.get(`/v1/routines/${routine.id}/versions`).expect(200)).body.items).toMatchObject([{ kind: 'created', chatId, runId }]);

    // Asked to run while the answer that made it is still going: it waits for it, then answers in the same chat.
    const busy = await casey.agent.post(`/v1/routines/${routine.id}/run`).expect(409);
    expect(busy.body.error.details).toMatchObject({ reason: 'still_running', firing: { retryUntil: expect.any(String) } });
    await end(runId);
    const { RoutineSchedulerService } = await import('../src/routines/services/routine-scheduler.service.js');
    await t.app.get(RoutineSchedulerService).tick(new Date());
    const started = await eventually(async () => {
      const { lastRun } = await get(routine.id);
      return (lastRun?.run ?? undefined) as Json | undefined;
    });
    expect((await t.db.query(`SELECT chat_id FROM runs WHERE id = $1`, [started.id])).rows).toEqual([{ chat_id: chatId }]);
    await end(started.id);
    const messages = (await casey.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json;
    const list = (Array.isArray(messages) ? messages : messages.messages) as Json[];
    expect(list.filter((message) => message.role === 'user').map((message) => message.author.agent?.id ?? 'a person')).toEqual(['a person', 'routine']);
  });

  it('keeps a title a person gave it, and any chat for a routine that makes tasks', async () => {
    const named = await asked({ title: 'Bugs, for the Monday meeting' });
    expect((await make(named.client)).routine.action.chatId).toBe(named.chatId);
    expect((await chat(named.chatId)).title).toBe('Bugs, for the Monday meeting');
    const tasks = await asked();
    const { routine, note } = await make(tasks.client, { action: { kind: 'task', title: 'Digest {{date}}' } });
    expect([routine.action.kind, note, (await chat(tasks.chatId)).title]).toEqual(['task', undefined, TITLE]);
    // So the next one in that answer may still have it.
    expect((await make(tasks.client)).routine.action.chatId).toBe(tasks.chatId);
  });

  it('gives a second routine of the same answer a chat of its own, also when both are made at once', async () => {
    const { chatId, client } = await asked();
    const made = await Promise.all([make(client, { name: 'Monday digest' }), make(client, { name: 'Friday digest' }), make(client, { name: 'Daily digest' })]);
    const kept = made.filter(({ routine }) => routine.action.chatId === chatId);
    expect(kept).toHaveLength(1);
    expect(new Set(made.map(({ routine }) => routine.action.chatId)).size).toBe(3);
    expect((await chat(chatId)).title).toBe(kept[0]!.routine.name);
    for (const { routine } of made) expect((await chat(routine.action.chatId)).title).toBe(routine.name);
  });

  /** It got a new chat, named after it, and the one it was asked in is as it was. */
  const apart = async (client: Client, chatId: string, args: Json = {}) => {
    const before = await chat(chatId);
    const { routine, note } = await make(client, args);
    expect(note).toBeUndefined();
    expect(routine.action.chatId).toEqual(expect.any(String));
    expect(routine.action.chatId).not.toBe(chatId);
    expect((await chat(routine.action.chatId)).title).toBe('Weekly bug digest');
    expect((await chat(chatId)).title).toBe(before.title);
    // Its record still says where it was asked for.
    expect((await casey.agent.get(`/v1/routines/${routine.id}/versions`).expect(200)).body.items[0]).toMatchObject({ kind: 'created', chatId });
    return routine;
  };

  it('stays as it is when anyone else reads it', async () => {
    const { chatId, client } = await asked();
    await casey.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    await apart(client, chatId);
  });

  it('stays as it is when more was said in it: before, or while the agent works', async () => {
    const earlier = await asked();
    await end(earlier.runId);
    await apart(await connect(await say(earlier.chatId, 'Now every Friday too.')), earlier.chatId);

    const meanwhile = await asked();
    const sent = (await casey.agent.post(`/v1/runs/${meanwhile.runId}/messages`).send({ content: 'And look at the budget.', delivery: 'follow_up' }).expect(201)).body as Json;
    await apart(meanwhile.client, meanwhile.chatId);
    // Taken back before the agent had it: nothing else was said.
    const alone = await asked();
    const taken = (await casey.agent.post(`/v1/runs/${alone.runId}/messages`).send({ content: 'And look at the budget.', delivery: 'follow_up' }).expect(201)).body as Json;
    await casey.agent.delete(`/v1/chats/${alone.chatId}/messages/${taken.id}`).expect(204);
    expect((await make(alone.client)).routine.action.chatId).toBe(alone.chatId);
    expect(sent.id).not.toBe(taken.id);
  });

  it("stays as it is when Otterflo spoke first, as in a workspace's first chat", async () => {
    const chatId = (await casey.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: TITLE }).expect(201)).body.id as string;
    await t.db.query(`INSERT INTO chat_messages (chat_id, role, content, author_name, author_agent, source) VALUES ($1, 'assistant', 'Welcome to Acme.', 'Otterflo', '{"id":"otterflo","name":"Otterflo"}', 'final_answer')`, [chatId]);
    await apart(await connect(await say(chatId)), chatId);
  });

  it('stays as it is when its agent leads others, or keeps a plan or a code branch there', async () => {
    const leads = await asked();
    await t.db.query(`INSERT INTO swarms (workspace_id, lead_run_id, lead_agent, person_id, limits) VALUES ($1, $2, '{"id":"otterflo","name":"Otterflo"}', $3, '{}')`, [ws, leads.runId, casey.userId]);
    await apart(leads.client, leads.chatId);
    const plans = await asked();
    await t.db.query(`INSERT INTO chat_plans (chat_id, user_id, workspace_id, path, written_at) VALUES ($1, $2, $3, '/Private/plans/x.md', now())`, [plans.chatId, casey.userId, ws]);
    await apart(plans.client, plans.chatId);
    const codes = await asked();
    const mount = (
      await t.db.query(
        `INSERT INTO repo_mounts (workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id) VALUES ($1, $2, 'web', 'acme/web', '1001', 'main', '42') RETURNING id`,
        [ws, marketing.id],
      )
    ).rows[0].id as string;
    await t.db.query(`INSERT INTO github_task_branches (workspace_id, mount_id, chat_id, branch, base_branch, started_by) VALUES ($1, $2, $3, 'otterflo/chat', 'main', $4)`, [ws, mount, codes.chatId, casey.userId]);
    await apart(codes.client, codes.chatId);
  });

  it("is kept in its own team's folder, and not when it works in another's", async () => {
    const here = await asked({ focusId: marketing.rootId });
    expect((await make(here.client)).routine.action.chatId).toBe(here.chatId);
    const elsewhere = await asked({ focusId: support.rootId });
    await apart(elsewhere.client, elsewhere.chatId);
  });

  it("stays as it is when the answer read its person's own account", async () => {
    const { chatId, runId, client } = await asked();
    // An account gone since counts as someone's own: nobody can tell any more.
    await emit(runId, 'plugin.used', { accounts: [randomUUID()] });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_roots WHERE run_id = $1 AND cardinality(plugins) > 0`, [runId])).rowCount ? true : undefined));
    // Making one asks her now, as every write others can read does. In the chat it would ask before each run's changes too.
    const made = apart(client, chatId);
    const card = await eventually(async () => (await t.db.query(`SELECT id FROM approvals WHERE run_id = $1 AND status = 'pending'`, [runId])).rows[0] as Json | undefined);
    await casey.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    await made;
  });

  it('gives one made in its editor, or from a computer of its own, a new chat', async () => {
    const byHand = (
      await casey.agent
        .post(`/v1/workspaces/${ws}/routines`)
        .send({ name: 'By hand', folder: { teamId: marketing.id }, instruction: 'Write.', triggers: [{ kind: 'webhook' }] })
        .expect(201)
    ).body as Json;
    expect((await chat(byHand.action.chatId)).title).toBe('By hand');
    const key = (await casey.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Mine' }).expect(201)).body.key as string;
    const client = new Client({ name: 'cursor', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    clients.push(client);
    const { routine, note } = await make(client, { name: 'From my computer' });
    expect([note, (await chat(routine.action.chatId)).title]).toEqual([undefined, 'From my computer']);
  });

  it('leaves the chat with its person when the routine goes, and lets the routine go on when the chat goes', async () => {
    const first = await asked();
    const one = (await make(first.client)).routine;
    await end(first.runId);
    await casey.agent.delete(`/v1/routines/${one.id}`).expect(204);
    expect((await chat(first.chatId)).title).toBe('Weekly bug digest');

    const second = await asked();
    const two = (await make(second.client)).routine;
    await end(second.runId);
    await casey.agent.delete(`/v1/chats/${second.chatId}`).expect(204);
    const firing = await run(two.id);
    expect(firing.status).toBe('started');
    const { action } = await get(two.id);
    expect(action.chatId).not.toBe(second.chatId);
    await end(firing.run.id);
  });
});
