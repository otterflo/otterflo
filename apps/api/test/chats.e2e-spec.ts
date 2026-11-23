import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

describe('chats and messages (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('stores chats and messages for the person who started them', async () => {
    const owner = await t.signUp('Priya Shah');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Chatty');

    const untitled = await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201);
    expect(untitled.body).toEqual({
      id: expect.any(String),
      workspaceId,
      title: null,
      createdBy: owner.userId,
      agentId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      activeRun: null,
    });
    const titled = await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({ title: 'Launch plan' }).expect(201);
    expect(titled.body.title).toBe('Launch plan');

    const nodeId = '6f1c3d20-0000-4000-8000-000000000001';
    const first = await owner.agent
      .post(`/v1/chats/${untitled.body.id}/messages`)
      .send({ content: 'Summarise /General/plan.md', attachments: [{ nodeId }] })
      .expect(201);
    expect(first.body).toEqual({
      id: expect.any(String),
      chatId: untitled.body.id,
      role: 'user',
      content: 'Summarise /General/plan.md',
      attachments: [{ nodeId }],
      author: { userId: owner.userId, agent: null, name: 'Priya Shah' },
      runId: null,
      createdAt: expect.any(String),
    });
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'And the budget.' }).expect(201);

    const messages = await owner.agent.get(`/v1/chats/${untitled.body.id}/messages`).expect(200);
    expect(messages.body.map((m: { content: string }) => m.content)).toEqual(['Summarise /General/plan.md', 'And the budget.']);

    // Title stays null until set; the chat with the latest message comes first.
    const chat = await owner.agent.get(`/v1/chats/${untitled.body.id}`).expect(200);
    expect(chat.body.title).toBeNull();
    const list = await owner.agent.get(`/v1/workspaces/${workspaceId}/chats`).expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).toEqual([untitled.body.id, titled.body.id]);

    // Validation.
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: '   ' }).expect(400);
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'x', attachments: [{ nodeId: 'nope' }] }).expect(400);
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'x', role: 'assistant' }).expect(400);

    // Other people, even in the same workspace, don't see the chat.
    const member = await t.signUp('Sam Lee');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    await member.agent.get(`/v1/chats/${untitled.body.id}`).expect(404);
    await member.agent.get(`/v1/chats/${untitled.body.id}/messages`).expect(404);
    await member.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'hi' }).expect(404);
    expect((await member.agent.get(`/v1/workspaces/${workspaceId}/chats`).expect(200)).body).toEqual([]);
  });

  it('records messages written with an API key as the key', async () => {
    const owner = await t.signUp('Priya Shah');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Scripted');
    const key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Nightly script' }).expect(201)).body.key;
    const chat = (await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body;
    const message = await t.browser().post(`/v1/chats/${chat.id}/messages`).set({ Authorization: `Bearer ${key}` }).send({ content: 'Report ready' }).expect(201);
    expect(message.body.author).toEqual({ userId: owner.userId, agent: { id: 'api-key', name: 'Nightly script' }, name: 'Priya Shah' });
  });

  it('pages back through messages with before and limit, and still lists every message without them', async () => {
    const owner = await t.signUp('Priya Shah');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Paged');
    const chat = (await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body;
    const path = `/v1/chats/${chat.id}/messages`;
    for (const content of ['one', 'two', 'three', 'four', 'five']) await owner.agent.post(path).send({ content }).expect(201);
    const contents = (body: Array<{ content: string }>) => body.map((message) => message.content);

    const all = (await owner.agent.get(path).expect(200)).body;
    expect(contents(all)).toEqual(['one', 'two', 'three', 'four', 'five']);
    const newest = (await owner.agent.get(`${path}?limit=2`).expect(200)).body;
    expect(contents(newest)).toEqual(['four', 'five']);
    const before = (await owner.agent.get(`${path}?limit=2&before=${newest[0].id}`).expect(200)).body;
    expect(contents(before)).toEqual(['two', 'three']);
    expect(contents((await owner.agent.get(`${path}?before=${before[0].id}`).expect(200)).body)).toEqual(['one']);

    await owner.agent.get(`${path}?limit=0`).expect(400);
    await owner.agent.get(`${path}?limit=201`).expect(400);
    await owner.agent.get(`${path}?before=nope`).expect(400);
    const other = (await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body;
    const elsewhere = (await owner.agent.post(`/v1/chats/${other.id}/messages`).send({ content: 'elsewhere' }).expect(201)).body;
    expect((await owner.agent.get(`${path}?before=${elsewhere.id}`).expect(400)).body.error.message).toBe('before must be the id of a message in this chat.');
  });
});
