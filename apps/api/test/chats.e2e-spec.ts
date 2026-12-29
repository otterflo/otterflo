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
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Chatty');

    const untitled = await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201);
    expect(untitled.body).toEqual({
      id: expect.any(String),
      workspaceId,
      title: null,
      createdBy: owner.userId,
      agentId: null,
      // The effort its messages last picked (contracts/model-routing.md, "Effort").
      effort: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      activeRun: null,
      access: 'owner',
      memberCount: 0,
      // contracts/product-api.md, "Pin, archive and delete": test/chat-pin-archive-delete.e2e-spec.ts covers these.
      pinned: false,
      archived: false,
      canDelete: true,
      // No focus: the whole workspace (contracts/product-api.md, "A chat's focus"): test/chat-focus.e2e-spec.ts covers it.
      focus: null,
      // Not a lead that stays (contracts/agent-swarms.md, "A lead that stays").
      lead: null,
    });
    const titled = await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({ title: 'Launch plan' }).expect(201);
    expect(titled.body.title).toBe('Launch plan');

    // An attachment is a file or folder the person can open: here, a file in General.
    const general = ((await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body as Array<{ isGeneral: boolean; rootId: string }>).find((team) => team.isGeneral)!;
    const token = (await owner.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body.token as string;
    const created = await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${general.rootId}&name=plan.md`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: '# Plan',
    });
    const nodeId = ((await created.json()) as { node: { id: string } }).node.id;
    const first = await owner.agent
      .post(`/v1/chats/${untitled.body.id}/messages`)
      .send({ content: 'Summarize /General/plan.md', attachments: [{ nodeId }] })
      .expect(201);
    expect(first.body).toEqual({
      id: expect.any(String),
      chatId: untitled.body.id,
      role: 'user',
      content: 'Summarize /General/plan.md',
      attachments: [{ nodeId }],
      // It doesn't say what it is about (contracts/product-api.md, "What a message is about").
      about: null,
      author: { userId: owner.userId, agent: null, name: 'Alex Morgan' },
      runId: null,
      // A person's message: no source, model or report (contracts/product-api.md, "Chats").
      source: null,
      model: null,
      report: null,
      // Not sent while an agent worked (contracts/agent-runs.md, "Messages while a run works").
      delivery: null,
      createdAt: expect.any(String),
    });
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'And the budget.' }).expect(201);

    // "This file" (W92): only the chats that attached it. The titled chat never did.
    const usingFile = await owner.agent.get(`/v1/workspaces/${workspaceId}/chats?file=${nodeId}&path=/General/plan.md`).expect(200);
    expect((usingFile.body as Array<{ id: string }>).map((chat) => chat.id)).toEqual([untitled.body.id]);
    const otherFile = await owner.agent.get(`/v1/workspaces/${workspaceId}/chats?file=6f1c3d20-0000-4000-8000-000000000002`).expect(200);
    expect(otherFile.body).toEqual([]);
    await owner.agent.get(`/v1/workspaces/${workspaceId}/chats?file=nope`).expect(400);

    const messages = await owner.agent.get(`/v1/chats/${untitled.body.id}/messages`).expect(200);
    expect(messages.body.map((m: { content: string }) => m.content)).toEqual(['Summarize /General/plan.md', 'And the budget.']);

    // Title stays null until set; the chat with the latest message comes first.
    const chat = await owner.agent.get(`/v1/chats/${untitled.body.id}`).expect(200);
    expect(chat.body.title).toBeNull();
    const list = await owner.agent.get(`/v1/workspaces/${workspaceId}/chats`).expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).toEqual([untitled.body.id, titled.body.id]);

    // Validation.
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: '   ' }).expect(400);
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'x', attachments: [{ nodeId: 'nope' }] }).expect(400);
    // A node that doesn't exist, or that the person can't open, can't be attached.
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'x', attachments: [{ nodeId: '6f1c3d20-0000-4000-8000-000000000001' }] }).expect(400);
    await owner.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'x', role: 'assistant' }).expect(400);

    // Other people in the workspace don't see the chat until it is shared with them: 403, naming
    // whom to ask (contracts/chat-sharing.md). People outside the workspace get 404.
    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    expect((await member.agent.get(`/v1/chats/${untitled.body.id}`).expect(403)).body.error.details).toEqual({
      creator: { userId: owner.userId, name: 'Alex Morgan' },
      askFrom: 'creator',
      canRequestAccess: true,
      request: null,
    });
    await member.agent.get(`/v1/chats/${untitled.body.id}/messages`).expect(403);
    await member.agent.post(`/v1/chats/${untitled.body.id}/messages`).send({ content: 'hi' }).expect(403);
    expect((await member.agent.get(`/v1/workspaces/${workspaceId}/chats`).expect(200)).body).toEqual([]);
    const outsider = await t.signUp('Peyton Mills');
    await outsider.agent.get(`/v1/chats/${untitled.body.id}`).expect(404);
  });

  it('records messages written with an API key as the key', async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Scripted');
    const key = (await owner.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Nightly script' }).expect(201)).body.key;
    const chat = (await owner.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body;
    const message = await t.browser().post(`/v1/chats/${chat.id}/messages`).set({ Authorization: `Bearer ${key}` }).send({ content: 'Report ready' }).expect(201);
    expect(message.body.author).toEqual({ userId: owner.userId, agent: { id: 'api-key', name: 'Nightly script' }, name: 'Alex Morgan' });
  });

  it('pages back through messages with before and limit; without them, the newest 200 (a short chat whole)', async () => {
    const owner = await t.signUp('Alex Morgan');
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
