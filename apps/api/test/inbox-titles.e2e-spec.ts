// What an Inbox row is from, by name: a card's `run.title` and a review's `title` are the title of the
// chat or task its run belongs to (contracts/product-api.md, "Inbox"). As it is now, and only while the
// person reading can open that chat or task: their own run can be in a chat that is no longer shared
// with them, or on a task of a team they left. The test plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('the titles on cards and reviews (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner of the workspace. */
  let alex: Person;
  /** A member, of Marketing too. */
  let sam: Person;
  /** A member with nothing shared. */
  let casey: Person;
  let marketing: Json;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const statusOf = async (runId: string) => (await t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0].status as string;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await statusOf(runId)) === status ? true : undefined));
  const cards = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/approvals${query}`).expect(200)).body as Json[];
  const cardIn = async (person: Person, id: string, query = '') => (await cards(person, query)).find((card) => card.id === id);
  const reviews = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/inbox/reviews`).expect(200)).body as Json[];
  const reviewOf = async (person: Person, runId: string) => (await reviews(person)).find((item) => item.runId === runId);
  const newChat = async (person: Person, title?: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send(title ? { title } : {}).expect(201)).body.id as string;
  const rename = (person: Person, chatId: string, title: string) => person.agent.patch(`/v1/chats/${chatId}`).send({ title }).expect(200);
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title }).expect(201)).body as Json;
  const ask = async (person: Person, chatId: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Write the report', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const startTask = async (person: Person, taskId: string) => (await person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
  /** A card the run's agent asks for, stored. */
  const card = async (runId: string) => {
    const id = randomUUID();
    if ((await statusOf(runId)) === 'queued') await emit(runId, 'run.started');
    await emit(runId, 'approval.requested', { approval: { id, tool: 'write_file', title: 'Save plan.md', details: 'Otterflo wants to save /General/plan.md.', input: { path: '/General/plan.md' } } });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM approvals WHERE id = $1`, [id])).rowCount ? true : undefined));
    return id;
  };
  /** The run ends with a file changed, so it is a review. */
  const end = async (runId: string) => {
    await emit(runId, 'run.started');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Saved.', usage: ZERO, changedFiles: ['/General/report.md'] });
    await waitForStatus(runId, 'finished');
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    casey = await t.signUp('Casey Reed');
    for (const person of [sam, casey]) await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, person.userId]);
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("names a card's chat in the list, on its own page and in the answer to its answer, as it is called now", async () => {
    const chatId = await newChat(alex);
    const id = await card(await ask(alex, chatId));
    // No title yet: null, not a made-up name.
    expect((await cardIn(alex, id))!.run).toEqual({ kind: 'chat', chatId, taskId: null, agent: { id: 'otterflo', name: 'Otterflo' }, permissionMode: null, title: null });
    await rename(alex, chatId, 'Weekly report');
    expect((await cardIn(alex, id))!.run.title).toBe('Weekly report');
    await rename(alex, chatId, 'Report for Acme');
    expect((await cardIn(alex, id))!.run.title).toBe('Report for Acme');
    expect((await alex.agent.get(`/v1/approvals/${id}`).expect(200)).body.run.title).toBe('Report for Acme');
    // Nobody else hears of the card, or of its chat.
    for (const person of [sam, casey]) {
      expect(await cards(person, '?status=all')).toEqual([]);
      await person.agent.get(`/v1/approvals/${id}`).expect(404);
    }

    // Archived is only put away: its cards still ask, and say where from.
    await alex.agent.put(`/v1/chats/${chatId}/archive`).expect(200);
    expect((await cardIn(alex, id))!.run.title).toBe('Report for Acme');
    expect((await alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'allow_once' }).expect(200)).body).toMatchObject({ status: 'allowed', run: { chatId, title: 'Report for Acme' } });
    expect((await cardIn(alex, id, '?status=allowed'))!.run.title).toBe('Report for Acme');
  });

  it("names a card's task, by the file that owns its ID", async () => {
    const task = await newTask('Draft launch emails');
    const id = await card(await startTask(alex, task.id));
    expect((await cardIn(alex, id))!.run).toMatchObject({ kind: 'task', chatId: null, taskId: task.id, title: 'Draft launch emails' });
    await alex.agent.patch(`/v1/tasks/${task.id}?workspaceId=${ws}`).send({ title: 'Draft the launch emails' }).expect(200);
    expect((await cardIn(alex, id))!.run.title).toBe('Draft the launch emails');
    // Another file that claims the same ID, in a folder of its own, names nothing.
    await t.db.query(
      `INSERT INTO task_index (node_id, workspace_id, root_id, path, project_key, version, task_id, title, status, updated_at, id_claimed_at)
       SELECT gen_random_uuid(), workspace_id, gen_random_uuid(), '/Elsewhere/Tasks/copy.md', project_key, 1, task_id, 'Not this one', status, now(), now() - interval '1 day'
       FROM task_index WHERE workspace_id = $1 AND task_id = $2`,
      [ws, task.id],
    );
    expect((await alex.agent.get(`/v1/approvals/${id}`).expect(200)).body.run.title).toBe('Draft the launch emails');
  });

  it('says nothing of a chat its person was taken off, on the card and on the review', async () => {
    const chatId = await newChat(alex, 'Plans with Sam');
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const ended = await ask(sam, chatId);
    await end(ended);
    const runId = await ask(sam, chatId);
    const id = await card(runId);
    expect((await cardIn(sam, id))!.run).toMatchObject({ chatId, title: 'Plans with Sam' });
    expect(await reviewOf(sam, ended)).toMatchObject({ chatId, title: 'Plans with Sam' });

    // Taken off the chat, and it is called something else since: the card is still Sam's to answer.
    await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    await rename(alex, chatId, 'Plans without Sam');
    expect((await cardIn(sam, id))!.run).toMatchObject({ chatId, title: null });
    expect((await sam.agent.get(`/v1/approvals/${id}`).expect(200)).body.run.title).toBeNull();
    expect((await sam.agent.post(`/v1/approvals/${id}`).send({ decision: 'deny' }).expect(200)).body).toMatchObject({ status: 'denied', run: { title: null } });
    expect(await reviewOf(sam, ended)).toMatchObject({ chatId, title: null });
    // They are Sam's: the chat's owner has neither.
    expect(await cardIn(alex, id, '?status=all')).toBeUndefined();
    expect(await reviewOf(alex, ended)).toBeUndefined();
  });

  it("names the lead of a helper's card by the same rule", async () => {
    const chatId = await newChat(alex, 'Pricing with Sam');
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const lead = await ask(sam, chatId);
    const task = await newTask('Rework the pricing table');
    const helper = await startTask(sam, task.id);
    // The task's run is an agent Sam's chat started.
    const { rows } = await t.db.query(
      `INSERT INTO swarms (workspace_id, lead_run_id, lead_agent, person_id, limits) VALUES ($1, $2, '{"id":"otterflo","name":"Otterflo"}', $3, '{}') RETURNING id`,
      [ws, lead, sam.userId],
    );
    await t.db.query(`UPDATE runs SET swarm_id = $2 WHERE id = $1`, [helper, rows[0].id]);
    const id = await card(helper);
    expect(await cardIn(sam, id)).toMatchObject({ run: { taskId: task.id, title: 'Rework the pricing table' }, lead: { runId: lead, kind: 'chat', chatId, title: 'Pricing with Sam' } });
    await alex.agent.delete(`/v1/chats/${chatId}/members/${sam.userId}`).expect(204);
    expect(await cardIn(sam, id)).toMatchObject({ run: { title: 'Rework the pricing table' }, lead: { chatId, title: null } });
    // The answer to the answer says who leads too, as the list does.
    expect((await sam.agent.post(`/v1/approvals/${id}`).send({ decision: 'allow_once' }).expect(200)).body).toMatchObject({ lead: { runId: lead, title: null } });
  });

  it('says nothing of a task whose team its person left', async () => {
    const task = await newTask('Plan the launch');
    const ended = await startTask(sam, task.id);
    await end(ended);
    const id = await card(await startTask(sam, task.id));
    expect(await reviewOf(sam, ended)).toMatchObject({ kind: 'task', taskId: task.id, title: 'Plan the launch' });
    expect((await cardIn(sam, id))!.run).toMatchObject({ taskId: task.id, title: 'Plan the launch' });
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    expect((await cardIn(sam, id, '?status=all'))!.run).toMatchObject({ taskId: task.id, title: null });
    expect(await reviewOf(sam, ended)).toMatchObject({ taskId: task.id, title: null });
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    expect(await reviewOf(sam, ended)).toMatchObject({ title: 'Plan the launch' });
  });

  it("names a review's chat and task, null while a chat has no title, and leaves both lists with a deleted chat", async () => {
    const chatId = await newChat(alex);
    const runId = await ask(alex, chatId);
    await end(runId);
    expect(await reviewOf(alex, runId)).toMatchObject({ kind: 'chat', title: null });
    await rename(alex, chatId, 'Quarterly numbers');
    expect(await reviewOf(alex, runId)).toMatchObject({ title: 'Quarterly numbers' });
    const task = await newTask('Clean up the board');
    const taskRun = await startTask(alex, task.id);
    await end(taskRun);
    expect(await reviewOf(alex, taskRun)).toMatchObject({ kind: 'task', taskId: task.id, title: 'Clean up the board' });
    // The task's file is gone: the review stays, with no name for it.
    const { rows } = await t.db.query(`SELECT node_id FROM task_index WHERE workspace_id = $1 AND task_id = $2`, [ws, task.id]);
    const token = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const gone = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/nodes/${rows[0].node_id}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    expect(gone.status, await gone.text()).toBeLessThan(300);
    await eventually(async () => ((await reviewOf(alex, taskRun))?.title === null ? true : undefined));

    const other = await ask(alex, chatId);
    const id = await card(other);
    await alex.agent.delete(`/v1/chats/${chatId}`).expect(204);
    expect(await cardIn(alex, id, '?status=all')).toBeUndefined();
    await alex.agent.get(`/v1/approvals/${id}`).expect(404);
    expect(await reviewOf(alex, runId)).toBeUndefined();
  });

  it("keeps the title out of the run's own events, which a shared chat's readers get too", async () => {
    const chatId = await newChat(alex, 'A name of its own');
    const runId = await ask(alex, chatId);
    const id = await card(runId);
    const { rows } = await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'approval.requested'`, [runId]);
    expect(rows[0].data.approval).toMatchObject({ id, run: { kind: 'chat', chatId } });
    expect(rows[0].data.approval.run).not.toHaveProperty('title');
    expect(JSON.stringify(rows[0].data)).not.toContain('A name of its own');
  });
});
