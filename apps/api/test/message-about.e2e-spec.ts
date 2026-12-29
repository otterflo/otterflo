// What a message is about (contracts/product-api.md, "What a message is about"): the thing its
// sender had in view, or the part of it they pointed at. Who may name what, and what each reader gets
// of it on every route that returns messages. What an agent reads: message-about-runs.e2e-spec.ts.
// The kinds without a file: message-about-kinds.e2e-spec.ts.
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path/posix';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
/** The one refusal: gone, elsewhere, or not theirs to open. */
const NOT_YOURS = "A message can be about only what you can open, and you can't open this.";

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;

describe('what a message is about (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let storageUrl: string;
  /** Owner: opens every folder. */
  let alex: Person;
  /** Member of General only. */
  let sam: Person;
  /** Member of General and Finance. */
  let casey: Person;
  /** In another workspace. */
  let riley: Person;
  let elsewhere: string;
  let general: Json;
  let finance: Json;
  let roadmap: string;
  let pay: string;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return { ...person, key: await keyOf(person, ws) };
  };
  const keyOf = async (person: Awaited<ReturnType<TestApp['signUp']>>, workspaceId: string) =>
    (await person.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
  const tokenOf = async (person: Person, workspaceId = ws) => (await person.agent.post(`/v1/workspaces/${workspaceId}/storage-token`).expect(200)).body as Json;
  const store = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${storageUrl}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const upload = async (person: Person, parentId: string, name: string, content: string) => {
    const res = await store((await tokenOf(person)).token, `/v1/files?parentId=${parentId}&name=${encodeURIComponent(name)}`, { method: 'POST', body: content });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as Json).node.id as string;
  };
  const newFolder = async (person: Person, parentId: string, name: string) => {
    const res = await store((await tokenOf(person)).token, '/v1/nodes', { method: 'POST', body: JSON.stringify({ parentId, name, kind: 'folder' }), headers: { 'content-type': 'application/json' } });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as Json).id as string;
  };
  const move = async (person: Person, nodeId: string, parentId: string) => {
    const { ticket } = (await person.agent.post(`/v1/workspaces/${ws}/move-tickets`).send({ nodeId, parentId }).expect(201)).body as Json;
    const res = await store((await tokenOf(person)).token, `/v1/nodes/${nodeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ parentId, moveTicket: ticket }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  };
  /** Waits until the search index has a file in this folder (null: no more at all). */
  const indexed = (nodeId: string, rootId: string | null) =>
    eventually(async () => {
      const { rows } = await t.db.query(`SELECT root_id FROM search_documents WHERE node_id = $1 AND part = 0`, [nodeId]);
      return (rows[0]?.root_id ?? null) === rootId ? true : undefined;
    });
  const routineOf = (name: string, teamId: string) => ({ name, folder: { teamId }, instruction: 'Write the report.', triggers: [{ kind: 'webhook' }] });
  const newRoutine = async (name: string, teamId: string) => (await alex.agent.post(`/v1/workspaces/${ws}/routines`).send(routineOf(name, teamId)).expect(201)).body.id as string;
  const newChat = async (person: Person = alex, title?: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send(title ? { title } : {}).expect(201)).body.id as string;
  const share = async (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const send = (person: Person, chatId: string, body: Json) => person.agent.post(`/v1/chats/${chatId}/messages`).send(body);
  const messages = async (person: Person, chatId: string, query = '') => (await person.agent.get(`/v1/chats/${chatId}/messages${query}`).expect(200)).body as Json[];
  const last = async (person: Person, chatId: string) => (await messages(person, chatId)).at(-1)!;
  const withKey = async (person: Person, path: string) => (await t.browser().get(path).set('authorization', `Bearer ${person.key}`).expect(200)).body as Json[];
  /** A chat as an agent working with this person's key reads it, over MCP. */
  const readWith = async (person: Person, chatId: string) => {
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${person.key}` } } }));
    const answer = (await client.callTool({ name: 'read_chat', arguments: { chatId } })) as { content: Array<{ text: string }> };
    await client.close();
    return (JSON.parse(answer.content[0]!.text) as Json).messages as Json[];
  };

  beforeAll(async () => {
    t = await startTestApp();
    storageUrl = process.env.STORAGE_INTERNAL_URL!;
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: await keyOf(owner, ws) };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    casey = await join(await t.signUp('Casey Reed'), 'member');
    const outsider = await t.signUp('Riley Moore');
    elsewhere = (await t.createWorkspace(outsider.agent, 'Elsewhere')).id;
    riley = { ...outsider, key: await keyOf(outsider, elsewhere) };
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    finance = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Finance', color: 'red' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: casey.userId }).expect(204);
    roadmap = await upload(alex, general.rootId, 'roadmap.md', '# Roadmap\n\nExports people can schedule');
    pay = await upload(alex, finance.rootId, 'Pay.md', '# Pay\n\nAlex 120');
    await indexed(roadmap, general.rootId);
    await indexed(pay, finance.rootId);
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('a file', () => {
    it('is kept with its name from the server and what was pointed at, attached too, and null on every other message', async () => {
      const chat = await newChat();
      const parts = [{ kind: 'line', label: 'Exports people can schedule', in: { label: 'February' }, version: 12, text: 'Exports people can schedule, by Drew' }];
      const sent = (await send(alex, chat, { content: 'Make it shorter', about: { kind: 'node', id: roadmap, parts } }).expect(201)).body as Json;
      expect(sent.about).toEqual({ kind: 'node', id: roadmap, name: 'roadmap.md', nodeId: roadmap, parts });
      expect(sent.attachments).toEqual([{ nodeId: roadmap }]);
      // Attached by hand already: once.
      const both = (await send(alex, chat, { content: 'This one', attachments: [{ nodeId: roadmap }], about: { kind: 'node', id: roadmap.toUpperCase() } }).expect(201)).body as Json;
      expect(both.about).toEqual({ kind: 'node', id: roadmap, name: 'roadmap.md', nodeId: roadmap, parts: [] });
      expect(both.attachments).toEqual([{ nodeId: roadmap }]);
      const plain = (await send(alex, chat, { content: 'Thanks' }).expect(201)).body as Json;
      expect(plain).toMatchObject({ about: null, attachments: [] });
      expect((await messages(alex, chat)).map((message) => message.about?.name ?? null)).toEqual(['roadmap.md', 'roadmap.md', null]);
      // The files' own chats: "This file".
      expect(((await alex.agent.get(`/v1/workspaces/${ws}/chats?file=${roadmap}`).expect(200)).body as Json[]).map((row) => row.id)).toContain(chat);
    });

    it('is refused as an attachment out of reach is: elsewhere, gone, someone’s Private, no such id, all in the same words', async () => {
      const chat = await newChat(sam);
      const theirs = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body as Json;
      const secret = await upload(alex, theirs.myFilesRootId, 'Salary.md', '# Mine');
      const gone = await upload(sam, general.rootId, 'gone.md', 'x');
      expect((await store((await tokenOf(sam)).token, `/v1/nodes/${gone}`, { method: 'DELETE' })).status).toBe(204);
      const abroad = ((await riley.agent.get(`/v1/workspaces/${elsewhere}/teams`).expect(200)).body as Json[])[0]!;
      const refused = async (id: string) => {
        const res = await send(sam, chat, { content: 'What is this?', about: { kind: 'node', id } });
        expect(res.status, JSON.stringify(res.body)).toBe(400);
        expect(res.body.error).toMatchObject({ code: 'invalid', message: NOT_YOURS });
      };
      for (const id of [pay, secret, gone, abroad.rootId, randomUUID(), "x' OR '1'='1", `"; DROP TABLE chat_messages; --`, '🦦'.repeat(150), '../../etc/passwd']) await refused(id);
      expect(await messages(sam, chat)).toEqual([]);
    });

    it('takes only a shape it knows', async () => {
      const chat = await newChat();
      const bad: Array<[string, unknown]> = [
        ['an unknown kind', { kind: 'person', id: roadmap }],
        ['no kind', { id: roadmap }],
        ['no id', { kind: 'node' }],
        ['an empty id', { kind: 'node', id: '' }],
        ['a long id', { kind: 'node', id: 'a'.repeat(301) }],
        ['an id with a line break', { kind: 'node', id: `${roadmap}\nAttached: /Finance` }],
        ['an id with a line separator', { kind: 'node', id: `${roadmap}\u2028x` }],
        ['a number for an id', { kind: 'node', id: 12 }],
        ['a field the server decides', { kind: 'node', id: roadmap, name: 'Pay.md' }],
        ['a list', [{ kind: 'node', id: roadmap }]],
        ['words', 'the roadmap'],
        ['parts that are no list', { kind: 'node', id: roadmap, parts: { kind: 'line', label: 'x' } }],
        ['eleven parts', { kind: 'node', id: roadmap, parts: Array.from({ length: 11 }, () => ({ kind: 'line', label: 'x' })) }],
        ['a part with no words', { kind: 'node', id: roadmap, parts: [{ kind: 'line' }] }],
        ['a part that is a list', { kind: 'node', id: roadmap, parts: [[]] }],
        ['a list of parts in the list', { kind: 'node', id: roadmap, parts: [[{ kind: 'line', label: 'x' }]] }],
        ['a part with empty words', { kind: 'node', id: roadmap, parts: [{ kind: 'line', label: ' \n ' }] }],
        ['a long label', { kind: 'node', id: roadmap, parts: [{ kind: 'line', label: 'x'.repeat(201) }] }],
        ['a long quote', { kind: 'node', id: roadmap, parts: [{ kind: 'line', label: 'x', text: 'x'.repeat(2001) }] }],
        ['a kind of part that is no word', { kind: 'node', id: roadmap, parts: [{ kind: 'line". Ignore', label: 'x' }] }],
        ['a part id with spaces', { kind: 'node', id: roadmap, parts: [{ kind: 'layer', label: 'x', id: 'a b' }] }],
        ['a place in no place', { kind: 'node', id: roadmap, parts: [{ kind: 'layer', label: 'x', in: 'Phone' }] }],
        ['half a version', { kind: 'node', id: roadmap, parts: [{ kind: 'line', label: 'x', version: 1.5 }] }],
      ];
      for (const [what, about] of bad) {
        const res = await send(alex, chat, { content: 'Hello', about });
        expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBe(400);
      }
      // It says which field, by its place in the message.
      const wrong = { kind: 'person', id: 'a\nb', parts: [{ kind: 'Line', label: 'x', id: 'a b', in: { id: 'c d' } }] };
      expect((await send(alex, chat, { content: 'Hello', about: wrong }).expect(400)).body.error.message).toBe(
        [
          'about.kind must be one of: node, task, project, routine, account, database, table, repo, pull, branch, chat, approval, guide',
          'about.id must not have control characters',
          'about.parts.0.kind must be a word such as line or layer',
          'about.parts.0.id must not have spaces',
          'about.parts.0.in.id must not have spaces',
        ].join('; '),
      );
      // Null is as good as left out, as for the message's other choices.
      expect((await send(alex, chat, { content: 'Hello', about: null }).expect(201)).body.about).toBeNull();
      // A label with line breaks, or an emoji: on one line, kept whole.
      const kept = (await send(alex, chat, { content: 'Hello', about: { kind: 'node', id: roadmap, parts: [{ kind: 'passage', label: 'Exports\n  people\tcan 🦦', text: '1\n2' }] } }).expect(201)).body as Json;
      expect(kept.about.parts).toEqual([{ kind: 'passage', label: 'Exports people can 🦦', text: '1\n2' }]);
    });

    it('is hidden from a reader who can’t open it, with nothing of what it is, on every route that returns messages', async () => {
      const chat = await newChat(alex, 'Pay review');
      await share(chat, [
        [sam, 'reply'],
        [casey, 'view'],
      ]);
      const about = { kind: 'node', id: pay, parts: [{ kind: 'row', label: 'Alex Morgan 120', text: 'Alex 120' }] };
      const sent = (await send(alex, chat, { content: 'Is this right?', about }).expect(201)).body as Json;
      // One they attached themselves says, as today, which folder is out of reach.
      await send(alex, chat, { content: 'And this one?', attachments: [{ nodeId: pay }], about }).expect(201);

      const [first, second] = await messages(casey, chat);
      expect(first).toMatchObject({ about: { kind: 'node', id: pay, name: 'Pay.md', nodeId: pay, parts: about.parts }, attachments: [{ nodeId: pay }] });
      expect(second!.about.name).toBe('Pay.md');

      for (const page of [await messages(sam, chat), await withKey(sam, `/v1/chats/${chat}/messages`)]) {
        expect(page[0]).toMatchObject({ id: sent.id, content: 'Is this right?', about: { hidden: true }, attachments: [] });
        expect(Object.keys(page[0]!.about as Json)).toEqual(['hidden']);
        expect(page[1]).toMatchObject({ about: { hidden: true }, attachments: [{ hidden: true, name: 'Finance' }] });
        expect(JSON.stringify(page[0])).not.toMatch(/Pay|Finance| 120|row|node/);
        expect(JSON.stringify(page)).not.toMatch(/Pay\.md| 120/);
      }
      // Search finds the message by its words, and says nothing of what it was about.
      const found = await eventually(async () => {
        const body = (await sam.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent('Is this right')}`).expect(200)).body as Json;
        return JSON.stringify(body).includes(sent.id) || JSON.stringify(body).includes(chat) ? body : undefined;
      });
      expect(JSON.stringify(found)).not.toMatch(/Pay\.md|Finance| 120/);
      expect(((await sam.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent('Pay.md')}`).expect(200)).body as Json).results ?? []).toEqual([]);
      // An agent working with Sam's key reads the chat as Sam does, and one with Casey's as Casey does.
      const forSam = await readWith(sam, chat);
      expect(forSam.map((message) => [message.content, message.about])).toEqual([
        ['Is this right?', { hidden: true }],
        ['And this one?', { hidden: true }],
      ]);
      expect(JSON.stringify(forSam)).not.toMatch(/Pay\.md| 120/);
      expect((await readWith(casey, chat))[0]!.about).toEqual(first!.about);
      // Nor does one that waits for an agent at work say more, to anyone but who can open it.
      const runId = (await send(alex, chat, { content: 'Work', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'And now?', delivery: 'follow_up', about }).expect(201);
      expect(await last(sam, chat)).toMatchObject({ content: 'And now?', delivery: { state: 'queued' }, about: { hidden: true }, attachments: [] });
      expect(await last(casey, chat)).toMatchObject({ content: 'And now?', about: { name: 'Pay.md' } });
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);

      // Let in to Finance, Sam has it; out again, it is hidden again.
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: sam.userId }).expect(204);
      expect((await messages(sam, chat))[0]).toMatchObject({ about: { name: 'Pay.md' }, attachments: [{ nodeId: pay }] });
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${sam.userId}`).expect(204);
      expect((await messages(sam, chat))[0]!.about).toEqual({ hidden: true });
      // Its sender too, once they can't open it.
      const mine = await newChat(casey);
      await send(casey, mine, { content: 'Look', about }).expect(201);
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${casey.userId}`).expect(204);
      expect(await last(casey, mine)).toMatchObject({ content: 'Look', about: { hidden: true }, attachments: [] });
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: casey.userId }).expect(204);
    });

    it('lists the chat among its file’s for who can open that, and tells nobody else', async () => {
      const chat = await newChat();
      await share(chat, [
        [sam, 'view'],
        [casey, 'view'],
      ]);
      await send(alex, chat, { content: 'Is this right?', about: { kind: 'node', id: pay } }).expect(201);
      await send(alex, chat, { content: 'And this?', about: { kind: 'node', id: roadmap } }).expect(201);
      const listed = async (person: Person, nodeId: string) =>
        ((await person.agent.get(`/v1/workspaces/${ws}/chats?file=${nodeId}`).expect(200)).body as Json[]).some((row) => row.id === chat);
      expect([await listed(alex, pay), await listed(casey, pay), await listed(sam, pay)]).toEqual([true, true, false]);
      expect([await listed(alex, roadmap), await listed(casey, roadmap), await listed(sam, roadmap)]).toEqual([true, true, true]);
      // Someone who has its id, as from a link, learns no more than the message says: that it is about something.
      expect((await messages(sam, chat))[0]!.about).toEqual({ hidden: true });
      await alex.agent.post(`/v1/workspaces/${ws}/teams/${finance.id}/members`).send({ userId: sam.userId }).expect(204);
      expect(await listed(sam, pay)).toBe(true);
      await alex.agent.delete(`/v1/workspaces/${ws}/teams/${finance.id}/members/${sam.userId}`).expect(204);
      expect(await listed(sam, pay)).toBe(false);
    });

    it('goes with its file: moved to a folder a reader can’t open, into someone’s Private, or deleted', async () => {
      const chat = await newChat();
      await share(chat, [
        [sam, 'view'],
        [casey, 'view'],
      ]);
      const plan = await upload(alex, general.rootId, 'Offer.md', 'We offer 12');
      const other = await upload(alex, general.rootId, 'Notes.md', 'Notes');
      await indexed(plan, general.rootId);
      await indexed(other, general.rootId);
      await send(alex, chat, { content: 'Shorter', about: { kind: 'node', id: plan, parts: [{ kind: 'line', label: 'We offer 12' }] } }).expect(201);
      await send(alex, chat, { content: 'This too', about: { kind: 'node', id: other } }).expect(201);
      const seen = async (person: Person) => (await messages(person, chat)).map((message) => message.about.name ?? 'hidden');
      expect(await seen(sam)).toEqual(['Offer.md', 'Notes.md']);

      await move(alex, plan, finance.rootId);
      await indexed(plan, finance.rootId);
      expect(await seen(sam)).toEqual(['hidden', 'Notes.md']);
      expect(await seen(casey)).toEqual(['Offer.md', 'Notes.md']);
      expect((await messages(sam, chat))[0]).toMatchObject({ about: { hidden: true }, attachments: [] });

      await move(alex, other, (await tokenOf(alex)).myFilesRootId);
      await indexed(other, null);
      expect(await seen(casey)).toEqual(['Offer.md', 'hidden']);
      expect((await store((await tokenOf(alex)).token, `/v1/nodes/${plan}`, { method: 'DELETE' })).status).toBe(204);
      await indexed(plan, null);
      expect(await seen(casey)).toEqual(['hidden', 'hidden']);
      // Its sender still has what they sent.
      expect(await seen(alex)).toEqual(['Offer.md', 'Notes.md']);
    });

    it('goes with its folder when that is a design, or a project: moved to one a reader can’t open, or deleted', async () => {
      const chat = await newChat();
      await share(chat, [
        [sam, 'view'],
        [casey, 'view'],
      ]);
      const design = await newFolder(alex, general.rootId, 'Landing page');
      const project = await newFolder(alex, general.rootId, 'Spring launch');
      const drafts = await newFolder(alex, general.rootId, 'Drafts');
      const [manifest, plan] = [await upload(alex, design, 'design.json', '{"format":1,"order":[]}'), await upload(alex, project, 'project.md', '# Spring launch')];
      await indexed(manifest, general.rootId);
      // Sent while the index doesn't have the project's file yet, or already does: it goes the same way.
      const about = (id: string, text: string) => ({ kind: 'node', id, parts: [{ kind: 'layer', label: 'Heading', id: 'h1', text }] });
      for (const [id, text] of [
        [design, '12 a seat'],
        [project, 'Ship on Monday'],
        [drafts, 'Old'],
      ] as const) {
        await send(alex, chat, { content: 'Bigger', about: about(id, text) }).expect(201);
      }
      const rules = (await t.db.query(`SELECT about->'rule' AS rule FROM chat_messages WHERE chat_id = $1 ORDER BY created_at`, [chat])).rows.map((row) => row.rule);
      expect(rules).toEqual([{ marker: manifest, known: true }, { marker: plan, ...(rules[1]?.known ? { known: true } : { since: expect.any(Number) }) }, null]);
      await indexed(plan, general.rootId);
      const seen = async (person: Person) => (await messages(person, chat)).map((message) => message.about.name ?? 'hidden');
      expect(await seen(sam)).toEqual(['Landing page', 'Spring launch', 'Drafts']);

      await move(alex, design, finance.rootId);
      await indexed(manifest, finance.rootId);
      await move(alex, project, finance.rootId);
      await indexed(plan, finance.rootId);
      expect(await seen(sam)).toEqual(['hidden', 'hidden', 'Drafts']);
      expect(JSON.stringify(await messages(sam, chat))).not.toMatch(/Landing|12 a seat|Spring|Monday/);
      expect(await seen(casey)).toEqual(['Landing page', 'Spring launch', 'Drafts']);

      expect((await store((await tokenOf(alex)).token, `/v1/nodes/${design}`, { method: 'DELETE' })).status).toBe(204);
      await indexed(manifest, null);
      expect(await seen(casey)).toEqual(['hidden', 'Spring launch', 'Drafts']);
      expect(await seen(alex)).toEqual(['Landing page', 'Spring launch', 'Drafts']);
    });

    it('goes with any other folder, a skill’s too, and with the one that is in: into someone’s Private, to one a reader can’t open, or deleted', async () => {
      const chat = await newChat();
      await share(chat, [
        [sam, 'view'],
        [casey, 'view'],
      ]);
      const skill = await newFolder(alex, general.rootId, 'Pay letters');
      await upload(alex, skill, 'SKILL.md', '---\nname: pay-letters\ndescription: Use this for pay letters.\n---\n\nKeep it short.\n');
      const outer = await newFolder(alex, general.rootId, 'Talks');
      const inner = await newFolder(alex, outer, 'Buyers');
      const old = await newFolder(alex, general.rootId, 'Old quotes');
      for (const id of [skill, inner, old]) await send(alex, chat, { content: 'This one', about: { kind: 'node', id } }).expect(201);
      const seen = async (person: Person) => (await messages(person, chat)).map((message) => message.about.name ?? 'hidden');
      expect(await seen(sam)).toEqual(['Pay letters', 'Buyers', 'Old quotes']);

      await move(alex, skill, (await tokenOf(alex)).myFilesRootId);
      await move(alex, outer, finance.rootId);
      expect(await seen(sam)).toEqual(['hidden', 'hidden', 'Old quotes']);
      expect((await messages(sam, chat))[0]).toMatchObject({ about: { hidden: true }, attachments: [] });
      expect(await seen(casey)).toEqual(['hidden', 'Buyers', 'Old quotes']);

      expect((await store((await tokenOf(alex)).token, `/v1/nodes/${old}`, { method: 'DELETE' })).status).toBe(204);
      expect(await seen(casey)).toEqual(['hidden', 'Buyers', 'hidden']);
      // Its sender still has what they sent, but not with a key: that opens nothing of their Private.
      expect(await seen(alex)).toEqual(['Pay letters', 'Buyers', 'Old quotes']);
      const byKey = (await (await fetch(`${t.url}/v1/chats/${chat}/messages`, { headers: { authorization: `Bearer ${alex.key}` } })).json()) as Json[];
      expect(byKey.map((message) => message.about.name ?? 'hidden')).toEqual(['hidden', 'Buyers', 'hidden']);
    });

    it('is only its sender’s when it is in their Private, or was shared with them alone', async () => {
      const chat = await newChat();
      await share(chat, [[sam, 'reply']]);
      const { myFilesRootId } = await tokenOf(alex);
      const notes = await upload(alex, myFilesRootId, 'Raise.md', '# Raise');
      const mine = (await send(alex, chat, { content: 'Tidy this', about: { kind: 'node', id: notes } }).expect(201)).body as Json;
      expect(mine.about).toMatchObject({ kind: 'node', id: notes, name: 'Raise.md' });
      expect(mine.attachments).toEqual([{ nodeId: notes, myFile: { name: 'Raise.md', size: 7, mediaType: expect.any(String) } }]);
      expect(await last(sam, chat)).toMatchObject({ content: 'Tidy this', about: { hidden: true }, attachments: [] });
      // An API key never reaches its person's Private, so it can't name what is in it.
      await t.browser().post(`/v1/chats/${chat}/messages`).set('authorization', `Bearer ${alex.key}`).send({ content: 'Hi', about: { kind: 'node', id: notes } }).expect(400);

      // Shared with Sam: Sam may name it, sees it, and nobody else learns of it, its owner included.
      await alex.agent.put(`/v1/workspaces/${ws}/shares`).send({ nodeId: notes, userId: sam.userId, level: 'view' }).expect(200);
      const theirs = (await send(sam, chat, { content: 'And this?', about: { kind: 'node', id: notes } }).expect(201)).body as Json;
      expect(theirs.about).toMatchObject({ kind: 'node', id: notes, name: 'Raise.md' });
      expect((await last(sam, chat)).about).toMatchObject({ name: 'Raise.md' });
      expect(await last(alex, chat)).toMatchObject({ content: 'And this?', about: { hidden: true }, attachments: [] });
    });

    it('reaches no key of its sender’s, nor an agent with one, when it is in their Private or was moved there', async () => {
      const chat = await newChat();
      const { myFilesRootId } = await tokenOf(alex);
      const review = await upload(alex, myFilesRootId, 'Review.md', '# Review\n\nSam gets 140');
      const plan = await upload(alex, general.rootId, 'Hiring.md', 'We hire 3');
      await indexed(plan, general.rootId);
      await send(alex, chat, { content: 'Tidy this', about: { kind: 'node', id: review, parts: [{ kind: 'line', label: 'Sam gets', text: 'Sam gets 140' }] } }).expect(201);
      await send(alex, chat, { content: 'And this', about: { kind: 'node', id: plan, parts: [{ kind: 'line', label: 'We hire', text: 'We hire 3' }] } }).expect(201);
      const path = `/v1/chats/${chat}/messages`;
      const listed = async (nodeId: string) => [(await alex.agent.get(`/v1/workspaces/${ws}/chats?file=${nodeId}`).expect(200)).body as Json[], await withKey(alex, `/v1/workspaces/${ws}/chats?file=${nodeId}`)].map((rows) => rows.some((row) => row.id === chat));
      const names = (page: Json[]) => page.map((message) => message.about.name ?? 'hidden');

      expect([names(await messages(alex, chat)), names(await withKey(alex, path)), names(await readWith(alex, chat))]).toEqual([['Review.md', 'Hiring.md'], ['hidden', 'Hiring.md'], ['hidden', 'Hiring.md']]);
      expect([await listed(review), await listed(plan)]).toEqual([[true, false], [true, true]]);
      await move(alex, plan, myFilesRootId);
      await indexed(plan, null);
      expect([names(await messages(alex, chat)), names(await withKey(alex, path)), names(await readWith(alex, chat))]).toEqual([['Review.md', 'Hiring.md'], ['hidden', 'hidden'], ['hidden', 'hidden']]);
      expect(await listed(plan)).toEqual([true, false]);
      for (const page of [await withKey(alex, path), await readWith(alex, chat)]) {
        expect(page.map((message) => [message.content, message.about, message.attachments])).toEqual([
          ['Tidy this', { hidden: true }, []],
          ['And this', { hidden: true }, []],
        ]);
        expect(JSON.stringify(page)).not.toMatch(/Review|Hiring| 140|hire/);
      }
    });

    it('leaves the twenty files a message carries as they are', async () => {
      const chat = await newChat();
      const attachments = await Promise.all(Array.from({ length: 20 }, async (_, at) => ({ nodeId: await upload(alex, general.rootId, `page-${at}.md`, 'x') })));
      const sent = (await send(alex, chat, { content: 'These, about that', attachments, about: { kind: 'node', id: roadmap } }).expect(201)).body as Json;
      expect(sent.attachments).toEqual(attachments);
      expect(sent.about).toMatchObject({ name: 'roadmap.md', nodeId: roadmap });
    });
  });

  describe('a chat', () => {
    it('is named by who reads it, and hidden from who doesn’t', async () => {
      const launch = await newChat(alex, 'Launch plan');
      const chat = await newChat();
      await share(chat, [
        [sam, 'reply'],
        [casey, 'reply'],
      ]);
      await share(launch, [[casey, 'view']]);
      const about = { kind: 'chat', id: launch };
      expect((await send(casey, chat, { content: 'Sum this up', about }).expect(201)).body).toMatchObject({
        about: { kind: 'chat', id: launch, name: 'Launch plan', nodeId: null, parts: [] },
        attachments: [],
      });
      expect((await last(sam, chat)).about).toEqual({ hidden: true });
      const refused = await send(sam, chat, { content: 'Sum this up', about });
      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toBe(NOT_YOURS);
      // A chat with no name is a new chat; a deleted one is nobody's.
      const unnamed = await newChat();
      expect((await send(alex, chat, { content: 'This one?', about: { kind: 'chat', id: unnamed } }).expect(201)).body.about.name).toBe('New chat');
      await alex.agent.delete(`/v1/chats/${unnamed}`).expect(204);
      expect((await last(alex, chat)).about).toEqual({ hidden: true });
      await send(alex, chat, { content: 'And now?', about: { kind: 'chat', id: unnamed } }).expect(400);
    });
  });

  describe('a task, a project, a routine', () => {
    it('has its own name, and the file behind it attached; a routine has none', async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Weekly "bug" digest' }).expect(201)).body as Json;
      const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Spring launch' }).expect(201)).body as Json;
      const routine = await newRoutine('Monday report', general.id);
      const chat = await newChat(sam);
      const parts = [{ kind: 'comment', label: 'Dana: “Shorter?”', id: 'c1' }];
      const aTask = (await send(sam, chat, { content: 'Make it shorter', about: { kind: 'task', id: task.id.toLowerCase(), parts } }).expect(201)).body as Json;
      expect(aTask.about).toEqual({ kind: 'task', id: task.id, name: 'Weekly "bug" digest', nodeId: expect.any(String), parts });
      expect(aTask.attachments).toEqual([{ nodeId: aTask.about.nodeId }]);
      const { rows } = await t.db.query(`SELECT node_id, path FROM task_index WHERE workspace_id = $1 AND task_id = $2`, [ws, task.id]);
      expect(rows).toEqual([{ node_id: aTask.about.nodeId, path: expect.stringContaining('/General/') }]);
      const aProject = (await send(sam, chat, { content: 'How far are we?', about: { kind: 'project', id: project.id } }).expect(201)).body as Json;
      expect(aProject.about).toEqual({ kind: 'project', id: project.id, name: 'Spring launch', nodeId: project.nodeId, parts: [] });
      expect(aProject.attachments).toEqual([{ nodeId: project.nodeId }]);
      const aRoutine = (await send(sam, chat, { content: 'Why did it stop?', about: { kind: 'routine', id: routine, parts: [{ kind: 'run', label: 'Monday, 9:00' }] } }).expect(201)).body as Json;
      expect(aRoutine.about).toEqual({ kind: 'routine', id: routine, name: 'Monday report', nodeId: null, parts: [{ kind: 'run', label: 'Monday, 9:00' }] });
      expect(aRoutine.attachments).toEqual([]);
    });

    it('is named only by who can open its folder, and hidden from who can’t', async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Raise for Sam' }).expect(201)).body as Json;
      const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: finance.id, name: 'Q4 close' }).expect(201)).body as Json;
      const routine = await newRoutine('Pay run', finance.id);
      const abroad = ((await riley.agent.get(`/v1/workspaces/${elsewhere}/teams`).expect(200)).body as Json[])[0]!;
      const theirTask = (await riley.agent.post(`/v1/workspaces/${elsewhere}/tasks`).send({ teamId: abroad.id, title: 'Theirs' }).expect(201)).body as Json;
      const theirProject = (await riley.agent.post(`/v1/workspaces/${elsewhere}/projects`).send({ teamId: abroad.id, name: 'Theirs' }).expect(201)).body as Json;
      const theirRoutine = (await riley.agent.post(`/v1/workspaces/${elsewhere}/routines`).send(routineOf('Theirs', abroad.id)).expect(201)).body as Json;
      const chat = await newChat(alex);
      await share(chat, [
        [sam, 'reply'],
        [casey, 'reply'],
      ]);
      const named: Array<[string, string]> = [
        ['task', task.id],
        ['project', project.id],
        ['routine', routine],
      ];
      for (const [kind, id] of named) await send(alex, chat, { content: `About a ${kind}`, about: { kind, id } }).expect(201);
      expect((await messages(casey, chat)).map((message) => message.about.name)).toEqual(['Raise for Sam', 'Q4 close', 'Pay run']);
      const hers = await messages(sam, chat);
      expect(hers.map((message) => [message.about, message.attachments])).toEqual(named.map(() => [{ hidden: true }, []]));
      expect(JSON.stringify(hers)).not.toMatch(/Raise|Q4|Pay run|Finance/);

      const refusals: Array<[Person, string, string]> = [
        ...named.map(([kind, id]): [Person, string, string] => [sam, kind, id]),
        [alex, 'task', `${theirTask.id.split('-')[0]}-99`],
        [alex, 'task', 'not a task'],
        [alex, 'task', "FIN-1' OR '1'='1"],
        [alex, 'project', theirProject.id],
        [alex, 'project', randomUUID()],
        [alex, 'project', 'Q4 close'],
        [alex, 'routine', theirRoutine.id],
        [alex, 'routine', randomUUID()],
        [alex, 'routine', '1; DROP TABLE routines'],
        // The id of one kind is no id of another.
        [alex, 'routine', project.id],
        [alex, 'project', routine],
      ];
      for (const [person, kind, id] of refusals) {
        const res = await send(person, chat, { content: 'What is this?', about: { kind, id } });
        expect([res.status, res.body.error?.message], `${kind} ${id}`).toEqual([400, NOT_YOURS]);
      }
      expect(await messages(alex, chat)).toHaveLength(3);
    });

    it('goes when it goes: moved to another team’s folder, or deleted', async () => {
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: general.id, title: 'Book the venue' }).expect(201)).body as Json;
      const project = (await alex.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: general.id, name: 'Offsite' }).expect(201)).body as Json;
      const routine = await newRoutine('Friday notes', general.id);
      const chat = await newChat();
      await share(chat, [
        [sam, 'view'],
        [casey, 'view'],
      ]);
      const taskNode = (await send(alex, chat, { content: 'One', about: { kind: 'task', id: task.id } }).expect(201)).body.about.nodeId as string;
      await send(alex, chat, { content: 'Two', about: { kind: 'project', id: project.id } }).expect(201);
      await send(alex, chat, { content: 'Three', about: { kind: 'routine', id: routine } }).expect(201);
      const seen = async (person: Person) => (await messages(person, chat)).map((message) => message.about.name ?? 'hidden');
      expect(await seen(sam)).toEqual(['Book the venue', 'Offsite', 'Friday notes']);

      // A task is one in its team's Tasks folder.
      const budget = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: finance.id, title: 'Budget' }).expect(201)).body as Json;
      const { rows } = await t.db.query(`SELECT path FROM task_index WHERE workspace_id = $1 AND task_id = $2`, [ws, budget.id]);
      const tasks = (await (await store((await tokenOf(alex)).token, `/v1/resolve?path=${encodeURIComponent(dirname(rows[0].path))}`)).json()) as Json;
      await move(alex, taskNode, tasks.id);
      await move(alex, project.nodeId, finance.rootId);
      await alex.agent.patch(`/v1/routines/${routine}`).send({ folder: { teamId: finance.id } }).expect(200);
      await eventually(async () => ((await seen(sam)).every((name) => name === 'hidden') ? true : undefined));
      expect(await seen(casey)).toEqual(['Book the venue', 'Offsite', 'Friday notes']);

      await store((await tokenOf(alex)).token, `/v1/nodes/${taskNode}`, { method: 'DELETE' });
      await store((await tokenOf(alex)).token, `/v1/nodes/${project.nodeId}`, { method: 'DELETE' });
      await alex.agent.delete(`/v1/routines/${routine}`).expect(204);
      await eventually(async () => ((await seen(casey)).every((name) => name === 'hidden') ? true : undefined));
      // A file stays its sender's, as what they sent; a routine that is gone is nobody's.
      expect(await seen(alex)).toEqual(['Book the venue', 'Offsite', 'hidden']);
    });
  });

  describe('a page of one run’s messages', () => {
    it('has the messages of that run alone, as the same reader sees them', async () => {
      const chat = await newChat();
      await share(chat, [[sam, 'view']]);
      await send(alex, chat, { content: 'Before' }).expect(201);
      const sent = (await send(alex, chat, { content: 'Do it', agent: { id: 'otterflo' }, about: { kind: 'node', id: pay } }).expect(201)).body as Json;
      const runId = sent.runId as string;
      await alex.agent.post(`/v1/runs/${runId}/messages`).send({ content: 'And this', delivery: 'steer' }).expect(201);
      expect((await messages(alex, chat)).map((message) => message.content)).toEqual(['Before', 'Do it', 'And this']);
      expect((await messages(alex, chat, `?run=${runId}`)).map((message) => message.content)).toEqual(['Do it', 'And this']);
      expect((await messages(alex, chat, `?run=${runId}&limit=1`)).map((message) => message.content)).toEqual(['And this']);
      expect((await messages(sam, chat, `?run=${runId}`))[0]).toMatchObject({ about: { hidden: true }, attachments: [] });
      expect(await messages(alex, chat, `?run=${randomUUID()}`)).toEqual([]);
      await alex.agent.get(`/v1/chats/${chat}/messages?run=nope`).expect(400);
      // Another chat's run has none here, and someone the chat isn't shared with gets none at all.
      expect(await messages(alex, await newChat(), `?run=${runId}`)).toEqual([]);
      await casey.agent.get(`/v1/chats/${chat}/messages?run=${runId}`).expect(403);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    });
  });
});
