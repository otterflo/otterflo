// Requesting access to a chat (contracts/chat-sharing.md, "Requesting access"): the 403 that
// offers it, asking, approving (never more than asked), denying, withdrawing, expiry, the rate
// limits, who may answer (the creator, or owners and admins once the creator has left), and the
// Inbox's access_request and access_denied items (contracts/product-api.md, "Inbox").
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;

describe('requesting access to a chat (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Finance. */
  let reese: Person;
  /** Admin. */
  let dana: Person;
  /** A member who starts a chat, then is removed from the workspace. */
  let logan: Person;
  /** In another workspace. */
  let peyton: Person;
  let generalRoot: string;
  let financeRoot: string;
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
  const newChat = async (by: Person, title: string) => (await by.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body as Json;
  const ask = (person: Person, chatId: string, body: Json) => person.agent.post(`/v1/chats/${chatId}/access-requests`).send(body);
  const approve = (person: Person, chatId: string, requestId: string, body: Json = {}) =>
    person.agent.post(`/v1/chats/${chatId}/access-requests/${requestId}/approve`).send(body);
  const deny = (person: Person, chatId: string, requestId: string, body: Json = {}) => person.agent.post(`/v1/chats/${chatId}/access-requests/${requestId}/deny`).send(body);
  const withdraw = (person: Person, chatId: string, requestId: string) => person.agent.delete(`/v1/chats/${chatId}/access-requests/${requestId}`);
  const inbox = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/access-requests${query}`).expect(200)).body as Json[];
  const details = async (person: Person, chatId: string) => (await person.agent.get(`/v1/chats/${chatId}`).expect(403)).body.error.details as Json;
  const withKey = (person: Person) => ({
    post: (path: string, body: Json) => t.browser().post(path).set('authorization', `Bearer ${person.key}`).send(body),
    delete: (path: string) => t.browser().delete(path).set('authorization', `Bearer ${person.key}`),
  });

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Northwind')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    dana = await join(await t.signUp('Dana Hunt'), 'admin');
    logan = await join(await t.signUp('Logan Ward'), 'member');
    const outsider = await t.signUp('Peyton Mills');
    await t.createWorkspace(outsider.agent, 'Elsewhere');
    peyton = { ...outsider, key: '' };
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    generalRoot = teams.find((team) => team.isGeneral)!.rootId;
    const finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    financeRoot = finance.rootId;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: reese.userId }).expect(204);
    planNode = (await storage(alex, `/v1/files?parentId=${generalRoot}&name=plan.md`, '# Plan')).id;
    q4Node = (await storage(alex, `/v1/files?parentId=${financeRoot}&name=q4.md`, 'Revenue: 12')).id;
  });
  // Each test starts with the rate limits' windows empty: earlier requests are moved back two days.
  beforeEach(async () => {
    await t.db.query(`UPDATE chat_access_requests SET created_at = created_at - interval '2 days'`);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('asks, approves, and lets the requester read with hidden parts as theirs', async () => {
    const chat = await newChat(alex, 'Q4 review');
    await alex.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Have a look', attachments: [{ nodeId: planNode }, { nodeId: q4Node }] }).expect(201);

    // The 403 offers a request.
    expect(await details(sam, chat.id)).toEqual({ creator: { userId: alex.userId, name: 'Alex Morgan' }, askFrom: 'creator', canRequestAccess: true, request: null });

    const asked = await ask(sam, chat.id, { access: 'view', note: '  Picking up the quarterly numbers.  ' }).expect(201);
    const request = asked.body as Json;
    expect(request).toMatchObject({
      chatId: chat.id,
      requester: { userId: sam.userId, name: 'Sam Taylor' },
      access: 'view',
      note: 'Picking up the quarterly numbers.',
      status: 'open',
      answeredBy: null,
      answeredAt: null,
      grantedAccess: null,
      answerNote: null,
    });
    const ttl = new Date(request.expiresAt).getTime() - new Date(request.createdAt).getTime();
    expect(Math.abs(ttl - 7 * 24 * 60 * 60 * 1000)).toBeLessThan(5_000);

    // The 403 now shows the open request, and offers no other.
    const pending = await details(sam, chat.id);
    expect(pending).toMatchObject({ canRequestAccess: false, request: { id: request.id, status: 'open', access: 'view' } });
    expect(JSON.stringify(pending)).not.toContain('Q4 review');

    // The creator's Inbox has it, with the chat's title; nobody else's does.
    const items = await inbox(alex, '?status=open');
    expect(items).toEqual([
      { kind: 'access_request', request: expect.objectContaining({ id: request.id }), chat: { id: chat.id, title: 'Q4 review', creator: { userId: alex.userId, name: 'Alex Morgan' } }, handledAt: null },
    ]);
    for (const person of [sam, reese, dana]) expect((await inbox(person)).some((item) => item.request.id === request.id)).toBe(false);

    // Approving gives the access asked for.
    const approved = await approve(alex, chat.id, request.id).expect(200);
    expect(approved.body).toMatchObject({ id: request.id, status: 'approved', grantedAccess: 'view', answeredBy: { userId: alex.userId, name: 'Alex Morgan' } });
    expect(approved.body.answeredAt).toBeTruthy();
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body).toMatchObject({ access: 'view' });
    const members = (await alex.agent.get(`/v1/chats/${chat.id}/members`).expect(200)).body as Json;
    expect(members.members).toEqual([expect.objectContaining({ userId: sam.userId, access: 'view', addedBy: { userId: alex.userId, name: 'Alex Morgan' } })]);

    // Hidden parts are Sam's: General shows, Finance stays hidden.
    const messages = (await sam.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[];
    expect(messages[0]!.attachments).toEqual([{ nodeId: planNode }, { hidden: true, name: 'Finance' }]);

    // It left the creator's Needs you for Handled.
    expect((await inbox(alex, '?status=open')).some((item) => item.request.id === request.id)).toBe(false);
    const handled = (await inbox(alex, '?status=handled')).find((item) => item.request.id === request.id)!;
    expect(handled).toMatchObject({ kind: 'access_request', request: { status: 'approved' } });
    expect(handled.handledAt).toBeTruthy();

    // A viewer who posts is offered reply access.
    const post = await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'hi' }).expect(403);
    expect(post.body.error.message).toBe('You can read this chat, not reply in it. Ask its creator for reply access.');
    expect(post.body.error.details).toEqual({ creator: { userId: alex.userId, name: 'Alex Morgan' }, askFrom: 'creator', canRequestAccess: true, request: null });
    // A view member can't ask for view again, and the creator can't ask at all.
    expect((await ask(sam, chat.id, { access: 'view' }).expect(400)).body.error.message).toBe('You can read this chat already. Ask for reply access to post in it.');
    await ask(alex, chat.id, { access: 'reply' }).expect(400);

    // Asking for reply, approved, lets them post.
    const more = (await ask(sam, chat.id, { access: 'reply' }).expect(201)).body as Json;
    await approve(alex, chat.id, more.id).expect(200);
    await sam.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Thanks' }).expect(201);
    expect((await ask(sam, chat.id, { access: 'reply' }).expect(400)).body.error.message).toBe('You can read and reply in this chat already.');
  });

  it('denies, and tells the requester in their Inbox until they mark it done', async () => {
    const chat = await newChat(alex, 'Payroll');
    const request = (await ask(reese, chat.id, { access: 'reply' }).expect(201)).body as Json;
    const denied = await deny(alex, chat.id, request.id, { note: 'This one has payroll in it.' }).expect(200);
    expect(denied.body).toMatchObject({ status: 'denied', answerNote: 'This one has payroll in it.', grantedAccess: null, answeredBy: { userId: alex.userId } });

    // Still no access, and they may ask again.
    expect(await details(reese, chat.id)).toMatchObject({ canRequestAccess: true, request: null });

    const notice = (await inbox(reese, '?status=open')).find((item) => item.request.id === request.id)!;
    expect(notice).toEqual({
      kind: 'access_denied',
      request: expect.objectContaining({ id: request.id, status: 'denied', answerNote: 'This one has payroll in it.' }),
      // Reese can't read the chat, so its title isn't shown.
      chat: { id: chat.id, title: null, creator: { userId: alex.userId, name: 'Alex Morgan' } },
      handledAt: null,
    });
    // The creator sees what she answered under Handled.
    expect((await inbox(alex, '?status=handled')).find((item) => item.request.id === request.id)).toMatchObject({ kind: 'access_request', request: { status: 'denied' } });

    // Marking done: only their own denials.
    await reese.agent.post(`/v1/workspaces/${ws}/inbox/access-requests/done`).send({}).expect(400);
    expect((await sam.agent.post(`/v1/workspaces/${ws}/inbox/access-requests/done`).send({ requestIds: [request.id] }).expect(200)).body).toEqual({ requestIds: [] });
    expect((await reese.agent.post(`/v1/workspaces/${ws}/inbox/access-requests/done`).send({ all: true }).expect(200)).body).toEqual({ requestIds: [request.id] });
    expect((await inbox(reese, '?status=open')).some((item) => item.request.id === request.id)).toBe(false);
    const done = (await inbox(reese, '?status=handled')).find((item) => item.request.id === request.id)!;
    expect(done.kind).toBe('access_denied');
    expect(done.handledAt).toBeTruthy();

    // An answered request can't be answered again or withdrawn.
    expect((await approve(alex, chat.id, request.id).expect(409)).body.error.details).toEqual({ status: 'denied' });
    await withdraw(reese, chat.id, request.id).expect(409);
  });

  it('keeps one open request per person per chat', async () => {
    const chat = await newChat(alex, 'Roadmap');
    const first = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    const again = await ask(sam, chat.id, { access: 'reply' }).expect(409);
    expect(again.body.error.code).toBe('conflict');
    expect(again.body.error.details.request).toMatchObject({ id: first.id, access: 'view', status: 'open' });
    // Two at once: still one.
    const other = await newChat(alex, 'Roadmap 2');
    const both = await Promise.all([ask(reese, other.id, { access: 'view' }), ask(reese, other.id, { access: 'view' })]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM chat_access_requests WHERE chat_id = $1 AND status = 'open'`, [other.id]);
    expect(rows[0].n).toBe(1);
  });

  it("refuses people outside the workspace, API keys, and notes that aren't plain text", async () => {
    const chat = await newChat(alex, 'Hiring');
    await ask(peyton, chat.id, { access: 'view' }).expect(404);
    await ask(sam, randomUUID(), { access: 'view' }).expect(404);
    expect((await withKey(sam).post(`/v1/chats/${chat.id}/access-requests`, { access: 'view' }).expect(403)).body.error.message).toBe(
      'Ask for access to a chat signed in, not with an API key.',
    );
    // An API key's 403 doesn't offer a request.
    expect((await t.browser().get(`/v1/chats/${chat.id}`).set('authorization', `Bearer ${sam.key}`).expect(403)).body.error.details).toMatchObject({
      canRequestAccess: false,
    });
    await ask(sam, chat.id, { access: 'view', note: 'line one\nline two' }).expect(400);
    await ask(sam, chat.id, { access: 'view', note: 'flip ‮it' }).expect(400);
    await ask(sam, chat.id, { access: 'view', note: 'x'.repeat(281) }).expect(400);
    await ask(sam, chat.id, { access: 'admin' }).expect(400);
    // Nothing was made.
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM chat_access_requests WHERE chat_id = $1`, [chat.id]);
    expect(rows[0].n).toBe(0);
    // An empty note is stored as null.
    expect((await ask(sam, chat.id, { access: 'view', note: '   ' }).expect(201)).body.note).toBeNull();
  });

  it('lets only the creator answer while they are in the workspace', async () => {
    const chat = await newChat(alex, 'Pricing');
    const request = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    // Not the requester, another member, an admin, or someone outside.
    expect((await approve(sam, chat.id, request.id).expect(403)).body.error.message).toBe("You can't answer your own request.");
    expect((await approve(reese, chat.id, request.id).expect(403)).body.error.message).toBe("Only the chat's creator can answer this request.");
    await approve(dana, chat.id, request.id).expect(403);
    await deny(dana, chat.id, request.id).expect(403);
    await approve(peyton, chat.id, request.id).expect(404);
    // Not with the creator's API key, and not on another chat's path.
    await withKey(alex).post(`/v1/chats/${chat.id}/access-requests/${request.id}/approve`, {}).expect(403);
    const elsewhere = await newChat(alex, 'Elsewhere');
    await approve(alex, elsewhere.id, request.id).expect(404);
    await approve(alex, chat.id, randomUUID()).expect(404);
    await approve(alex, chat.id, 'not-an-id').expect(404);
    // A member it is shared with can't answer either.
    await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: reese.userId, access: 'reply' }] }).expect(200);
    await approve(reese, chat.id, request.id).expect(403);
    expect((await approve(alex, chat.id, request.id).expect(200)).body.status).toBe('approved');
  });

  it('goes to owners and admins once the creator has left, never to the requester', async () => {
    const chat = await newChat(logan, 'Vendor shortlist');
    await logan.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Shortlist', attachments: [{ nodeId: planNode }] }).expect(201);
    const before = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    expect((await inbox(logan, '?status=open')).map((item) => item.request.id)).toEqual([before.id]);
    expect((await inbox(dana, '?status=open')).some((item) => item.request.id === before.id)).toBe(false);

    // Logan is removed from the workspace: his chat stays, and its requests move to the owners and admins.
    await alex.agent.delete(`/v1/workspaces/${ws}/members/${logan.userId}`).expect(204);
    const forbidden = await reese.agent.get(`/v1/chats/${chat.id}`).expect(403);
    expect(forbidden.body.error.message).toBe('Logan Ward started this chat and has left the workspace. Ask an owner or admin for access.');
    expect(forbidden.body.error.details).toEqual({ creator: { userId: logan.userId, name: 'Logan Ward' }, askFrom: 'admins', canRequestAccess: true, request: null });

    for (const person of [dana, alex]) {
      const item = (await inbox(person, '?status=open')).find((entry) => entry.request.id === before.id)!;
      // They can't read the chat, so no title.
      expect(item).toMatchObject({ kind: 'access_request', chat: { id: chat.id, title: null, creator: { userId: logan.userId, name: 'Logan Ward' } } });
    }
    expect((await inbox(reese)).some((item) => item.request.id === before.id)).toBe(false);
    expect((await approve(reese, chat.id, before.id).expect(403)).body.error.message).toBe('Only owners and admins can answer this request.');

    // An admin who asks for herself needs another owner or admin.
    const own = (await ask(dana, chat.id, { access: 'view' }).expect(201)).body as Json;
    expect((await inbox(dana, '?status=open')).some((item) => item.request.id === own.id)).toBe(false);
    expect((await approve(dana, chat.id, own.id).expect(403)).body.error.message).toBe("You can't answer your own request.");
    expect((await inbox(alex, '?status=open')).some((item) => item.request.id === own.id)).toBe(true);
    await deny(alex, chat.id, own.id).expect(200);
    await dana.agent.get(`/v1/chats/${chat.id}`).expect(403);

    // The admin approves Sam's; it is gone from the other's Needs you, and Sam reads.
    expect((await approve(dana, chat.id, before.id).expect(200)).body).toMatchObject({ status: 'approved', grantedAccess: 'view', answeredBy: { userId: dana.userId } });
    expect((await inbox(alex, '?status=open')).some((item) => item.request.id === before.id)).toBe(false);
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body).toMatchObject({ access: 'view', title: 'Vendor shortlist' });
    expect(((await sam.agent.get(`/v1/chats/${chat.id}/messages`).expect(200)).body as Json[])[0]!.attachments).toEqual([{ nodeId: planNode }]);
    // Approving gave Dana nothing herself.
    await dana.agent.get(`/v1/chats/${chat.id}`).expect(403);
  });

  it("approves at the access asked for or lower, never more, and never lowers what they have", async () => {
    const chat = await newChat(alex, 'Budget');
    const viewOnly = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    const tooMuch = await approve(alex, chat.id, viewOnly.id, { access: 'reply' }).expect(400);
    expect(tooMuch.body.error.message).toBe('They asked to view: an approval can give that or less, not reply.');
    // Nothing changed: still open, still no access.
    expect(await details(sam, chat.id)).toMatchObject({ request: { id: viewOnly.id, status: 'open' } });
    await approve(alex, chat.id, viewOnly.id, { access: 'view' }).expect(200);
    expect((await sam.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.access).toBe('view');

    // A reply request can be approved as view.
    const replyAsked = (await ask(reese, chat.id, { access: 'reply' }).expect(201)).body as Json;
    expect((await approve(alex, chat.id, replyAsked.id, { access: 'view' }).expect(200)).body).toMatchObject({ access: 'reply', grantedAccess: 'view' });
    expect((await reese.agent.get(`/v1/chats/${chat.id}`).expect(200)).body.access).toBe('view');

    // Shared with reply meanwhile: approving view leaves reply.
    const other = await newChat(alex, 'Budget 2');
    const pending = (await ask(sam, other.id, { access: 'reply' }).expect(201)).body as Json;
    await t.db.query(`INSERT INTO chat_members (chat_id, user_id, workspace_id, access, added_by) VALUES ($1, $2, $3, 'reply', $4)`, [other.id, sam.userId, ws, alex.userId]);
    await approve(alex, other.id, pending.id, { access: 'view' }).expect(200);
    expect((await sam.agent.get(`/v1/chats/${other.id}`).expect(200)).body.access).toBe('reply');
  });

  it('settles a request when the creator shares the chat with that access', async () => {
    const chat = await newChat(alex, 'Launch');
    const request = (await ask(sam, chat.id, { access: 'reply' }).expect(201)).body as Json;
    // Less than asked: still open.
    await alex.agent.put(`/v1/chats/${chat.id}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    expect((await approve(alex, chat.id, request.id).expect(200)).body).toMatchObject({ status: 'approved', grantedAccess: 'reply' });

    const another = await newChat(alex, 'Launch 2');
    const asked = (await ask(reese, another.id, { access: 'view' }).expect(201)).body as Json;
    await alex.agent.put(`/v1/chats/${another.id}/members`).send({ people: [{ userId: reese.userId, access: 'reply' }] }).expect(200);
    const { rows } = await t.db.query(`SELECT status, granted_access, answered_by FROM chat_access_requests WHERE id = $1`, [asked.id]);
    expect(rows[0]).toEqual({ status: 'approved', granted_access: 'view', answered_by: alex.userId });
  });

  it('withdraws, and expires after its time', async () => {
    const chat = await newChat(alex, 'Offsite');
    const request = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    expect((await withdraw(reese, chat.id, request.id).expect(403)).body.error.message).toBe('Only the person who asked can withdraw a request.');
    await withKey(sam).delete(`/v1/chats/${chat.id}/access-requests/${request.id}`).expect(403);
    await withdraw(sam, chat.id, request.id).expect(204);
    await withdraw(sam, chat.id, request.id).expect(204);
    expect((await approve(alex, chat.id, request.id).expect(409)).body.error.details).toEqual({ status: 'withdrawn' });
    expect((await inbox(alex)).some((item) => item.request.id === request.id)).toBe(false);
    expect(await details(sam, chat.id)).toMatchObject({ canRequestAccess: true, request: null });

    // Past its time it is expired: not shown, not answerable, and a new one can be made.
    const next = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    await t.db.query(`UPDATE chat_access_requests SET expires_at = now() - interval '1 second' WHERE id = $1`, [next.id]);
    expect(await details(sam, chat.id)).toMatchObject({ canRequestAccess: true, request: null });
    expect((await inbox(alex, '?status=open')).some((item) => item.request.id === next.id)).toBe(false);
    expect((await approve(alex, chat.id, next.id).expect(409)).body.error.details).toEqual({ status: 'expired' });
    await withdraw(sam, chat.id, next.id).expect(409);
    const third = (await ask(sam, chat.id, { access: 'view' }).expect(201)).body as Json;
    const { rows } = await t.db.query(`SELECT id, status FROM chat_access_requests WHERE chat_id = $1 ORDER BY created_at`, [chat.id]);
    expect(rows).toEqual([
      { id: request.id, status: 'withdrawn' },
      { id: next.id, status: 'expired' },
      { id: third.id, status: 'open' },
    ]);
  });

  it('rate-limits requests: 3 a day for one chat, 10 an hour across chats', async () => {
    const chat = await newChat(alex, 'Rate limits');
    // The third request on this chat today (the first two withdrawn) is the last one allowed.
    for (let i = 0; i < 3; i += 1) {
      const request = (await ask(reese, chat.id, { access: 'view' }).expect(201)).body as Json;
      await withdraw(reese, chat.id, request.id).expect(204);
    }
    const limited = await ask(reese, chat.id, { access: 'view' }).expect(429);
    expect(limited.body.error).toEqual({ code: 'rate_limited', message: 'You have asked for access to this chat 3 times today. Try again tomorrow.' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(23 * 60 * 60);

    // Across chats: requests made this hour count, wherever they were.
    const fresh = await join(await t.signUp('Dakota Webb'), 'member');
    const chats = await Promise.all(Array.from({ length: 11 }, (_, i) => newChat(alex, `Chat ${i}`)));
    for (const each of chats.slice(0, 10)) await ask(fresh, each.id, { access: 'view' }).expect(201);
    const over = await ask(fresh, chats[10]!.id, { access: 'view' }).expect(429);
    expect(over.body.error.message).toBe('You have asked for access to chats 10 times this hour. Try again later.');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(55 * 60);
  });

  it('drops a request when its requester leaves the workspace', async () => {
    const chat = await newChat(alex, 'Leaving');
    const leaver = await join(await t.signUp('Harper Hill'), 'member');
    const request = (await ask(leaver, chat.id, { access: 'view' }).expect(201)).body as Json;
    await leaver.agent.delete(`/v1/workspaces/${ws}/members/${leaver.userId}`).expect(204);
    expect((await inbox(alex)).some((item) => item.request.id === request.id)).toBe(false);
    await approve(alex, chat.id, request.id).expect(404);
  });
});
