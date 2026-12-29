// Sharing a private item with people (contracts/person-shares.md): an owner shares an item of
// their My files with members, to view or edit; it reaches exactly them (never owners and admins,
// never anyone else), at /Shared with you/<as>, and ends with a revoke, a leave, a move into a
// teamspace, a delete or someone's removal. A chat run reads it only when its person chose their
// files for it, and never writes there; task runs never reach it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };

describe('Sharing a private item with people (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner of the workspace, and the sharer. */
  let alex: Person;
  /** Member, shared with. */
  let sam: Person;
  /** Admin, never shared with. */
  let dana: Person;
  /** Member, never shared with. */
  let jordan: Person;
  /** Member, shared with, then removed. */
  let casey: Person;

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
  const folder = async (token: string, parentId: string, name: string) => {
    const res = await store(token, '/v1/nodes', { method: 'POST', body: JSON.stringify({ parentId, name, kind: 'folder' }), headers: { 'content-type': 'application/json' } });
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as Json;
  };
  const read = async (token: string, nodeId: string) => store(token, `/v1/nodes/${nodeId}/content`);
  const save = (token: string, nodeId: string, version: number, body: string) =>
    store(token, `/v1/nodes/${nodeId}/content?baseVersion=${version}`, { method: 'PUT', body, headers: { 'content-type': 'text/markdown' } });
  const shareIt = (owner: Person, nodeId: string, person: Person, level: 'view' | 'edit') => owner.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId, userId: person.userId, level });
  const withMe = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/shared-with-me`).expect(200)).body.items as Json[];
  const internal = (runId: string, path: string, method = 'POST') =>
    fetch(`${t.url}/internal/runs/${runId}${path}`, { method, headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const runToken = async (runId: string) => ((await (await internal(runId, '/storage-token')).json()) as Json).token as string;
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const finish = async (person: Person, runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await person.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    jordan = await join(await t.signUp('Jordan Carter'), 'member');
    casey = await join(await t.signUp('Casey Foster'), 'member');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('shares to view: the person reads it at /Shared with you, and nobody else reaches it, owners and admins included', async () => {
    const mine = await sessionToken(alex);
    const notes = await upload(mine.token, mine.myFilesRootId, 'Q1 pitch notes.md', '# Pitch');
    const shared = (await shareIt(alex, notes.id, sam, 'view').expect(200)).body as Json;
    expect(shared).toMatchObject({ nodeId: notes.id, userId: sam.userId, name: 'Sam Taylor', level: 'view' });

    // The owner's list: by item, by name.
    const byMe = (await alex.agent.get(`/v1/workspaces/${ws}/shares?nodeId=${notes.id}`).expect(200)).body.items as Json[];
    expect(byMe).toEqual([{ nodeId: notes.id, people: [expect.objectContaining({ userId: sam.userId, name: 'Sam Taylor', level: 'view' })] }]);

    // Sam: in Shared with you, and in their session's token, to read.
    const items = await withMe(sam);
    expect(items).toEqual([
      expect.objectContaining({
        nodeId: notes.id,
        rootId: mine.myFilesRootId,
        kind: 'file',
        name: 'Q1 pitch notes.md',
        as: 'Q1 pitch notes.md',
        path: '/Shared with you/Q1 pitch notes.md',
        level: 'view',
        sharedBy: expect.objectContaining({ userId: alex.userId, name: 'Alex Morgan' }),
      }),
    ]);
    const samToken = (await sessionToken(sam)).token as string;
    expect(claimsOf(samToken).items).toEqual([{ node: notes.id, root: mine.myFilesRootId, actions: ['list', 'read'], as: 'Q1 pitch notes.md' }]);
    expect(await (await read(samToken, notes.id)).text()).toBe('# Pitch');
    const node = (await (await store(samToken, `/v1/nodes/${notes.id}`)).json()) as Json;
    expect(node.path).toBe('/Shared with you/Q1 pitch notes.md');
    const resolved = (await (await store(samToken, `/v1/resolve?path=${encodeURIComponent('/Shared with you/Q1 pitch notes.md')}`)).json()) as Json;
    expect(resolved.id).toBe(notes.id);
    // View: no changes.
    expect((await save(samToken, notes.id, 1, '# Changed')).status).toBe(403);
    // Not the rest of Alex's My files.
    const other = await upload(mine.token, mine.myFilesRootId, 'salary.md', '# Private');
    expect((await store(samToken, `/v1/nodes/${other.id}`)).status).toBe(404);

    // An admin and another member: nothing, in their tokens or in storage.
    for (const person of [dana, jordan]) {
      const token = (await sessionToken(person)).token as string;
      expect(claimsOf(token).items).toBeUndefined();
      expect((await store(token, `/v1/nodes/${notes.id}`)).status).toBe(404);
      expect(await withMe(person)).toEqual([]);
      // And they can't share someone else's item, nor see its shares.
      await shareIt(person, notes.id, jordan.userId === person.userId ? dana : jordan, 'edit').expect(404);
      expect((await person.agent.get(`/v1/workspaces/${ws}/shares?nodeId=${notes.id}`).expect(200)).body.items).toEqual([]);
    }
    // Sam can't share it on, or revoke anyone else's share of it.
    await shareIt(sam, notes.id, jordan, 'view').expect(404);

    // An API key: no shares, no items.
    await t.browser().get(`/v1/workspaces/${ws}/shared-with-me`).set('authorization', `Bearer ${sam.key}`).expect(403);
    const keyed = await t.browser().post(`/v1/workspaces/${ws}/storage-token`).set('authorization', `Bearer ${sam.key}`).expect(200);
    expect(claimsOf(keyed.body.token).items).toBeUndefined();
  });

  it('shares a folder to edit: the person changes what is in it, never the item itself, and nothing moves out', async () => {
    const mine = await sessionToken(alex);
    const deck = await folder(mine.token, mine.myFilesRootId, 'Rate card');
    const sheet = await upload(mine.token, deck.id, 'sheet.md', 'v1');
    await shareIt(alex, deck.id, sam, 'edit').expect(200);
    const samToken = (await sessionToken(sam)).token as string;

    // Inside: edit and add.
    expect((await save(samToken, sheet.id, 1, 'v2')).status).toBe(200);
    expect(await (await read(mine.token, sheet.id)).text()).toBe('v2');
    const added = await upload(samToken, deck.id, 'notes.md', 'from Sam');
    expect(added.path).toBe('/Shared with you/Rate card/notes.md');
    // The item itself: no rename, no move, no delete.
    const rename = await store(samToken, `/v1/nodes/${deck.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Mine now' }), headers: { 'content-type': 'application/json' } });
    expect(rename.status).toBe(403);
    expect((await store(samToken, `/v1/nodes/${deck.id}`, { method: 'DELETE' })).status).toBe(403);
    // Nothing moves out of it, into Sam's own My files or elsewhere.
    const samMine = await sessionToken(sam);
    const out = await store(samToken, `/v1/nodes/${added.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ parentId: samMine.myFilesRootId }),
      headers: { 'content-type': 'application/json' },
    });
    expect(out.status).toBe(403);
    await sam.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: added.id, parentId: samMine.myFilesRootId }).expect(403);
    // A file inside can be deleted by an editor.
    expect((await store(samToken, `/v1/nodes/${added.id}`, { method: 'DELETE' })).status).toBe(204);

    // Changing the level back to view takes write away at the next token.
    await shareIt(alex, deck.id, sam, 'view').expect(200);
    const viewToken = (await sessionToken(sam)).token as string;
    expect((await save(viewToken, sheet.id, 2, 'v3')).status).toBe(403);
  });

  it('refuses a file moved out of a shared folder at the very next read, with the same live token; a rename inside keeps it', async () => {
    const mine = await sessionToken(alex);
    const shared = await folder(mine.token, mine.myFilesRootId, 'Board pack');
    const minutes = await upload(mine.token, shared.id, 'minutes.md', 'v1');
    await shareIt(alex, shared.id, sam, 'edit').expect(200);
    const live = (await sessionToken(sam)).token as string;
    expect(await (await read(live, minutes.id)).text()).toBe('v1');

    // Renamed, still inside: the same token still reads it, at its new path.
    const renamed = await store(mine.token, `/v1/nodes/${minutes.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'minutes final.md' }), headers: { 'content-type': 'application/json' } });
    expect(renamed.status).toBe(200);
    expect(await (await read(live, minutes.id)).text()).toBe('v1');
    expect(((await (await store(live, `/v1/nodes/${minutes.id}`)).json()) as Json).path).toBe('/Shared with you/Board pack/minutes final.md');

    // Moved out to elsewhere in Alex's Private: refused at once, with that same token.
    const moved = await store(mine.token, `/v1/nodes/${minutes.id}`, { method: 'PATCH', body: JSON.stringify({ parentId: mine.myFilesRootId }), headers: { 'content-type': 'application/json' } });
    expect(moved.status).toBe(200);
    expect((await read(live, minutes.id)).status).toBe(404);
    expect((await store(live, `/v1/nodes/${minutes.id}`)).status).toBe(404);
    expect((await save(live, minutes.id, 1, 'v2')).status).toBe(404);
    const resolved = await store(live, `/v1/resolve?path=${encodeURIComponent('/Shared with you/Board pack/minutes final.md')}`);
    expect(resolved.status).toBe(404);
    // The folder itself is still shared.
    expect((await store(live, `/v1/nodes/${shared.id}`)).status).toBe(200);
  });

  it('names a clash with the sharer, and leaves out an item inside another shared with the same person', async () => {
    const alexMine = await sessionToken(alex);
    const danaMine = await sessionToken(dana);
    const ours = await upload(alexMine.token, alexMine.myFilesRootId, 'Offsite plan.md', 'Alex');
    const theirs = await upload(danaMine.token, danaMine.myFilesRootId, 'Offsite plan.md', 'Dana');
    await shareIt(alex, ours.id, jordan, 'view').expect(200);
    await shareIt(dana, theirs.id, jordan, 'view').expect(200);
    const items = await withMe(jordan);
    expect(items.map((item) => [item.as, item.sharedBy.name])).toEqual([
      ['Offsite plan (Dana Brooks).md', 'Dana Brooks'],
      ['Offsite plan.md', 'Alex Morgan'],
    ]);
    const token = (await sessionToken(jordan)).token as string;
    const viaClash = (await (await store(token, `/v1/resolve?path=${encodeURIComponent('/Shared with you/Offsite plan (Dana Brooks).md')}`)).json()) as Json;
    expect(viaClash.id).toBe(theirs.id);

    // An item inside a folder already shared with Jordan: one row, the folder.
    const box = await folder(alexMine.token, alexMine.myFilesRootId, 'Box');
    const inner = await upload(alexMine.token, box.id, 'inner.md', 'x');
    await shareIt(alex, box.id, jordan, 'view').expect(200);
    await shareIt(alex, inner.id, jordan, 'edit').expect(200);
    const rows = (await withMe(jordan)).map((item) => item.nodeId);
    expect(rows).toContain(box.id);
    expect(rows).not.toContain(inner.id);
    // The higher level applies inside.
    expect((await save((await sessionToken(jordan)).token, inner.id, 1, 'y')).status).toBe(200);
  });

  it('remembers what a person kept or rewound of their own file, and of one shared with them as long as it is, and of nobody else’s', async () => {
    const mine = await sessionToken(jordan);
    const plan = await upload(mine.token, mine.myFilesRootId, 'Plan.md', '# Plan');
    const reviews = `/v1/workspaces/${ws}/file-reviews`;
    const review = (person: Person, decision: 'kept' | 'rewound') => person.agent.put(`${reviews}/${plan.id}`).send({ version: 1, decision });
    const reviewed = async (person: Person) => ((await person.agent.get(`${reviews}?nodeIds=${plan.id}`).expect(200)).body as Json[]).map((each) => each.decision);

    await review(jordan, 'kept').expect(200);
    expect(await reviewed(jordan)).toEqual(['kept']);
    // Alex owns the workspace, Dana is an admin, and Sam is a member: the file isn't there for them.
    for (const person of [alex, dana, sam]) {
      expect((await review(person, 'kept').expect(404)).body.error.message).toBe('File not found.');
      expect(await reviewed(person)).toEqual([]);
    }
    // Nor for an API key, Jordan's own included.
    await t.browser().put(`${reviews}/${plan.id}`).set('authorization', `Bearer ${jordan.key}`).send({ version: 1, decision: 'rewound' }).expect(404);
    expect(await reviewed(jordan)).toEqual(['kept']);

    // Shared with Sam: a review of his own, until it no longer is.
    const { id: shareId } = (await shareIt(jordan, plan.id, sam, 'view').expect(200)).body as Json;
    await review(sam, 'kept').expect(200);
    for (const person of [alex, dana]) await review(person, 'kept').expect(404);
    await jordan.agent.delete(`/v1/workspaces/${ws}/shares/${shareId}`).expect(204);
    await review(sam, 'rewound').expect(404);
    expect(await reviewed(sam)).toEqual(['kept']);
  });

  it('ends with a revoke, a leave, stop sharing, a move into a teamspace and a delete', async () => {
    const mine = await sessionToken(alex);
    const make = (name: string) => upload(mine.token, mine.myFilesRootId, name, name);

    // Revoke.
    const revoked = await make('revoke.md');
    const share = (await shareIt(alex, revoked.id, sam, 'view').expect(200)).body as Json;
    await jordan.agent.delete(`/v1/workspaces/${ws}/shares/${share.id}`).expect(404);
    await alex.agent.delete(`/v1/workspaces/${ws}/shares/${share.id}`).expect(204);
    expect((await withMe(sam)).map((item) => item.nodeId)).not.toContain(revoked.id);
    expect((await store((await sessionToken(sam)).token, `/v1/nodes/${revoked.id}`)).status).toBe(404);

    // Leave.
    const left = await make('leave.md');
    const leaving = (await shareIt(alex, left.id, sam, 'view').expect(200)).body as Json;
    await sam.agent.delete(`/v1/workspaces/${ws}/shares/${leaving.id}`).expect(204);
    expect((await withMe(sam)).map((item) => item.nodeId)).not.toContain(left.id);

    // Stop sharing with everyone.
    const stopped = await make('stop.md');
    await shareIt(alex, stopped.id, sam, 'view').expect(200);
    await shareIt(alex, stopped.id, jordan, 'view').expect(200);
    expect((await alex.agent.delete(`/v1/workspaces/${ws}/shares?nodeId=${stopped.id}`).expect(200)).body).toEqual({ removed: 2 });

    // Moved into a teamspace: the share ends with the ticket, and storage stops reaching it at once.
    const moved = await make('moved.md');
    await shareIt(alex, moved.id, sam, 'view').expect(200);
    const before = (await sessionToken(sam)).token as string;
    expect((await store(before, `/v1/nodes/${moved.id}`)).status).toBe(200);
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    const general = teams.find((team) => team.isGeneral)!;
    const ticket = (await alex.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId: moved.id, parentId: general.rootId }).expect(201)).body.ticket as string;
    expect(
      (await store(mine.token, `/v1/nodes/${moved.id}`, { method: 'PATCH', body: JSON.stringify({ parentId: general.rootId, moveTicket: ticket }), headers: { 'content-type': 'application/json' } }))
        .status,
    ).toBe(200);
    expect((await t.db.query(`SELECT 1 FROM person_shares WHERE node_id = $1`, [moved.id])).rowCount).toBe(0);
    // The old token's item no longer reaches it: it follows General's access now (Sam reaches General as a member).
    const viaItem = (await (await store(before, `/v1/resolve?path=${encodeURIComponent('/Shared with you/moved.md')}`)).json()) as Json;
    expect(viaItem.error?.code ?? null).toBe('not_found');

    // Deleted: it drops out, and its share goes at the next look.
    const deleted = await make('deleted.md');
    await shareIt(alex, deleted.id, sam, 'view').expect(200);
    expect((await store(mine.token, `/v1/nodes/${deleted.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await store((await sessionToken(sam)).token, `/v1/nodes/${deleted.id}`)).status).toBe(404);
    expect((await withMe(sam)).map((item) => item.nodeId)).not.toContain(deleted.id);
    expect((await t.db.query(`SELECT 1 FROM person_shares WHERE node_id = $1`, [deleted.id])).rowCount).toBe(0);
  });

  it("ends every share of someone removed from the workspace, theirs and to them", async () => {
    const mine = await sessionToken(alex);
    const caseys = await sessionToken(casey);
    const toCasey = await upload(mine.token, mine.myFilesRootId, 'to casey.md', 'x');
    const fromCasey = await upload(caseys.token, caseys.myFilesRootId, 'from casey.md', 'y');
    await shareIt(alex, toCasey.id, casey, 'view').expect(200);
    await shareIt(casey, fromCasey.id, sam, 'edit').expect(200);
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${casey.userId}`).expect((res) => expect([200, 204]).toContain(res.status));
    expect((await t.db.query(`SELECT 1 FROM person_shares WHERE owner_user_id = $1 OR user_id = $1`, [casey.userId])).rowCount).toBe(0);
    expect((await withMe(sam)).map((item) => item.nodeId)).not.toContain(fromCasey.id);
  });

  it('refuses what a share can never be', async () => {
    const mine = await sessionToken(alex);
    const file = await upload(mine.token, mine.myFilesRootId, 'checks.md', 'x');
    // My files itself, a node that isn't Alex's, yourself, someone not in the workspace, a level that isn't one.
    await shareIt(alex, mine.myFilesRootId, sam, 'view').expect(404);
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    const inGeneral = await upload(mine.token, teams.find((team) => team.isGeneral)!.rootId, 'team.md', 'x');
    await shareIt(alex, inGeneral.id, sam, 'view').expect(404);
    await alex.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: file.id, userId: alex.userId, level: 'view' }).expect(400);
    const stranger = await t.signUp('Riley Hayes');
    await alex.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: file.id, userId: stranger.userId, level: 'view' }).expect(400);
    await alex.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: file.id, userId: sam.userId, level: 'own' }).expect(400);
    // Signed in only.
    await t.browser().put(`/v1/workspaces/${ws}/shares`).set('authorization', `Bearer ${alex.key}`).send({ nodeId: file.id, userId: sam.userId, level: 'view' }).expect(403);
    // "Shared with you" is kept from team names.
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Shared with You', color: 'indigo' }).expect(400);
  });

  // Security review 2026-12-08: what a run read at /Shared with you stays hidden from the chat's
  // other readers even when the share ended while the run went on, and another sharer's share is
  // still there (its owner's files would otherwise be the only place the step counts).
  it("hides a step under /Shared with you from the chat's other readers after its share ended mid-run", async () => {
    const alexFiles = await sessionToken(alex);
    const plan = await upload(alexFiles.token, alexFiles.myFilesRootId, 'lake weekend.md', '# Offsite at the lake');
    await shareIt(alex, plan.id, sam, 'view').expect(200);
    const jordanFiles = await sessionToken(jordan);
    const notes = await upload(jordanFiles.token, jordanFiles.myFilesRootId, 'jordan reading list.md', '# Notes');
    await shareIt(jordan, notes.id, sam, 'view').expect(200);
    const samsRoot = (await sessionToken(sam)).myFilesRootId as string;

    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Offsite' }).expect(201)).body as Json;
    await sam.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: jordan.userId, access: 'view' }] }).expect(200);
    const runId = (await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Read the offsite plan', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body
      .runId as string;
    await emit(runId, 'run.started', {});
    // Alex stops sharing while the run goes on; its token still reads the plan for a few minutes.
    const shareId = (await withMe(sam)).find((item) => item.nodeId === plan.id)!.shareId as string;
    await alex.agent.delete(`/v1/workspaces/${ws}/shares/${shareId}`).expect(204);
    await emit(runId, 'step.started', { stepId: 'r1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read lake weekend.md', input: { path: '/Shared with you/lake weekend.md' } });
    await emit(runId, 'step.finished', { stepId: 'r1', status: 'done' });
    await emit(runId, 'message.completed', { text: 'The offsite is at the lake.' });
    await finish(sam, runId);
    const roots = (await t.db.query(`SELECT roots FROM run_roots WHERE run_id = $1 AND ref = 'r1'`, [runId])).rows[0] as Json;
    expect(roots.roots).toContain(samsRoot);
    // Jordan opens her own files, whose share is still there, but not Sam's: the answer is hidden from her.
    const forJordan = (await jordan.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
    expect(forJordan.find((message) => message.role === 'assistant')).toMatchObject({ content: '', hidden: true });
  });

  // Security review 2026-12-08: only "not there" ends a share. A 401 (a signing key the storage
  // service hasn't fetched yet) used to delete every share it looked up.
  it("keeps the shares when the storage service refuses a lookup for a reason that says nothing about the item", async () => {
    const mine = await sessionToken(alex);
    const doc = await upload(mine.token, mine.myFilesRootId, 'key rotation notes.md', '# Notes');
    await shareIt(alex, doc.id, sam, 'view').expect(200);
    const storage = t.storage as unknown as { route: (method: string, url: URL, ...rest: unknown[]) => Promise<unknown> };
    const route = storage.route.bind(t.storage);
    storage.route = async (method, url, ...rest) =>
      method === 'GET' && url.pathname === `/v1/nodes/${doc.id}` ? [401, { error: { code: 'unauthorized', message: 'Unknown signing key' } }] : route(method, url, ...rest);
    try {
      await withMe(sam);
      await alex.agent.get(`/v1/workspaces/${ws}/shares?nodeId=${doc.id}`).expect(200);
    } finally {
      storage.route = route;
    }
    expect((await t.db.query(`SELECT 1 FROM person_shares WHERE node_id = $1`, [doc.id])).rowCount).toBe(1);
    expect((await withMe(sam)).some((item) => item.nodeId === doc.id)).toBe(true);
  });

  it("lets a chat run read what is shared with its person only when they chose their files, read only; a task run never", async () => {
    const mine = await sessionToken(alex);
    const brief = await upload(mine.token, mine.myFilesRootId, 'run brief.md', '# For Sam');
    await shareIt(alex, brief.id, sam, 'edit').expect(200);
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Runs' }).expect(201)).body as Json;

    const plain = (await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    expect(claimsOf(await runToken(plain)).items).toBeUndefined();
    await finish(sam, plain);

    const chosen = (await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Read the brief', agent: { id: 'otterflo', myFiles: true } }).expect(201)).body
      .runId as string;
    const items = claimsOf(await runToken(chosen)).items as Json[];
    expect(items).toEqual(expect.arrayContaining([{ node: brief.id, root: mine.myFilesRootId, actions: ['list', 'read'], as: 'run brief.md' }]));
    const ctx = (await (await internal(chosen, '/context', 'GET')).json()) as Json;
    expect(ctx.instruction).toContain('/Shared with you');
    await finish(sam, chosen);
  });
});
