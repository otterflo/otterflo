// Chat sharing (contracts/chat-sharing.md): members, view and reply access, the 403 that names
// the creator, rename, runs that act for whoever sent the message, and the hidden parts each
// reader gets in messages, runs, live events and the agent's history. The test plays the agent
// runner where it needs one.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

interface SseEvent {
  id: number;
  event: string;
  data: Json;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

describe('chat sharing (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Finance. */
  let reese: Person;
  /** Admin: opens every folder, but no chat is shared with them. */
  let dana: Person;
  /** In another workspace. */
  let peyton: Person;
  let general: Json;
  let finance: Json;
  let planNode: string;
  let q4Node: string;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const storage = async (person: Person, path: string, content: string) => {
    const token = (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
    const res = await fetch(`${storageUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: content });
    expect(res.status).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const newChat = async (title?: string) => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send(title ? { title } : {}).expect(201)).body as Json;
  const share = (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) });
  const messages = async (person: Person, chatId: string, query = '') => (await person.agent.get(`/v1/chats/${chatId}/messages${query}`).expect(200)).body as Json[];
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  /** A run's events as a person reads them, until the stream ends. */
  const events = async (person: Person, runId: string, since?: number) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events${since !== undefined ? `?since=${since}` : ''}`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  /** Sends a message that starts a run with the built-in agent; returns the run id. */
  const ask = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const finish = async (runId: string, data: Json = {}) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [], ...data });
    await waitForStatus(runId, 'finished');
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    const outsider = await t.signUp('Peyton Mills');
    await t.createWorkspace(outsider.agent, 'Elsewhere');
    peyton = { ...outsider, key: '' };
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: reese.userId }).expect(204);
    planNode = (await storage(alex, `/v1/files?parentId=${general.rootId}&name=plan.md`, '# Plan')).id;
    q4Node = (await storage(alex, `/v1/files?parentId=${finance.rootId}&name=q4.md`, 'Revenue: 12')).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  // contracts/agent-runs.md, "Images in a run": the run's context names its message's attachments, so the runner can send the images among them.
  it('gives the run the files attached to its message, as the instruction names them', async () => {
    const chat = await newChat('Attachments');
    const sent = await alex.agent
      .post(`/v1/chats/${chat.id}/messages`)
      .send({ content: 'What do these say?', agent: { id: 'otterflo' }, attachments: [{ nodeId: planNode }, { nodeId: q4Node }] })
      .expect(201);
    const ctx = await contextOf(sent.body.runId as string);
    expect(ctx.attachments).toEqual([
      { nodeId: planNode, path: '/General/plan.md', mediaType: expect.any(String), size: 6 },
      { nodeId: q4Node, path: '/Finance/q4.md', mediaType: expect.any(String), size: 11 },
    ]);
    expect(ctx.instruction).toBe('What do these say?\n\nAttached: /General/plan.md, /Finance/q4.md');
    await finish(sent.body.runId as string);
  });

