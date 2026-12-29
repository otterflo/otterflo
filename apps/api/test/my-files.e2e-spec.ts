// Private and From chats (contracts/product-api.md, "Private and From chats"): each person's own
// private root, named "Private" ("My files" before 2026-12-08), that only their signed-in session's token names (never "*", never
// an API key); the view of the chats' files they read; and runs that reach My files only when
// their person chooses, with what they touched hidden from a shared chat's other readers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const PRIVATE = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-/;

describe('My files and From chats (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner. */
  let alex: Person;
  /** Member. */
  let sam: Person;
  /** Admin. */
  let dana: Person;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const sessionToken = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
  const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Json;
  const store = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${storageUrl}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const upload = async (token: string, parentId: string, name: string, body: string) => {
    const res = await store(token, `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, { method: 'POST', body, headers: { 'content-type': 'text/markdown' } });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as Json).node as Json;
  };
  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body as Json;
  const share = (owner: Person, chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    owner.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const internal = (runId: string, path: string, method = 'POST') =>
    fetch(`${t.url}/internal/runs/${runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
  };
  const runToken = async (runId: string) => ((await (await internal(runId, '/storage-token')).json()) as Json).token as string;

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
  });
  afterAll(async () => {
    await t?.close();
  });

  it("names the person's own My files in their session's token, and in nobody else's", async () => {
    const first = await sessionToken(alex);
    expect(first.myFilesRootId).toMatch(PRIVATE);
    expect(claimsOf(first.token).roots).toEqual({ '*': ['list', 'read', 'write'], [first.myFilesRootId]: ['list', 'read', 'write'] });
    // Again: the same root.
    expect((await sessionToken(alex)).myFilesRootId).toBe(first.myFilesRootId);
    const notes = await upload(first.token, first.myFilesRootId, 'notes.md', '# Alex only');
    expect(notes.path).toBe('/Private/notes.md');

    // Sam's is another root with the same name; each path is its person's own.
    const samToken = await sessionToken(sam);
    expect(samToken.myFilesRootId).not.toBe(first.myFilesRootId);
    await upload(samToken.token, samToken.myFilesRootId, 'notes.md', '# Sam only');
    for (const [token, root] of [
      [first.token, first.myFilesRootId],
      [samToken.token, samToken.myFilesRootId],
    ]) {
      // By its name, and by its old one.
      for (const path of ['/Private/notes.md', '/My files/notes.md']) {
        const found = (await (await store(token, `/v1/resolve?path=${encodeURIComponent(path)}`)).json()) as Json;
        expect(found.rootId).toBe(root);
        expect(found.path).toBe('/Private/notes.md');
      }
    }

    // An admin opens every team folder, never someone's My files: not with "*", not in the tree.
    const admin = await sessionToken(dana);
    expect((await store(admin.token, `/v1/nodes/${notes.id}`)).status).toBe(404);
    const tree = (await (await store(admin.token, '/v1/tree')).json()) as Json;
    expect(tree.nodes.filter((node: Json) => node.rootId === first.myFilesRootId)).toEqual([]);

    // An API key's token doesn't name it, and says nothing of it.
    const keyed = await t.browser().post(`/v1/workspaces/${ws}/storage-token`).set('authorization', `Bearer ${alex.key}`).expect(200);
    expect(keyed.body.myFilesRootId).toBeUndefined();
    expect(Object.keys(claimsOf(keyed.body.token).roots)).toEqual(['*']);
  });

  it('keeps "Private", "My files", "From chats", "Favorites" and "Shared with you" from team names', async () => {
    for (const name of ['Private', 'PRIVATE', 'My files', 'my FILES', 'From chats', 'Favorites', 'favorites', 'Shared with you']) {
      const refused = await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name, color: 'indigo' }).expect(400);
      expect(refused.body.error.message).toBe("That name is kept for Otterflo's own folders: Private, Favorites, Shared with you, Skills and From chats.");
    }
    const team = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Design', color: 'indigo' }).expect(201)).body as Json;
    await alex.agent.patch(`/v1/workspaces/${ws}/teams/${team.id}`).send({ name: 'From Chats' }).expect(400);
    await alex.agent.patch(`/v1/workspaces/${ws}/teams/${team.id}`).send({ name: 'Shared With You' }).expect(400);
  });

  it('renames a person root from before, "My files", to "Private" at their next session token, once', async () => {
    const { myFilesRootId } = await sessionToken(sam);
    // As it was made before 2026-12-08.
    t.storage.nodes.get(myFilesRootId)!.name = 'My files';
    await t.db.query(`UPDATE person_roots SET named_private_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId]);
    const again = await sessionToken(sam);
    expect(again.myFilesRootId).toBe(myFilesRootId);
    expect(t.storage.nodes.get(myFilesRootId)!.name).toBe('Private');
    const row = (await t.db.query(`SELECT named_private_at FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [ws, sam.userId])).rows[0];
    expect(row.named_private_at).not.toBeNull();
  });

  it('keeps "My files" for everyone\'s own in a workspace whose team folder took "Private" before', async () => {
    const other = (await t.createWorkspace(alex.agent, 'Acme Old')).id;
    // A team from before the name was kept, made straight in the database and the storage service.
    const general = ((await alex.agent.get(`/v1/workspaces/${other}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    const rootId = crypto.randomUUID();
    t.storage.nodes.set(rootId, { ...t.storage.nodes.get(general.rootId)!, id: rootId, rootId, name: 'Private', versions: [] });
    await t.db.query(
      `INSERT INTO teams (id, workspace_id, name, key, color, icon, root_id, is_general) SELECT gen_random_uuid(), workspace_id, 'Private', 'PRV', color, icon, $2, false FROM teams WHERE id = $1`,
      [general.id, rootId],
    );
    const mine = (await alex.agent.post(`/v1/workspaces/${other}/storage-token`).expect(200)).body as Json;
    expect(t.storage.nodes.get(mine.myFilesRootId)!.name).toBe('My files');
    const row = (await t.db.query(`SELECT named_private_at FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [other, alex.userId])).rows[0];
    expect(row.named_private_at).toBeNull();
  });

  it("lists the chats with files a person reads, with a token that reads them and never writes, as the chats' access goes", async () => {
    const first = await newChat(alex, 'Launch plan');
    const second = await newChat(alex, 'Launch plan');
    const untitled = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body as Json;
    const empty = await newChat(alex, 'No files');
    const roots: Record<string, string> = {};
    for (const chat of [first, second, untitled]) {
      const files = (await alex.agent.post(`/v1/chats/${chat.id}/files-token`).expect(200)).body as Json;
      roots[chat.id] = files.rootId;
      await upload(files.token, files.rootId, `${chat.id.slice(0, 4)}.md`, 'x');
    }

    const mine = (await alex.agent.post(`/v1/workspaces/${ws}/from-chats-token`).expect(200)).body as Json;
    const byChat = Object.fromEntries((mine.chats as Json[]).map((chat) => [chat.chatId, chat]));
    expect(byChat[empty.id]).toBeUndefined();
    expect(byChat[first.id]).toMatchObject({ folderName: 'Launch plan', rootId: roots[first.id], inToken: true });
    expect(byChat[second.id].folderName).toBe('Launch plan (2)');
    expect(byChat[untitled.id].folderName).toBe('New chat');
    expect(claimsOf(mine.token).roots).toEqual(Object.fromEntries(Object.values(roots).map((root) => [root, ['list', 'read']])));
    const refused = await store(mine.token, `/v1/files?parentId=${roots[first.id]}&name=y.md`, { method: 'POST', body: 'y' });
    expect(refused.status).toBe(403);

    // Sam reads none of them yet; shared to view one, that one; taken off, none again.
    expect(((await sam.agent.post(`/v1/workspaces/${ws}/from-chats-token`).expect(200)).body as Json).chats).toEqual([]);
    await share(alex, first.id, [[sam, 'view']]);
    const shared = (await sam.agent.post(`/v1/workspaces/${ws}/from-chats-token`).expect(200)).body as Json;
    expect((shared.chats as Json[]).map((chat) => chat.chatId)).toEqual([first.id]);
    const listed = (await (await store(shared.token, '/v1/tree')).json()) as Json;
    expect(listed.nodes.some((node: Json) => node.rootId === roots[first.id])).toBe(true);
    await alex.agent.delete(`/v1/chats/${first.id}/members/${sam.userId}`).expect(204);
    expect(((await sam.agent.post(`/v1/workspaces/${ws}/from-chats-token`).expect(200)).body as Json).chats).toEqual([]);
  });

  it('lets a run read My files only when its person chose it, read-only, and hides what it found from the chat\'s other readers', async () => {
    const { token, myFilesRootId } = await sessionToken(alex);
    const plan = await upload(token, myFilesRootId, 'salary plan.md', '# Raises');

    // A message without My files: its run's token doesn't name it.
    const plain = await newChat(alex, 'Plain');
    const plainRun = (await alex.agent.post(`/v1/chats/${plain.id}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    expect(claimsOf(await runToken(plainRun)).roots[myFilesRootId]).toBeUndefined();
    await finish(plainRun);

    // "Use My files": named read-only, and the agent is told where.
    const chosen = (await alex.agent.post(`/v1/chats/${plain.id}/messages`).send({ content: 'Check my notes', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body
      .runId as string;
    const ctx = (await (await internal(chosen, '/context', 'GET')).json()) as Json;
    expect(ctx.instruction).toContain('/Private');
    expect(claimsOf(await runToken(chosen)).roots[myFilesRootId]).toEqual(['list', 'read']);
    await finish(chosen);

    // An API key can't let a run reach them.
    await t.browser()
      .post(`/v1/chats/${plain.id}/messages`)
      .set('authorization', `Bearer ${alex.key}`)
      .send({ content: 'Again', agent: { id: 'otterflo', myFiles: true } })
      .expect(400);

    // In a shared chat: attaching a file from My files.
    const chat = await newChat(alex, 'Raises');
    await share(alex, chat.id, [[sam, 'view'], [dana, 'view']]);
    const sent = await alex.agent
      .post(`/v1/chats/${chat.id}/messages`)
      .send({ content: 'Summarize this', agent: { id: 'otterflo' }, attachments: [{ nodeId: plan.id }] })
      .expect(201);
    expect(sent.body.attachments).toEqual([{ nodeId: plan.id, myFile: { name: 'salary plan.md', size: 8, mediaType: 'text/markdown' } }]);
    const runId = sent.body.runId as string;
    const context = (await (await internal(runId, '/context', 'GET')).json()) as Json;
    expect(context.instruction).toContain('Attached: /Private/salary plan.md');
    expect(claimsOf(await runToken(runId)).roots[myFilesRootId]).toEqual(['list', 'read']);
    await emit(runId, 'run.started', {});
    await emit(runId, 'message.completed', { text: 'Raises are 4%.' });
    await finish(runId);

    // Alex sees it all; Sam and Dana (an admin) see the file and the answer hidden, named by whose files they are.
    const forAlex = (await alex.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
    expect(forAlex.map((message) => message.content)).toEqual(['Summarize this', 'Raises are 4%.']);
    for (const reader of [sam, dana]) {
      const read = (await reader.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
      expect(read[0]!.attachments).toEqual([{ hidden: true, name: "Alex Morgan's files" }]);
      expect(read[1]).toMatchObject({ content: '', hidden: true, sources: ["Alex Morgan's files"] });
    }
    const check = (await alex.agent.post(`/v1/chats/${chat.id}/share-check`).send({ userIds: [sam.userId] }).expect(200)).body as Json;
    // The attachment, the run's start and its answer.
    expect(check.people[0].hidden).toEqual([{ rootId: myFilesRootId, name: "Alex Morgan's files", items: expect.any(Number) }]);
  });

  // Security review 2026-12-08: the run events consumer read runs without `myFiles`, so a step
  // under /Private counted as the person's team folders only, and a reader who opens those saw it.
  it('hides what a run with "Use my files" read in Private from the chat\'s other readers', async () => {
    const chat = await newChat(alex, 'Bonus plan');
    const runId = (await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'What bonus did I plan?', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body
      .runId as string;
    await emit(runId, 'run.started', {});
    await emit(runId, 'step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read bonus.md', input: { path: '/Private/bonus.md' } });
    await emit(runId, 'step.finished', { stepId: 's1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'Your plan gives a 7% bonus.' });
    await finish(runId);
    // Dana, an admin, opens every team folder, but not Alex's Private.
    await share(alex, chat.id, [[dana, 'view']]);
    const forDana = (await dana.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
    expect(forDana[1]).toMatchObject({ content: '', hidden: true, sources: ["Alex Morgan's files"] });
    // The run's events, as Dana reads them (the stream ends with the finished run): the step is hidden too.
    const stream = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${dana.key}` } });
    expect(stream.status).toBe(200);
    const text = await stream.text();
    expect(text).toMatch(/"stepId":"s1"[^\n]*"hidden":true|"hidden":true[^\n]*"stepId":"s1"/);
    expect(text).not.toContain('bonus.md');
    expect(text).not.toContain('7% bonus');
    // Alex sees it all.
    expect(((await alex.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[])[1]!.content).toBe('Your plan gives a 7% bonus.');
  });

  it('keeps My files out of the workspace map and search', async () => {
    const { token, myFilesRootId } = await sessionToken(alex);
    await upload(token, myFilesRootId, 'Roadmap secret.md', '# Roadmap secret');
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    const open = await upload(token, general.rootId, 'Roadmap.md', '# Roadmap');
    const map = await alex.agent.get(`/v1/workspaces/${ws}/map`).expect(200);
    expect(JSON.stringify(map.body)).not.toContain('My files');
    await eventually(async () => {
      const found = await alex.agent.get(`/v1/workspaces/${ws}/search?q=Roadmap`).expect(200);
      const text = JSON.stringify(found.body);
      return text.includes(open.id) ? text : undefined;
    }).then((text) => expect(text).not.toContain('Roadmap secret'));
  });

  it("saves a design's export in the person's own Private, or in a folder shared with them to edit, and nowhere else that is private", async () => {
    const mine = await sessionToken(sam);
    const folder = async (parentId: string, name: string) => {
      const res = await store(mine.token, '/v1/nodes', { method: 'POST', body: JSON.stringify({ parentId, name, kind: 'folder' }), headers: { 'content-type': 'application/json' } });
      expect(res.status, await res.clone().text()).toBe(201);
      return (await res.json()) as Json;
    };
    const newDesign = async (person: Person, path: string) =>
      (await person.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: path, name: 'Offer', template: 'social-posts' }).expect(201)).body as Json;
    const save = (person: Person, design: Json, saveTo: string) =>
      person.agent.post(`/v1/workspaces/${ws}/designs/${design.nodeId}/export`).send({ format: 'svg', artboards: [design.artboards[0].id], saveTo });
    const no = (path: string) => `No folder at ${path} that you can see.`;

    // Sam's own design, and `exports` beside it, as the app makes it on the first save.
    const pitch = await folder(mine.myFilesRootId, 'Pitch');
    await folder(pitch.id, 'exports');
    const offer = await newDesign(sam, '/Private/Pitch');
    const saved = (await save(sam, offer, '/Private/Pitch/exports').expect(201)).body.files as Json[];
    expect(saved).toEqual([{ path: '/Private/Pitch/exports/Instagram post.svg', nodeId: expect.any(String) }]);
    expect(await (await store(mine.token, `/v1/nodes/${saved[0]!.nodeId}/content`)).text()).toContain('<title>Instagram post</title>');

    // Alex owns the workspace, and Dana is an admin: Sam's design isn't there for them, and "/Private" is their own.
    const teamDesign = await newDesign(alex, '/General');
    for (const person of [alex, dana]) {
      expect((await save(person, offer, '/General').expect(404)).body.error.message).toBe('Design not found.');
      expect((await save(person, teamDesign, '/Private/Pitch/exports').expect(404)).body.error.message).toBe(no('/Private/Pitch/exports'));
    }
    // Nor for an API key, Sam's own included.
    const byKey = (design: Json, saveTo: string) =>
      t.browser().post(`/v1/workspaces/${ws}/designs/${design.nodeId}/export`).set('authorization', `Bearer ${sam.key}`).send({ format: 'svg', saveTo });
    await byKey(offer, '/General').expect(404);
    expect((await byKey(teamDesign, '/Private/Pitch/exports').expect(404)).body.error.message).toBe(no('/Private/Pitch/exports'));

    // Shared with Dana to view: she can't save there, though an admin may in every team folder. To edit: she can.
    const shareWith = async (level: 'view' | 'edit') =>
      (await sam.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: pitch.id, userId: dana.userId, level }).expect(200)).body as Json;
    await shareWith('view');
    expect((await save(dana, offer, '/Shared with you/Pitch/exports').expect(403)).body.error.message).toBe("You can't save files in /Shared with you/Pitch/exports.");
    const { id: shareId } = await shareWith('edit');
    expect((await save(dana, offer, '/Shared with you/Pitch/exports').expect(201)).body.files[0].path).toBe('/Shared with you/Pitch/exports/Instagram post 2.svg');
    expect((await save(alex, offer, '/Shared with you/Pitch/exports').expect(404)).body.error.message).toBe('Design not found.');

    // No longer shared: gone again.
    await sam.agent.delete(`/v1/workspaces/${ws}/shares/${shareId}`).expect(204);
    expect((await save(dana, offer, '/General').expect(404)).body.error.message).toBe('Design not found.');
    expect((await save(dana, teamDesign, '/Shared with you/Pitch/exports').expect(404)).body.error.message).toBe(no('/Shared with you/Pitch/exports'));
  });

  it("archives someone's My files when they leave, and gives them an empty one if they come back", async () => {
    const casey = await join(await t.signUp('Casey Carter'), 'member');
    const before = await sessionToken(casey);
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${casey.userId}`).expect(204);
    expect((await t.db.query(`SELECT 1 FROM person_roots WHERE workspace_id = $1 AND user_id = $2`, [ws, casey.userId])).rows).toEqual([]);
    await t.db.query(`DELETE FROM workspace_join_blocks WHERE workspace_id = $1 AND user_id = $2`, [ws, casey.userId]);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    const after = await sessionToken(casey);
    expect(after.myFilesRootId).toMatch(PRIVATE);
    expect(after.myFilesRootId).not.toBe(before.myFilesRootId);
  });
});
