// Chat files (contracts/product-api.md, "Pasting and dropping files into a message"): pasted and
// dropped files live in the chat's own private root (contracts/access-token.md, "Private roots").
// Its access is exactly the chat's: the files token for its creator and members only, never an
// owner or admin outside it, never `"*"`; attachments that every reader sees; and the run started
// by the message reads them through its own storage token, read-only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('chat files (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: the chats' creator. */
  let alex: Person;
  /** Member, shared to reply. */
  let sam: Person;
  /** Member, shared to view. */
  let reese: Person;
  /** Admin: opens every team folder, but no chat is shared with them. */
  let dana: Person;
  let general: Json;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const newChat = async () => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch' }).expect(201)).body as Json;
  const share = (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const filesToken = (person: Person, chatId: string) => person.agent.post(`/v1/chats/${chatId}/files-token`);
  const workspaceToken = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body.token as string;
  const store = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${storageUrl}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const upload = async (token: string, rootId: string, name: string, body: string) => {
    const res = await store(token, `/v1/files?parentId=${rootId}&name=${encodeURIComponent(name)}`, { method: 'POST', body, headers: { 'content-type': 'image/png' } });
    expect(res.status).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const internal = (runId: string, path: string, method = 'POST') =>
    fetch(`${t.url}/internal/runs/${runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Json;
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Casey Carter'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("makes the chat's private root on the first token, and names only it", async () => {
    const chat = await newChat();
    const first = await filesToken(alex, chat.id);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ write: true, storageUrl: expect.any(String) });
    expect(first.body.rootId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-/);
    expect(claimsOf(first.body.token).roots).toEqual({ [first.body.rootId]: ['list', 'read', 'write'] });
    // Again: the same root.
    expect((await filesToken(alex, chat.id).expect(200)).body.rootId).toBe(first.body.rootId);
    const row = await t.db.query(`SELECT files_root_id FROM chats WHERE id = $1`, [chat.id]);
    expect(row.rows[0].files_root_id).toBe(first.body.rootId);
  });

  it("gives the chat's access exactly: members by their access, nobody else, owners' and admins' \"*\" never", async () => {
    const chat = await newChat();
    const { rootId, token } = (await filesToken(alex, chat.id).expect(200)).body as Json;
    const shot = await upload(token, rootId, 'Pasted image.png', 'png-bytes');

    // An admin the chat isn't shared with: no files token, and their workspace token doesn't reach it.
    await filesToken(dana, chat.id).expect(403);
    const admin = await workspaceToken(dana);
    // Every folder, and their own My files: never the chat's root.
    expect(claimsOf(admin).roots['*']).toEqual(['list', 'read', 'write']);
    expect(claimsOf(admin).roots[rootId]).toBeUndefined();
    expect((await store(admin, `/v1/nodes/${shot.id}`)).status).toBe(404);
    const tree = (await (await store(admin, '/v1/tree')).json()) as Json;
    expect(tree.nodes.some((node: Json) => node.rootId === rootId)).toBe(false);
    // The owner's own workspace token doesn't either: only the files token does.
    expect((await store(await workspaceToken(alex), `/v1/nodes/${shot.id}`)).status).toBe(404);

    // A view member: list and read, no write; 404 would come before the chat had files.
    await filesToken(reese, chat.id).expect(403);
    await share(chat.id, [[reese, 'view'], [sam, 'reply']]);
    const view = (await filesToken(reese, chat.id).expect(200)).body as Json;
    expect(view).toMatchObject({ rootId, write: false });
    expect((await store(view.token, `/v1/nodes/${shot.id}/content`)).status).toBe(200);
    const refused = await store(view.token, `/v1/files?parentId=${rootId}&name=x.png`, { method: 'POST', body: 'x' });
    expect(refused.status).toBe(403);
    expect((await filesToken(sam, chat.id).expect(200)).body.write).toBe(true);

    // Taken off the chat: no new token.
    await alex.agent.delete(`/v1/chats/${chat.id}/members/${reese.userId}`).expect(204);
    await filesToken(reese, chat.id).expect(403);
  });

  it('says 404 to a view member while the chat has no files', async () => {
    const chat = await newChat();
    await share(chat.id, [[reese, 'view']]);
    await filesToken(reese, chat.id).expect(404);
  });

  it("attaches a chat file that every reader sees, and the run reads it through its own token, read-only", async () => {
    const chat = await newChat();
    const { rootId, token } = (await filesToken(alex, chat.id).expect(200)).body as Json;
    const shot = await upload(token, rootId, 'Pasted image.png', 'png-bytes');
    const sent = await alex.agent
      .post(`/v1/chats/${chat.id}/messages`)
      .send({ content: 'What does this show?', agent: { id: 'otterflo' }, attachments: [{ nodeId: shot.id }] })
      .expect(201);
    expect(sent.body.attachments).toEqual([{ nodeId: shot.id, chatFile: { name: 'Pasted image.png', size: 9, mediaType: 'image/png' } }]);
    const runId = sent.body.runId as string;

    // The run's context names it, and its storage token reaches the chat's root to read it.
    const ctx = (await (await internal(runId, '/context', 'GET')).json()) as Json;
    expect(ctx.instruction).toBe(`What does this show?\n\nAttached: /Chat files ${chat.id}/Pasted image.png`);
    expect(ctx.attachments).toEqual([{ nodeId: shot.id, path: `/Chat files ${chat.id}/Pasted image.png`, mediaType: 'image/png', size: 9 }]);
    const runToken = ((await (await internal(runId, '/storage-token')).json()) as Json).token as string;
    expect(claimsOf(runToken).roots[rootId]).toEqual(['list', 'read']);
    expect((await store(runToken, `/v1/nodes/${shot.id}/content`)).status).toBe(200);
    await finish(runId);

    // A reader it is shared with sees the chat file, never hidden; the share-check counts nothing for it.
    await share(chat.id, [[reese, 'view']]);
    const read = (await reese.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
    expect(read.find((message) => message.role === 'user')!.attachments).toEqual([
      { nodeId: shot.id, chatFile: { name: 'Pasted image.png', size: 9, mediaType: 'image/png' } },
    ]);
    const check = (await alex.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [sam.userId] }).expect(200)).body as Json;
    expect(check.people[0].hidden).toEqual([]);
  });

  it("refuses another chat's file as an attachment", async () => {
    const other = await newChat();
    const { rootId, token } = (await filesToken(alex, other.id).expect(200)).body as Json;
    const elsewhere = await upload(token, rootId, 'Elsewhere.png', 'x');
    const chat = await newChat();
    await filesToken(alex, chat.id).expect(200);
    await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Look', attachments: [{ nodeId: elsewhere.id }] }).expect(400);
  });

  it('keeps the workspace map and search out of a chat root', async () => {
    const chat = await newChat();
    const { rootId, token } = (await filesToken(alex, chat.id).expect(200)).body as Json;
    await upload(token, rootId, 'Roadmap secret.png', 'x');
    // A file in General with the same word, so the search does find what it should.
    const generalFile = await upload(await workspaceToken(alex), general.rootId, 'Roadmap.md', '# Roadmap');
    const map = await alex.agent.get(`/v1/workspaces/${ws}/map`).expect(200);
    expect(JSON.stringify(map.body)).not.toContain('Chat files');
    expect(JSON.stringify(map.body)).toContain('General');
    await eventually(async () => {
      const found = await alex.agent.get(`/v1/workspaces/${ws}/search?q=Roadmap`).expect(200);
      const text = JSON.stringify(found.body);
      return text.includes(generalFile.id) ? text : undefined;
    }).then((text) => expect(text).not.toContain('Roadmap secret'));
  });
});