  it("keeps a chat to its creator until shared, and names the creator to whoever isn't let in", async () => {
    const chat = await newChat('Q4 review');
    expect(chat).toMatchObject({ access: 'owner', memberCount: 0 });
    await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Have a look', attachments: [{ nodeId: planNode }, { nodeId: q4Node }] }).expect(201);

    // Members of the workspace it isn't shared with: 403 naming the creator, nothing else.
    for (const person of [sam, dana]) {
      const res = await person.agent.get(`/v1/chats/${chat.id}`).expect(403);
      expect(res.body).toEqual({
        error: {
          code: 'forbidden',
          message: "Alex Morgan hasn't shared this chat with you. Ask them to share it.",
          details: { creator: { userId: alex.userId, name: 'Alex Morgan' }, askFrom: 'creator', canRequestAccess: true, request: null },
        },
      });
      expect(JSON.stringify(res.body)).not.toContain('Q4 review');
      await person.agent.get(`/v1/chats/${chat.id}/messages`).expect(403);
      await person.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'hi' }).expect(403);
      await person.agent.get(`/v1/chats/${chat.id}/members`).expect(403);
      await person.agent.patch(`/v1/chats/${chat.id}`).send({ title: 'Mine' }).expect(403);
      await person.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [sam.userId] }).expect(403);
      expect(((await person.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).some((item) => item.id === chat.id)).toBe(false);
    }
    // People outside the workspace: 404.
    await peyton.agent.get(`/v1/chats/${chat.id}`).expect(404);
    await peyton.agent.get(`/v1/chats/${chat.id}/members`).expect(404);
    await alex.agent.get(`/v1/chats/${randomUUID()}`).expect(404);

    // Share-check: what each person won't see, by folder.
    const check = await alex.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [sam.userId, reese.userId, sam.userId] }).expect(200);
    expect(check.body).toEqual({
      people: [
        { userId: sam.userId, hidden: [{ rootId: finance.rootId, name: 'Finance', items: 1 }], dataSources: [], plugins: [] },
        { userId: reese.userId, hidden: [], dataSources: [], plugins: [] },
      ],
    });
    await alex.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [peyton.userId] }).expect(400);
    await alex.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [] }).expect(400);

    // Sharing: only with members of the workspace, each once, never the creator.
    expect((await share(chat.id, [[peyton, 'view']]).expect(400)).body.error.details).toEqual({ userIds: [peyton.userId] });
    await share(chat.id, [[alex, 'view']]).expect(400);
    await share(chat.id, [[sam, 'view'], [sam, 'reply']]).expect(400);
    await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'admin' }] }).expect(400);
    const shared = await share(chat.id, [[sam, 'view'], [reese, 'reply']]).expect(200);
    // In the order they were added; people added together, by name.
    expect(shared.body).toEqual({
      creator: { userId: alex.userId, name: 'Alex Morgan', image: null },
      members: [
        { userId: reese.userId, name: 'Reese Lane', image: null, access: 'reply', addedBy: { userId: alex.userId, name: 'Alex Morgan' }, addedAt: expect.any(String) },
        { userId: sam.userId, name: 'Sam Taylor', image: null, access: 'view', addedBy: { userId: alex.userId, name: 'Alex Morgan' }, addedAt: expect.any(String) },
      ],
    });
    expect((await sam.agent.get(`/v1/chats/${chat.id}/members`).expect(200)).body).toEqual(shared.body);

    // Each reader sees the chat with their access; the list has it too.
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body).toMatchObject({ access: 'owner', memberCount: 2, title: 'Q4 review' });
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body).toMatchObject({ access: 'view', memberCount: 2 });
    expect(((await reese.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).find((item) => item.id === chat.id)).toMatchObject({ access: 'reply', memberCount: 2 });

    // The attachment in Finance is hidden from Sam, with the folder's name; Reese opens both.
    expect((await messages(sam, chat.id))[0].attachments).toEqual([{ nodeId: planNode }, { hidden: true, name: 'Finance' }]);
    expect((await messages(reese, chat.id))[0].attachments).toEqual([{ nodeId: planNode }, { nodeId: q4Node }]);

    // View reads, reply posts too; only the creator manages members and checks.
    expect((await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Can I?' }).expect(403)).body.error.message).toMatch(/not reply/);
    await reese.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Looks right.' }).expect(201);
    await reese.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(403);
    await reese.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [sam.userId] }).expect(403);
    // A member can attach only what they can open.
    await reese.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'x', attachments: [{ nodeId: randomUUID() }] }).expect(400);

    // Changing access leaves the others as they are.
    await share(chat.id, [[sam, 'reply']]).expect(200);
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.access).toBe('reply');
    expect((await reese.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.access).toBe('reply');

    // Leaving, and taking people off.
    await reese.agent.delete(`/v1/chats/${chat.id}/members/${sam.userId}`).expect(403);
    await sam.agent.delete(`/v1/chats/${chat.id}/members/${sam.userId}`).expect(204);
    await sam.agent.get(`/v1/chats/${chat.id}`).expect(403);
    await alex.agent.delete(`/v1/chats/${chat.id}/members/${reese.userId}`).expect(204);
    await alex.agent.delete(`/v1/chats/${chat.id}/members/${reese.userId}`).expect(204);
    await alex.agent.delete(`/v1/chats/${chat.id}/members/${alex.userId}`).expect(400);
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.memberCount).toBe(0);
  });

  it('renames a chat for its creator only, without moving it in the list', async () => {
    const older = await newChat();
    const chat = await newChat('Draft');
    await share(chat.id, [[reese, 'reply']]).expect(200);
    await alex.agent.post(`/v1/chats/${older.id}/messages`).send({ content: 'Newer activity' }).expect(201);
    const order = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).map((item) => item.id);
    const before = await order();

    const renamed = await alex.agent.patch(`/v1/chats/${chat.id}`).send({ title: '  Launch plan  ' }).expect(200);
    expect(renamed.body).toMatchObject({ id: chat.id, title: 'Launch plan', access: 'owner', memberCount: 1, updatedAt: chat.updatedAt });
    expect(await order()).toEqual(before);
    expect((await reese.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.title).toBe('Launch plan');
    expect((await reese.agent.patch(`/v1/chats/${chat.id}`).send({ title: 'Mine' }).expect(403)).body.error.message).toBe("Only the chat's creator can rename it.");
    expect((await alex.agent.patch(`/v1/chats/${chat.id}`).send({ title: null }).expect(200)).body.title).toBeNull();
    await alex.agent.patch(`/v1/chats/${chat.id}`).send({}).expect(400);
    await alex.agent.patch(`/v1/chats/${chat.id}`).send({ title: '' }).expect(400);
    await alex.agent.patch(`/v1/chats/${chat.id}`).send({ title: 'x'.repeat(201) }).expect(400);
  });

  it('runs act for whoever sent the message, and each reader gets the parts they can open', async () => {
    const chat = await newChat('Numbers');
    await share(chat.id, [[sam, 'reply'], [reese, 'view']]).expect(200);

    // Alex's run reads a Finance file. The runner says where each step works (`input`).
    const first = await ask(alex, chat.id, 'Summarize the Q4 numbers');
    expect((await run(first)).startedBy).toEqual({ userId: alex.userId, name: 'Alex Morgan' });
    await emit(first, 'run.started', {});
    await emit(first, 'step.started', { stepId: 'p1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md', input: { path: '/General/plan.md' } });
    await emit(first, 'step.finished', { stepId: 'p1', status: 'ok', summary: 'Version 1' });
    await emit(first, 'message.completed', { text: 'The plan is short.' });
    await emit(first, 'step.started', { stepId: 'p2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' } });
    await emit(first, 'step.finished', { stepId: 'p2', status: 'ok', summary: 'Version 1' });
    await emit(first, 'message.completed', { text: 'Revenue was 12.' });
    await finish(first, { summary: 'Revenue was 12.', changedFiles: ['/General/plan.md', '/Finance/q4.md'] });

    // Messages: the reply after the Finance step is hidden from Sam, with the folder named.
    const forSam = await messages(sam, chat.id);
    expect(forSam.map((m) => [m.role, m.content, m.hidden ?? false, m.sources ?? null])).toEqual([
      ['user', 'Summarize the Q4 numbers', false, null],
      ['assistant', 'The plan is short.', false, null],
      ['assistant', '', true, ['Finance']],
    ]);
    expect((await messages(reese, chat.id)).map((m) => m.content)).toEqual(['Summarize the Q4 numbers', 'The plan is short.', 'Revenue was 12.']);
    expect((await messages(alex, chat.id)).at(-1)!.content).toBe('Revenue was 12.');

    // The run: members see it; the summary and the Finance file are hidden from Sam.
    expect(await run(first, sam)).toMatchObject({ contentHidden: false, summary: null, changedFiles: ['/General/plan.md'] });
    expect(await run(first, reese)).toMatchObject({ summary: 'Revenue was 12.', changedFiles: ['/General/plan.md', '/Finance/q4.md'] });

    // Its events, step by step, as Sam reads them. `roots` and `input` never reach a client.
    const samEvents = await events(sam, first);
    expect(samEvents.map((e) => e.event)).toEqual([
      'run.started',
      'step.started',
      'step.finished',
      'message.completed',
      'step.started',
      'step.finished',
      'message.completed',
      'run.finished',
    ]);
    expect(samEvents[1]!.data).toEqual({ seq: samEvents[1]!.id, stepId: 'p1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md' });
    expect(samEvents[4]!.data).toEqual({ seq: samEvents[4]!.id, stepId: 'p2', hidden: true, source: 'Finance' });
    expect(samEvents[5]!.data).toEqual({ seq: samEvents[5]!.id, stepId: 'p2', status: 'ok', hidden: true, source: 'Finance' });
    expect(samEvents[6]!.data).toEqual({ seq: samEvents[6]!.id, messageId: forSam[2]!.id, hidden: true, sources: ['Finance'], dataSources: [] });
    expect(samEvents[7]!.data).toMatchObject({ summary: null, changedFiles: ['/General/plan.md'], hidden: true, sources: ['Finance'] });
    for (const reader of [sam, reese, alex]) {
      const text = JSON.stringify(await events(reader, first));
      expect(text).not.toContain('"roots"');
      expect(text).not.toContain('"input"');
    }
    expect(JSON.stringify(samEvents)).not.toContain('q4.md');
    expect(JSON.stringify(samEvents)).not.toContain('Revenue');
    expect((await events(reese, first))[4]!.data).toMatchObject({ title: 'Read q4.md' });
    // Reading from the middle remembers what came before: the hidden step and what followed it.
    expect((await events(sam, first, samEvents[4]!.id)).map((e) => e.data)).toEqual([
      { seq: samEvents[5]!.id, stepId: 'p2', status: 'ok', hidden: true, source: 'Finance' },
      { seq: samEvents[6]!.id, messageId: forSam[2]!.id, hidden: true, sources: ['Finance'], dataSources: [] },
      expect.objectContaining({ summary: null, hidden: true }),
    ]);

    // Access is worked out at every read: once in Finance, Sam sees it all; out again, hidden again.
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: sam.userId }).expect(204);
    expect((await messages(sam, chat.id)).at(-1)!.content).toBe('Revenue was 12.');
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${sam.userId}`).expect(204);
    expect((await messages(sam, chat.id)).at(-1)!.hidden).toBe(true);

    // Sam replies: the run acts for Sam, with Sam's access and approvals.
    const second = await ask(sam, chat.id, 'And the plan?');
    expect((await run(second, sam)).startedBy).toEqual({ userId: sam.userId, name: 'Sam Taylor' });
    const ctx = await contextOf(second);
    expect(ctx.person).toEqual({ userId: sam.userId, name: 'Sam Taylor' });
    // The agent reads the chat as Sam does: the hidden reply isn't in its history.
    expect(ctx.history).toEqual([
      { role: 'user', content: 'Summarize the Q4 numbers', name: 'Alex Morgan' },
      { role: 'assistant', content: 'The plan is short.', name: 'Otterflo' },
    ]);
    // Alex's own next run still reads it all.
    expect(JSON.stringify(ctx)).not.toContain('Revenue');

    await emit(second, 'run.started', {});
    const approvalId = randomUUID();
    await emit(second, 'approval.requested', {
      approval: { id: approvalId, tool: 'write_file', title: 'Save plan.md', details: 'Otterflo wants to save /General/plan.md.', input: { path: '/General/plan.md', content: '# Plan v2' } },
    });
    await waitForStatus(second, 'waiting_approval');
    // The card goes to Sam, the person the run acts for, and to nobody else.
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[]).map((a) => a.id)).toEqual([approvalId]);
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[]).some((a) => a.id === approvalId)).toBe(false);
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(404);
    // Who may stop it: the person it acts for, the chat's creator, owners and admins. Not Reese.
    await reese.agent.post(`/v1/runs/${second}/stop`).expect(403);
    // Admins who don't read the chat see the run exists, not what it says, and can't read its events.
    expect(await run(second, dana)).toMatchObject({ contentHidden: true, summary: null });
    expect((await fetch(`${t.url}/v1/runs/${second}/events`, { headers: { authorization: `Bearer ${dana.key}` } })).status).toBe(403);
    await alex.agent.post(`/v1/runs/${second}/stop`).expect(202);
    await waitForStatus(second, 'stopped');
    // The stop cancels Sam's card.
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/approvals?status=canceled`).expect(200)).body as Json[]).map((a) => a.id)).toEqual([approvalId]);
    await emit(second, 'run.finished', { status: 'stopped', summary: 'Stopped by Alex Morgan.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(second, sam)).finishedAt ? true : undefined));
    await sam.agent.post(`/v1/runs/${first}/stop`).expect(403);
  });

  it('hides parts of a live run as they happen, and fails closed when a step says nothing of where it works', async () => {
    const chat = await newChat('Live');
    await share(chat.id, [[sam, 'view']]).expect(200);
    const runId = await ask(alex, chat.id, 'Look around');
    // Sam follows the run before anything happens.
    const live = fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${sam.key}` } }).then(async (res) => parseSse(await res.text()));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await emit(runId, 'run.started', {});
    await emit(runId, 'step.started', { stepId: 'l1', tool: { name: 'list_files', server: 'otterflo' }, title: 'List General', input: { path: '/General' } });
    await emit(runId, 'step.finished', { stepId: 'l1', status: 'ok', summary: '1 item' });
    await emit(runId, 'message.delta', { text: 'General has a plan. ' });
    // No input (an older event, or a coding agent's step): it counts as every folder Alex opens.
    await emit(runId, 'step.started', { stepId: 'l2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read something' });
    await emit(runId, 'step.finished', { stepId: 'l2', status: 'ok', summary: 'Version 1' });
    await emit(runId, 'message.delta', { text: 'And a secret.' });
    await emit(runId, 'message.completed', { text: 'General has a plan. And a secret.' });
    await finish(runId, { summary: 'A secret.' });
    const seen = await live;
    expect(seen.map((e) => [e.event, e.data.hidden ?? false])).toEqual([
      ['run.started', false],
      ['step.started', false],
      ['step.finished', false],
      ['message.delta', false],
      ['step.started', true],
      ['step.finished', true],
      ['message.delta', true],
      ['message.completed', true],
      ['run.finished', true],
    ]);
    expect(seen[3]!.data.text).toBe('General has a plan. ');
    // Where it worked couldn't be told: hidden, without naming a folder it may never have touched.
    expect(seen[4]!.data).toEqual({ seq: seen[4]!.id, stepId: 'l2', hidden: true, unplaced: true });
    expect(seen[5]!.data).toEqual({ seq: seen[5]!.id, stepId: 'l2', status: 'ok', hidden: true, unplaced: true });
    expect(JSON.stringify(seen)).not.toContain('secret');
    // A search works across folders, so it counts as every one, and names one.
    const search = await ask(alex, chat.id, 'Search');
    await emit(search, 'run.started', {});
    await emit(search, 'step.started', { stepId: 's1', tool: { name: 'search_files', server: 'otterflo' }, title: 'Search for "q"', input: { query: 'q' } });
    await finish(search);
    expect((await events(sam, search))[1]!.data).toMatchObject({ hidden: true, source: 'Finance' });
    // A read of a folder no team has failed: it stays hidden (every folder, fail closed), and names none.
    const missing = await ask(alex, chat.id, 'Read the archive');
    await emit(missing, 'run.started', {});
    await emit(missing, 'step.started', { stepId: 'm1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read old.md', input: { path: '/Archive/old.md' } });
    await emit(missing, 'step.finished', { stepId: 'm1', status: 'error', summary: 'No such file' });
    await finish(missing);
    const forSam = (await events(sam, missing)).filter((e) => e.event.startsWith('step.'));
    expect(forSam.map((e) => e.data)).toEqual([
      { seq: forSam[0]!.id, stepId: 'm1', hidden: true, unplaced: true },
      { seq: forSam[1]!.id, stepId: 'm1', status: 'error', hidden: true, unplaced: true },
    ]);
    expect(JSON.stringify(forSam)).not.toContain('Finance');
    // Alex opens every folder it counts as: she sees the step as it is, without the API's own fields.
    const forAlex = (await events(alex, missing)).find((e) => e.event === 'step.started')!;
    expect(forAlex.data).toEqual({ seq: forAlex.id, stepId: 'm1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read old.md' });
    const recorded = (await t.db.query(`SELECT roots FROM run_roots WHERE run_id = $1`, [missing])).rows[0];
    expect([...recorded.roots].sort()).toEqual([general.rootId, finance.rootId].sort());
  });

  it("hides the agent's thinking and plan where its words are hidden, and the paths a reader can't open", async () => {
    const chat = await newChat('Thinking');
    await share(chat.id, [[sam, 'view']]).expect(200);
    const runId = await ask(alex, chat.id, 'Compare the plan and Q4');
    await emit(runId, 'run.started', {});
    await emit(runId, 'thought.delta', { text: 'The plan first.' });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Read the plan', status: 'in_progress' }, { content: 'Read Q4', status: 'pending' }] });
    // A step in General whose paths name a Finance file too: Sam sees the step, with the General file only.
    await emit(runId, 'step.started', {
      stepId: 'g1',
      tool: { name: 'read', server: 'sandbox' },
      title: 'Read plan.md',
      input: { file_path: '/General/plan.md' },
      paths: ['/General/plan.md', '/Finance/q4.md'],
    });
    await emit(runId, 'step.finished', { stepId: 'g1', status: 'ok', summary: 'Done', paths: ['/General/plan.md', '/Finance/q4.md'] });
    await emit(runId, 'step.started', { stepId: 'q4', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', input: { path: '/Finance/q4.md' }, paths: ['/Finance/q4.md'] });
    await emit(runId, 'step.finished', { stepId: 'q4', status: 'ok', summary: 'Version 1', paths: ['/Finance/q4.md'] });
    await emit(runId, 'thought.delta', { text: 'Revenue was twelve.' });
    await emit(runId, 'plan.updated', { entries: [{ content: 'Read the plan', status: 'completed' }, { content: 'Explain revenue of twelve', status: 'in_progress' }] });
    await finish(runId);
    const forSam = await events(sam, runId);
    expect(forSam.map((e) => [e.event, e.data.hidden ?? false])).toEqual([
      ['run.started', false],
      ['thought.delta', false],
      ['plan.updated', false],
      ['step.started', false],
      ['step.finished', false],
      ['step.started', true],
      ['step.finished', true],
      ['thought.delta', true],
      ['plan.updated', true],
      ['run.finished', true],
    ]);
    expect(forSam[1]!.data).toEqual({ seq: forSam[1]!.id, text: 'The plan first.' });
    expect(forSam[3]!.data).toMatchObject({ stepId: 'g1', paths: ['/General/plan.md'] });
    expect(forSam[4]!.data).toMatchObject({ stepId: 'g1', paths: ['/General/plan.md'] });
    expect(forSam[5]!.data).toEqual({ seq: forSam[5]!.id, stepId: 'q4', hidden: true, source: 'Finance' });
    expect(forSam[7]!.data).toEqual({ seq: forSam[7]!.id, hidden: true, sources: ['Finance'], dataSources: [] });
    expect(forSam[8]!.data).toEqual({ seq: forSam[8]!.id, hidden: true, sources: ['Finance'], dataSources: [] });
    expect(JSON.stringify(forSam)).not.toMatch(/twelve|q4\.md/);
    // Alex opens both folders: she sees it all.
    const forAlex = await events(alex, runId);
    expect(forAlex[7]!.data).toEqual({ seq: forAlex[7]!.id, text: 'Revenue was twelve.' });
    expect(forAlex[3]!.data).toMatchObject({ paths: ['/General/plan.md', '/Finance/q4.md'] });
    expect(forAlex[8]!.data).toMatchObject({ entries: [{ content: 'Read the plan', status: 'completed' }, { content: 'Explain revenue of twelve', status: 'in_progress' }] });
  });

  it("reads where a coding agent's steps work from their input, and counts the shell as every folder", async () => {
    const chat = await newChat('Coding');
    await share(chat.id, [[sam, 'view']]).expect(200);
    const runId = await ask(alex, chat.id, 'Fix the plan');
    await emit(runId, 'run.started', {});
    const step = (stepId: string, name: string, server: string, input?: Json) =>
      emit(runId, 'step.started', { stepId, tool: { name, server }, title: stepId, ...(input ? { input } : {}) });
    // Its own file tools, by the paths they name (the runner sends `input`, ACP locations included).
    await step('read', 'read', 'sandbox', { file_path: '/General/plan.md', locations: ['/General/plan.md'] });
    await step('edit', 'Edit', 'sandbox', { file_path: '/Finance/q4.md', old_string: 'a', new_string: 'b' });
    // A path left as the sandbox saw it is no workspace path.
    await step('local', 'read', 'sandbox', { file_path: 'emails/a.md' });
    // The shell can reach any folder through the MCP server, whatever it names.
    await step('shell', 'shell', 'sandbox', { command: 'cat /General/plan.md', cwd: '/General' });
    // Its calls to Otterflo's tools follow the Otterflo table.
    await step('mcp', 'read_file', 'otterflo', { path: '/General/plan.md' });
    await finish(runId);
    const seen = new Map((await events(sam, runId)).filter((e) => e.event === 'step.started').map((e) => [e.data.stepId, e.data]));
    expect(seen.get('read')).toMatchObject({ title: 'read', tool: { name: 'read', server: 'sandbox' } });
    expect(seen.get('edit')).toMatchObject({ hidden: true, source: 'Finance' });
    // A path it can't read, and the shell: every folder, so hidden, and naming none.
    expect(seen.get('local')).toEqual({ seq: expect.any(Number), stepId: 'local', hidden: true, unplaced: true });
    expect(seen.get('shell')).toEqual({ seq: expect.any(Number), stepId: 'shell', hidden: true, unplaced: true });
    expect(seen.get('mcp')).toMatchObject({ title: 'mcp' });
    const roots = (await t.db.query(`SELECT ref, roots FROM run_roots WHERE run_id = $1 ORDER BY seq`, [runId])).rows;
    expect(roots.find((row) => row.ref === 'read').roots).toEqual([general.rootId]);
    expect(roots.find((row) => row.ref === 'edit').roots).toEqual([finance.rootId]);
    expect([...roots.find((row) => row.ref === 'shell').roots].sort()).toEqual([general.rootId, finance.rootId].sort());
  });

  it('carries the deny reason in approval.resolved, live and after a reload, and lists approvals by status', async () => {
    const chat = await newChat('Approvals');
    const runId = await ask(alex, chat.id, 'Save it');
    await emit(runId, 'run.started', {});
    const denied = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id: denied, tool: 'write_file', title: 'Save a.md', details: 'Otterflo wants to save /General/a.md.', input: { path: '/General/a.md' } } });
    await waitForStatus(runId, 'waiting_approval');
    await alex.agent.post(`/v1/approvals/${denied}`).send({ decision: 'deny', message: '  Not that file.  ' }).expect(200);
    await waitForStatus(runId, 'running');
    const allowed = randomUUID();
    await emit(runId, 'approval.requested', { approval: { id: allowed, tool: 'write_file', title: 'Save b.md', details: 'Otterflo wants to save /General/b.md.', input: { path: '/General/b.md' } } });
    await waitForStatus(runId, 'waiting_approval');
    await alex.agent.post(`/v1/approvals/${allowed}`).send({ decision: 'allow_once' }).expect(200);
    await waitForStatus(runId, 'running');
    await finish(runId);

    const resolved = (await events(alex, runId)).filter((e) => e.event === 'approval.resolved').map((e) => e.data);
    expect(resolved).toEqual([
      { seq: expect.any(Number), approvalId: denied, status: 'denied', decision: 'deny', by: { userId: alex.userId, name: 'Alex Morgan' }, message: 'Not that file.' },
      { seq: expect.any(Number), approvalId: allowed, status: 'allowed', decision: 'allow_once', by: { userId: alex.userId, name: 'Alex Morgan' }, message: null },
    ]);

    // History by status, newest answered first; `since` and `limit`.
    const list = async (query: string) => (await alex.agent.get(`/v1/workspaces/${ws}/approvals?${query}`).expect(200)).body as Json[];
    const handled = await list('status=allowed,denied,expired');
    expect(handled.slice(0, 2).map((a) => [a.id, a.status, a.message])).toEqual([
      [allowed, 'allowed', null],
      [denied, 'denied', 'Not that file.'],
    ]);
    expect((await list('status=denied')).map((a) => a.id)).toContain(denied);
    expect((await list('status=denied')).every((a) => a.status === 'denied')).toBe(true);
    expect(await list(`status=allowed,denied&since=${new Date(Date.now() + 60_000).toISOString()}`)).toEqual([]);
    expect(await list('status=allowed,denied,expired&limit=1')).toHaveLength(1);
    expect((await list('status=all')).length).toBeGreaterThanOrEqual(2);
    expect((await list('')).every((a) => a.status === 'pending')).toBe(true);
    await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=bogus`).expect(400);
    await alex.agent.get(`/v1/workspaces/${ws}/approvals?since=yesterday`).expect(400);
    await alex.agent.get(`/v1/workspaces/${ws}/approvals?limit=0`).expect(400);
  });

  it('pages messages: the newest 200 by default, X-Has-More, and hidden parts on every page', async () => {
    const chat = await newChat('Long');
    await share(chat.id, [[sam, 'view']]).expect(200);
    // 205 messages, the third an agent's reply that used Finance.
    await t.db.query(
      `INSERT INTO chat_messages (chat_id, role, content, author_name, author_user_id, source_roots, created_at)
       SELECT $1, CASE WHEN i = 3 THEN 'assistant' ELSE 'user' END, 'm' || i, 'Alex Morgan', $2,
              CASE WHEN i = 3 THEN ARRAY[$3::uuid] ELSE NULL END, now() - (300 - i) * interval '1 second'
       FROM generate_series(1, 205) AS i`,
      [chat.id, alex.userId, finance.rootId],
    );
    const page = await sam.agent.get(`/v1/chats/${chat.id}/messages`).expect(200);
    expect(page.headers['x-has-more']).toBe('true');
    // The web app is on another origin: CORS lets it read the header.
    expect(page.headers['access-control-allow-origin']).toBe('http://localhost:4301');
    expect(page.headers['access-control-expose-headers']?.toLowerCase().split(',').map((name: string) => name.trim())).toContain('x-has-more');
    expect(page.body).toHaveLength(200);
    expect(page.body[0].content).toBe('m6');
    expect(page.body.at(-1).content).toBe('m205');
    const back = await sam.agent.get(`/v1/chats/${chat.id}/messages?before=${page.body[0].id}`).expect(200);
    expect(back.headers['x-has-more']).toBe('false');
    expect(back.body.map((m: Json) => m.content)).toEqual(['m1', 'm2', '', 'm4', 'm5']);
    expect(back.body[2]).toMatchObject({ role: 'assistant', hidden: true, sources: ['Finance'] });
    const small = await sam.agent.get(`/v1/chats/${chat.id}/messages?limit=3&before=${back.body[4].id}`).expect(200);
    expect(small.headers['x-has-more']).toBe('true');
    expect(small.body.map((m: Json) => m.content)).toEqual(['m2', '', 'm4']);
    await sam.agent.get(`/v1/chats/${chat.id}/messages?limit=201`).expect(400);
  });

  it('takes people off its chats when they leave the workspace', async () => {
    const person = await join(await t.signUp('Jamie Fox'), 'member');
    const chat = await newChat('Team');
    await share(chat.id, [[person, 'reply'], [reese, 'view']]).expect(200);
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${person.userId}`).expect(204);
    expect((await alex.agent.get(`/v1/chats/${chat.id}/members`).expect(200)).body.members.map((m: Json) => m.userId)).toEqual([reese.userId]);
    expect((await alex.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.memberCount).toBe(1);
    await person.agent.get(`/v1/chats/${chat.id}`).expect(404);
  });
});
