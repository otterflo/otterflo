// Comments on files and designs (contracts/design.md, "Comments"): threads, pins, resolving,
// editing and deleting by their authors only, 404 for a file the caller can't see, the design's
// activity channel, the MCP comment tools (a task run kept to its team), and an agent mention
// starting a chat run. The test plays the agent runner where it needs one; no model is called.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('comments (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Marketing. */
  let dana: Person;
  let general: Json;
  let marketing: Json;
  /** /General/Spring launch/social-posts.design */
  let design: Json;
  /** /General/notes.md */
  let notes: Json;
  /** /Marketing/brief.md: Sam can't see it. */
  let brief: Json;
  let subscriber: Redis;
  const events: Json[] = [];
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const tokenOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const storageCall = async (path: string, init: { method: string; body?: string | Buffer; type?: string }) => {
    const res = await fetch(`${storageUrl}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${await tokenOf(alex)}`, 'content-type': init.type ?? 'application/json' },
      body: init.body,
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json()) as Json;
  };
  const upload = async (parentId: string, name: string, content: string) =>
    (await storageCall(`/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, { method: 'POST', body: content, type: 'text/markdown' })).node as Json;
  const folder = (parentId: string, name: string) => storageCall('/v1/nodes', { method: 'POST', body: JSON.stringify({ parentId, name, kind: 'folder' }) });

  const commentsPath = (nodeId: string) => `/v1/workspaces/${ws}/files/${nodeId}/comments`;
  const post = (person: Person, nodeId: string, body: Json, status = 201) => person.agent.post(commentsPath(nodeId)).send(body).expect(status);
  const list = async (person: Person, nodeId: string, status = '') => (await person.agent.get(`${commentsPath(nodeId)}${status}`).expect(200)).body as Json;

  const connect = async (credential: string, name = 'opencode') => {
    const client = new Client({ name, version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const runToken = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await runOf(runId)).status === 'running' ? true : undefined));
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    return context.mcp.token as string;
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: dana.userId }).expect(204);

    const spring = await folder(general.rootId, 'Spring launch');
    design = await folder(spring.id, 'social-posts.design');
    await upload(design.id, 'design.json', '{"format":1,"order":[]}');
    const artboards = await folder(design.id, 'artboards');
    await upload(
      artboards.id,
      'k3f9x2ab.html',
      '<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="instagram-post" style="width: 1080px; height: 1080px;">' +
        '<h1 data-oid="d4e5f6" data-name="Headline">Plans that grow with you.</h1></div>',
    );
    notes = await upload(general.rootId, 'notes.md', '# Notes');
    brief = await upload(marketing.rootId, 'brief.md', '# Brief');

    subscriber = t.redis.duplicate();
    await subscriber.subscribe(`design:${ws}:${design.id}`);
    subscriber.on('message', (_channel, message) => events.push(JSON.parse(message)));
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    subscriber?.disconnect();
    await t?.close();
  });

  it('keeps threads with pins, replies, edits, resolving and deleting', async () => {
    const root = (await post(alex, design.id, { body: `  Drop the mark lower so the button can breathe. <@user:${dana.userId}>  `, anchor: { artboard: 'k3f9x2ab', oid: 'a1b2c3', x: 120.456, y: 48 } })).body;
    expect(root).toEqual({
      id: expect.any(String),
      nodeId: design.id,
      parentId: null,
      anchor: { artboard: 'k3f9x2ab', oid: 'a1b2c3', x: 120.46, y: 48 },
      body: `Drop the mark lower so the button can breathe. <@user:${dana.userId}>`,
      author: { id: alex.userId, name: 'Alex Morgan' },
      agent: null,
      // A person's comment: no run, so no lead (contracts/design.md, "Comments").
      runId: null,
      lead: null,
      mentions: [{ type: 'user', id: dana.userId, name: 'Dana Brooks' }],
      resolvedAt: null,
      resolvedBy: null,
      chatId: null,
      createdAt: expect.any(String),
      editedAt: null,
    });
    // Anyone who can see the file replies; a reply to a reply goes on its thread's root.
    const reply = (await post(sam, design.id, { body: 'Moved it down 120 px.', parentId: root.id })).body;
    expect(reply).toMatchObject({ parentId: root.id, anchor: null, author: { id: sam.userId, name: 'Sam Taylor' } });
    const nested = (await post(dana, design.id, { body: 'Looks better.', parentId: reply.id })).body;
    expect(nested.parentId).toBe(root.id);
    const other = (await post(dana, design.id, { body: 'Use the product card from the site here.', anchor: { artboard: 'p0q1r2cd', x: 0, y: 0 } })).body;

    // Latest activity first: a reply moves its thread up.
    let page = await list(sam, design.id);
    expect(page.counts).toEqual({ open: 2, resolved: 0 });
    expect(page.threads.map((thread: Json) => thread.root.id)).toEqual([other.id, root.id]);
    await post(alex, design.id, { body: 'One more thing.', parentId: root.id });
    page = await list(sam, design.id);
    expect(page.threads.map((thread: Json) => thread.root.id)).toEqual([root.id, other.id]);
    expect(page.threads[0].replies.map((comment: Json) => comment.body)).toEqual(['Moved it down 120 px.', 'Looks better.', 'One more thing.']);

    // Authors edit and delete their own; nobody else does.
    const edited = (await alex.agent.patch(`/v1/comments/${root.id}`).send({ body: 'Drop the mark lower.' }).expect(200)).body;
    expect(edited).toMatchObject({ body: 'Drop the mark lower.', mentions: [], editedAt: expect.any(String) });
    expect((await sam.agent.patch(`/v1/comments/${root.id}`).send({ body: 'Mine now.' }).expect(403)).body.error.message).toBe('Only its author can edit a comment.');
    expect((await sam.agent.delete(`/v1/comments/${root.id}`).expect(403)).body.error.message).toBe('Only its author can delete a comment.');
    await dana.agent.delete(`/v1/comments/${reply.id}`).expect(403);

    // Anyone who can see the file resolves and reopens, on the thread's first comment.
    const resolved = (await sam.agent.patch(`/v1/comments/${root.id}`).send({ resolved: true }).expect(200)).body;
    expect(resolved).toMatchObject({ resolvedAt: expect.any(String), resolvedBy: { id: sam.userId, name: 'Sam Taylor' }, body: 'Drop the mark lower.' });
    expect((await sam.agent.patch(`/v1/comments/${reply.id}`).send({ resolved: true }).expect(400)).body.error.message).toMatch(/first comment/);
    expect((await list(dana, design.id)).threads.map((thread: Json) => thread.root.id)).toEqual([other.id]);
    expect((await list(dana, design.id, '?status=resolved')).threads.map((thread: Json) => thread.root.id)).toEqual([root.id]);
    expect((await list(dana, design.id, '?status=all')).counts).toEqual({ open: 1, resolved: 1 });
    // Resolving again changes nothing.
    expect((await dana.agent.patch(`/v1/comments/${root.id}`).send({ resolved: true }).expect(200)).body.resolvedBy.id).toBe(sam.userId);
    const reopened = (await dana.agent.patch(`/v1/comments/${root.id}`).send({ resolved: false }).expect(200)).body;
    expect(reopened).toMatchObject({ resolvedAt: null, resolvedBy: null });

    // Deleting a reply, then a thread's first comment with its replies.
    await sam.agent.delete(`/v1/comments/${reply.id}`).expect(204);
    await sam.agent.patch(`/v1/comments/${reply.id}`).send({ body: 'x' }).expect(404);
    await alex.agent.delete(`/v1/comments/${root.id}`).expect(204);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM file_comments WHERE id = ANY($1::uuid[])`, [[root.id, nested.id]])).rows[0].n).toBe(0);
    expect((await list(alex, design.id, '?status=all')).counts).toEqual({ open: 1, resolved: 0 });

    // The design's activity stream hears every change (contracts/design.md, "Agent activity").
    const actions = () => events.filter((event) => event.threadId === root.id).map((event) => [event.action, event.commentId === root.id ? 'root' : 'reply']);
    await eventually(async () => (actions().length >= 9 ? true : undefined));
    expect(actions()).toEqual([
      ['created', 'root'],
      ['created', 'reply'],
      ['created', 'reply'],
      ['created', 'reply'],
      ['edited', 'root'],
      ['resolved', 'root'],
      ['reopened', 'root'],
      ['deleted', 'reply'],
      ['deleted', 'root'],
    ]);
    expect(events.find((event) => event.commentId === other.id)).toEqual({ type: 'design.comment', commentId: other.id, threadId: other.id, action: 'created', id: expect.any(String), at: expect.any(String) });
  });

  it('checks bodies, pins, replies and mentions', async () => {
    await post(alex, notes.id, { body: '   ' }, 400);
    await post(alex, notes.id, { body: 'x'.repeat(4001) }, 400);
    await post(alex, notes.id, { body: 'x'.repeat(4000) }, 201);
    // Pins go on designs, on a thread's first comment.
    expect((await post(alex, notes.id, { body: 'Here', anchor: { artboard: 'k3f9x2ab', x: 1, y: 2 } }, 400)).body.error.message).toMatch(/Pins go on designs/);
    await post(alex, design.id, { body: 'Bad pin', anchor: { artboard: 'K3F9', x: 1, y: 2 } }, 400);
    const root = (await post(alex, notes.id, { body: 'A plain file takes comments too.' })).body;
    expect((await post(alex, notes.id, { body: 'Reply', parentId: root.id, anchor: { artboard: 'k3f9x2ab', x: 1, y: 2 } }, 400)).body.error.message).toMatch(/Replies have no pin/);
    expect((await post(alex, design.id, { body: 'Elsewhere', parentId: root.id }, 400)).body.error.message).toMatch(/parentId/);
    // Mentions: members and agents of the registry.
    const outsider = await t.signUp('Peyton Mills');
    expect((await post(alex, notes.id, { body: `Ask <@user:${outsider.userId}>` }, 400)).body.error.message).toMatch(/isn't a member/);
    expect((await post(alex, notes.id, { body: 'Ask <@agent:nobody-at-all>' }, 400)).body.error.message).toMatch(/There is no agent "nobody-at-all"/);
    // Comments go on files and designs, not on folders.
    expect((await post(alex, general.rootId, { body: 'A folder' }, 400)).body.error.message).toMatch(/not on folders/);
    expect((await alex.agent.get(`${commentsPath(general.rootId)}`).expect(400)).body.error.message).toMatch(/not on folders/);
    await alex.agent.get(`${commentsPath(notes.id)}?status=everything`).expect(400);
  });

  it("answers 404 for a file the caller can't see, and for people outside the workspace", async () => {
    const onBrief = (await post(dana, brief.id, { body: 'Tighten the intro.' })).body;
    // Sam isn't in Marketing.
    expect((await sam.agent.get(commentsPath(brief.id)).expect(404)).body.error.message).toBe('File not found.');
    await post(sam, brief.id, { body: 'Hello?' }, 404);
    await post(sam, brief.id, { body: 'Hello?', parentId: onBrief.id }, 404);
    expect((await sam.agent.patch(`/v1/comments/${onBrief.id}`).send({ resolved: true }).expect(404)).body.error.message).toBe('Comment not found.');
    await sam.agent.delete(`/v1/comments/${onBrief.id}`).expect(404);
    const outsider = await t.signUp('Peyton Mills');
    await outsider.agent.get(commentsPath(notes.id)).expect(404);
    await outsider.agent.patch(`/v1/comments/${onBrief.id}`).send({ resolved: true }).expect(404);
    await alex.agent.get(`/v1/workspaces/${ws}/files/not-a-node/comments`).expect(404);
    await alex.agent.get(commentsPath('6f1c3d20-0000-4000-8000-000000000001')).expect(404);
    await alex.agent.patch('/v1/comments/nope').send({ resolved: true }).expect(404);
    // Once Sam joins Marketing, he sees it.
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    expect((await list(sam, brief.id)).threads.map((thread: Json) => thread.root.id)).toEqual([onBrief.id]);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${marketing.id}/members/${sam.userId}`).expect(204);
    await sam.agent.get(commentsPath(brief.id)).expect(404);
  });

  it("works on a file in one's own Private, and for the people it is shared with, as long as it is: for nobody else, owners and admins included", async () => {
    const riley = await join(await t.signUp('Riley Moore'), 'admin');
    const session = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
    const { token, myFilesRootId } = await session(dana);
    const make = async (path: string, body: string) => {
      const res = await fetch(`${storageUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
      return (await res.json()) as Json;
    };
    const offer = await make('/v1/nodes', JSON.stringify({ parentId: myFilesRootId, name: 'Offer', kind: 'folder' }));
    await make(`/v1/files?parentId=${offer.id}&name=design.json`, '{"format":1,"order":[]}');

    // Dana's own design, where a new one starts.
    const root = (await post(dana, offer.id, { body: 'Shorter headline?', anchor: { artboard: 'k3f9x2ab', x: 8, y: 8 } })).body;
    expect(root).toMatchObject({ nodeId: offer.id, author: { id: dana.userId }, anchor: { artboard: 'k3f9x2ab' } });
    expect((await list(dana, offer.id)).threads.map((thread: Json) => thread.root.id)).toEqual([root.id]);
    expect((await dana.agent.patch(`/v1/comments/${root.id}`).send({ body: 'A shorter headline?' }).expect(200)).body.body).toBe('A shorter headline?');

    const nobodyElse = async (people: Person[]) => {
      for (const person of people) {
        expect((await person.agent.get(commentsPath(offer.id)).expect(404)).body.error.message).toBe('File not found.');
        await post(person, offer.id, { body: 'Hello?' }, 404);
        await post(person, offer.id, { body: 'Hello?', parentId: root.id }, 404);
        expect((await person.agent.patch(`/v1/comments/${root.id}`).send({ resolved: true }).expect(404)).body.error.message).toBe('Comment not found.');
        await person.agent.delete(`/v1/comments/${root.id}`).expect(404);
      }
    };
    // Alex owns the workspace, and Riley is an admin.
    await nobodyElse([alex, riley, sam]);
    // Nor an API key, Dana's own included: keys never reach a Private.
    for (const person of [dana, alex]) {
      const byKey = { authorization: `Bearer ${person.key}` };
      await t.browser().get(commentsPath(offer.id)).set(byKey).expect(404);
      await t.browser().post(commentsPath(offer.id)).set(byKey).send({ body: 'Hello?' }).expect(404);
      await t.browser().patch(`/v1/comments/${root.id}`).set(byKey).send({ resolved: true }).expect(404);
    }

    // Shared with Sam: he reads and answers. Still nobody else.
    const { id: shareId } = (await dana.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: offer.id, userId: sam.userId, level: 'view' }).expect(200)).body as Json;
    const answer = (await post(sam, offer.id, { body: 'Yes, please.', parentId: root.id })).body;
    expect((await list(sam, offer.id)).threads[0]).toMatchObject({ root: { id: root.id }, replies: [{ id: answer.id, author: { id: sam.userId } }] });
    await t.browser().get(commentsPath(offer.id)).set({ authorization: `Bearer ${sam.key}` }).expect(404);
    await nobodyElse([alex, riley]);

    // While both have it, neither asks an agent there: the other would read what it finds in their own Private. Nothing is saved.
    const before = (await list(dana, offer.id)).threads[0].replies.length;
    for (const person of [dana, sam]) {
      expect((await post(person, offer.id, { body: 'Shorter, please. <@agent:otterflo>', parentId: root.id }, 403)).body.error.message).toContain('Ask it in a chat instead');
    }
    expect((await list(dana, offer.id)).threads[0].replies).toHaveLength(before);

    // No longer shared: gone for Sam, his own answer with it. Dana keeps both.
    await dana.agent.delete(`/v1/workspaces/${ws}/shares/${shareId}`).expect(204);
    await nobodyElse([alex, riley, sam]);
    await sam.agent.patch(`/v1/comments/${answer.id}`).send({ body: 'No.' }).expect(404);
    await sam.agent.delete(`/v1/comments/${answer.id}`).expect(404);
    expect((await list(dana, offer.id)).threads[0].replies.map((comment: Json) => comment.body)).toEqual(['Yes, please.']);

    // An agent Dana asks there reads her Private for it, never writes in it, and answers in the thread.
    const asked = (await post(dana, offer.id, { body: 'Say it in five words. <@agent:otterflo>', parentId: root.id })).body;
    const [message] = (await dana.agent.get(`/v1/chats/${asked.chatId}/messages`).expect(200)).body as Json[];
    const internal = async (path: string, method = 'GET') => (await (await fetch(`${t.url}/internal/runs/${message.runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    const run = await internal('/storage-token', 'POST');
    expect(JSON.parse(Buffer.from(run.token.split('.')[1], 'base64url').toString('utf8')).roots[myFilesRootId]).toEqual(['list', 'read']);
    await emit(message.runId, 'run.started', {});
    await eventually(async () => ((await dana.agent.get(`/v1/runs/${message.runId}`).expect(200)).body.status === 'running' ? true : undefined));
    const client = await connect((await internal('/context')).mcp.token);
    expect(json(await call(client, 'reply_comment', { comment: root.id, text: 'Ready when you are, now.' })).comment.by).toBe('Otterflo for Dana Brooks');
    expect((await list(dana, offer.id)).threads[0].replies.map((comment: Json) => comment.body)).toContain('Ready when you are, now.');
    await emit(message.runId, 'run.finished', { status: 'failed', error: 'No model key in the tests.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
  });

  it('gives agents list_comments, add_comment, reply_comment and resolve_comment, as the person and agent', async () => {
    const client = await connect(alex.key);
    const added = json(await call(client, 'add_comment', { path: '/General/Spring launch/social-posts.design', text: 'The headline wraps badly.', artboard: 'k3f9x2ab', oid: 'd4e5f6' }));
    expect(added.comment).toMatchObject({ id: expect.any(String), by: 'OpenCode for Alex Morgan', text: 'The headline wraps badly.' });
    const stored = (await list(dana, design.id)).threads.find((thread: Json) => thread.root.id === added.comment.id).root;
    expect(stored).toMatchObject({ anchor: { artboard: 'k3f9x2ab', oid: 'd4e5f6', x: 0, y: 0 }, author: { id: alex.userId }, agent: { id: 'opencode', name: 'OpenCode' } });

    const replied = json(await call(client, 'reply_comment', { comment: added.comment.id, text: 'Fixed: shorter headline, 64 px.' }));
    expect(replied.comment.by).toBe('OpenCode for Alex Morgan');
    const listed = json(await call(client, 'list_comments', { path: '/General/Spring launch/social-posts.design' }));
    const thread = listed.threads.find((item: Json) => item.id === added.comment.id);
    expect(thread).toMatchObject({ status: 'open', pin: { artboard: 'k3f9x2ab', oid: 'd4e5f6' }, replies: [{ text: 'Fixed: shorter headline, 64 px.' }] });
    expect(listed.counts.open).toBeGreaterThanOrEqual(1);

    // A reply's id resolves its thread.
    expect(json(await call(client, 'resolve_comment', { comment: replied.comment.id }))).toEqual({ resolved: true, thread: added.comment.id });
    expect(json(await call(client, 'list_comments', { path: '/General/Spring launch/social-posts.design', status: 'resolved' })).threads.map((item: Json) => item.id)).toContain(added.comment.id);

    // Mentioning an agent in a comment an agent writes starts no run.
    const before = (await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1`, [ws])).rows[0].n;
    json(await call(client, 'add_comment', { path: '/General/notes.md', text: 'Over to you <@agent:otterflo>' }));
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1`, [ws])).rows[0].n).toBe(before);

    // Problems come back as tool errors.
    expect(errorOf(await call(client, 'add_comment', { path: '/General/missing.md', text: 'Hi' }))).toMatch(/Nothing at \/General\/missing\.md/);
    expect(errorOf(await call(client, 'add_comment', { path: '/General/notes.md', text: 'Hi', artboard: 'k3f9x2ab' }))).toMatch(/Pins go on designs/);
    // An artboard by its name, when only one has it; it and the layer must be there.
    const byName = json(await call(client, 'add_comment', { path: '/General/Spring launch/social-posts.design', text: 'Bigger logo.', artboard: 'instagram post' }));
    expect((await list(alex, design.id)).threads.find((item: Json) => item.root.id === byName.comment.id).root.anchor).toEqual({ artboard: 'k3f9x2ab', x: 0, y: 0 });
    expect(errorOf(await call(client, 'add_comment', { path: '/General/Spring launch/social-posts.design', text: 'Hi', artboard: 'Story' }))).toMatch(/No artboard "Story"/);
    expect(errorOf(await call(client, 'add_comment', { path: '/General/Spring launch/social-posts.design', text: 'Hi', artboard: 'k3f9x2ab', oid: 'zzzzzz' }))).toMatch(/No layer zzzzzz in the artboard Instagram post/);
    expect(errorOf(await call(client, 'reply_comment', { comment: '6f1c3d20-0000-4000-8000-000000000001', text: 'Hi' }))).toBe('Comment not found.');
  });

  it("keeps a task run's comment tools to its team, like its file tools", async () => {
    const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Review the posts' }).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/tasks/${task}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    const client = await connect(await runToken(runId));
    const onBrief = (await post(alex, brief.id, { body: 'Marketing only.' })).body;
    expect(errorOf(await call(client, 'list_comments', { path: '/Marketing/brief.md' }))).toMatch(/Nothing at \/Marketing\/brief\.md/);
    expect(errorOf(await call(client, 'resolve_comment', { comment: onBrief.id }))).toBe('Comment not found.');
    const added = json(await call(client, 'add_comment', { path: '/General/notes.md', text: 'Done from the task.' }));
    expect(added.comment.by).toBe('Otterflo for Alex Morgan');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
  });

  it("starts a chat run for the commenter when a comment mentions an agent, with the comment's prompt", async () => {
    const root = (await post(alex, design.id, { body: 'Make the sun smaller. <@agent:otterflo>', anchor: { artboard: 'k3f9x2ab', oid: 'g7h8i9', x: 4, y: 4 } })).body;
    expect(root.mentions).toEqual([{ type: 'agent', id: 'otterflo', name: 'Otterflo' }]);
    expect(root.chatId).toEqual(expect.any(String));

    const chat = (await alex.agent.get(`/v1/chats/${root.chatId}`).expect(200)).body;
    expect(chat).toMatchObject({ title: 'Comment on social-posts.design', createdBy: alex.userId, agentId: 'otterflo', access: 'owner' });
    const [message] = (await alex.agent.get(`/v1/chats/${root.chatId}/messages`).expect(200)).body as Json[];
    expect(message).toMatchObject({ role: 'user', author: { userId: alex.userId, agent: null }, runId: expect.any(String) });
    expect(message.content).toContain('Alex Morgan asked you in a comment on the design /General/Spring launch/social-posts.design, on artboard k3f9x2ab, layer g7h8i9:');
    expect(message.content).toContain('> Make the sun smaller. @Otterflo');
    expect(message.content).toContain(`reply_comment, with comment "${root.id}"`);
    const run = await runOf(message.runId);
    expect(run).toMatchObject({ kind: 'chat', chatId: root.chatId, agent: { id: 'otterflo' }, status: 'queued' });

    // A reply that asks again starts another chat, which the thread links to now; the prompt quotes the thread.
    await emit(message.runId, 'run.finished', { status: 'failed', error: 'No model key in the tests.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
    const again = (await post(dana, design.id, { body: 'And move it left. <@agent:otterflo>', parentId: root.id })).body;
    expect(again.chatId).toEqual(expect.any(String));
    expect(again.chatId).not.toBe(root.chatId);
    const thread = (await list(alex, design.id)).threads.find((item: Json) => item.root.id === root.id);
    expect(thread.root.chatId).toBe(again.chatId);
    const [asked] = (await dana.agent.get(`/v1/chats/${again.chatId}/messages`).expect(200)).body as Json[];
    expect(asked.content).toContain('Dana Brooks asked you in a comment');
    expect(asked.content).toContain('> Alex Morgan: Make the sun smaller. @Otterflo');
    // The chat is the commenter's: others ask for access as with any chat.
    await alex.agent.get(`/v1/chats/${again.chatId}`).expect(403);

    // Whatever would stop a chat message naming the agent stops the comment: nothing is saved.
    const count = async () => (await t.db.query(`SELECT count(*)::int AS n FROM file_comments WHERE node_id = $1`, [notes.id])).rows[0].n as number;
    const before = await count();
    expect((await post(alex, notes.id, { body: 'Over to you <@agent:codex>' }, 400)).body.error.message).toMatch(/Codex/);
    await alex.agent.patch(`/v1/workspaces/${ws}/agents/opencode`).send({ enabled: false }).expect(200);
    expect((await post(alex, notes.id, { body: 'Over to you <@agent:opencode>' }, 400)).body.error.message).toMatch(/OpenCode/);
    await alex.agent.patch(`/v1/workspaces/${ws}/agents/opencode`).send({ enabled: true }).expect(200);
    expect(await count()).toBe(before);
  });
});
