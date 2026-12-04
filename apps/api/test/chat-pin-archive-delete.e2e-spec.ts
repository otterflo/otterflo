// Pin, archive and delete for chats (contracts/product-api.md, "Pin, archive and delete"): pins and
// archives are each person's own, with the 20-pin limit and the lists' order; a message brings an
// archived chat back for its sender; deleting is for everyone, by the creator, owners and admins,
// stops a run at work, and leaves the chat and its runs 404 everywhere and out of every list and
// search, while its runs keep counting in Usage. Then the chat tools on the MCP server: for keys,
// never for runs, and delete_chat asks.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowKeyWrites, eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('pin, archive and delete for chats (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner. */
  let alex: Person;
  /** Member, shared to reply. */
  let sam: Person;
  /** Member, shared nothing. */
  let reese: Person;
  /** Admin, shared nothing. */
  let dana: Person;
  /** In another workspace. */
  let peyton: Person;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const newChat = async (person: Person, title: string) => (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body as Json;
  const share = (chatId: string, people: Array<[Person, 'view' | 'reply']>) =>
    alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: people.map(([person, access]) => ({ userId: person.userId, access })) }).expect(200);
  const list = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/chats${query}`).expect(200)).body as Json[];
  const ids = (chats: Json[]) => chats.map((chat) => chat.id as string);
  const post = (person: Person, chatId: string, content: string) => person.agent.post(`/v1/chats/${chatId}/messages`).send({ content });
  /** A message that starts a run with the built-in agent; its run stays queued, since no runner reads it here. */
  const ask = async (person: Person, chatId: string, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  const runRow = async (runId: string) => (await t.db.query(`SELECT status, stopped_by FROM runs WHERE id = $1`, [runId])).rows[0] as Json;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const connect = async (credential: string, path = '/mcp') => {
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  const callTool = (client: Client, name: string, args: Json = {}) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const jsonOf = (result: ToolResult) => JSON.parse(result.content[0]!.text) as Json;

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    reese = await join(await t.signUp('Reese Lane'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    const outsider = await t.signUp('Peyton Mills');
    await t.createWorkspace(outsider.agent, 'Elsewhere');
    peyton = { ...outsider, key: '' };
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  describe('pin and archive', () => {
    it('pins for the caller only: pinned chats first, newest pin first, and back by activity once unpinned', async () => {
      const first = await newChat(alex, 'Pin first');
      const second = await newChat(alex, 'Pin second');
      const shared = await newChat(alex, 'Pin shared');
      await share(shared.id, [[sam, 'reply']]);
      const latest = await newChat(alex, 'Pin latest');

      const pinned = (await alex.agent.put(`/v1/chats/${first.id}/pin`).expect(200)).body as Json;
      expect(pinned).toMatchObject({ id: first.id, pinned: true, archived: false, canDelete: true, access: 'owner' });
      await alex.agent.put(`/v1/chats/${shared.id}/pin`).expect(200);
      // Pinning again keeps its place.
      await alex.agent.put(`/v1/chats/${first.id}/pin`).expect(200);
      const listed = await list(alex);
      expect(ids(listed).slice(0, 2)).toEqual([shared.id, first.id]);
      expect(ids(listed).indexOf(latest.id)).toBeLessThan(ids(listed).indexOf(second.id));
      expect(listed.find((chat) => chat.id === latest.id)).toMatchObject({ pinned: false, archived: false });

      // Sam reads the shared chat, but Alex's pin is Alex's.
      const theirs = (await list(sam)).find((chat) => chat.id === shared.id)!;
      expect(theirs).toMatchObject({ pinned: false, access: 'reply', canDelete: false });
      expect((await sam.agent.get(`/v1/chats/${shared.id}`).expect(200)).body).toMatchObject({ pinned: false, canDelete: false });
      expect((await alex.agent.get(`/v1/chats/${shared.id}`).expect(200)).body).toMatchObject({ pinned: true, canDelete: true });

      expect((await alex.agent.delete(`/v1/chats/${shared.id}/pin`).expect(200)).body).toMatchObject({ pinned: false });
      await alex.agent.delete(`/v1/chats/${shared.id}/pin`).expect(200);
      expect(ids(await list(alex))[0]).toBe(first.id);
      await alex.agent.delete(`/v1/chats/${first.id}/pin`).expect(200);
    });

    it('archives for the caller only, lists archived chats on their own, and pin and archive exclude each other', async () => {
      const chat = await newChat(alex, 'Archive me');
      await share(chat.id, [[sam, 'view']]);
      await alex.agent.put(`/v1/chats/${chat.id}/pin`).expect(200);
      expect((await alex.agent.put(`/v1/chats/${chat.id}/archive`).expect(200)).body).toMatchObject({ archived: true, pinned: false });
      expect(ids(await list(alex))).not.toContain(chat.id);
      expect(ids(await list(alex, '?archived=true'))[0]).toBe(chat.id);
      // Members still see it, and it still opens from a link.
      expect(ids(await list(sam))).toContain(chat.id);
      await alex.agent.get(`/v1/chats/${chat.id}`).expect(200);

      // Pinning brings it back.
      expect((await alex.agent.put(`/v1/chats/${chat.id}/pin`).expect(200)).body).toMatchObject({ archived: false, pinned: true });
      expect(ids(await list(alex, '?archived=true'))).not.toContain(chat.id);
      await alex.agent.put(`/v1/chats/${chat.id}/archive`).expect(200);
      expect((await alex.agent.delete(`/v1/chats/${chat.id}/archive`).expect(200)).body).toMatchObject({ archived: false, pinned: false });
      expect(ids(await list(alex))).toContain(chat.id);
      await alex.agent.get(`/v1/workspaces/${ws}/chats?archived=maybe`).expect(400);
    });

    it('brings an archived chat back for the person who posts in it, and only them', async () => {
      const chat = await newChat(alex, 'Back with a message');
      await share(chat.id, [[sam, 'reply']]);
      await sam.agent.put(`/v1/chats/${chat.id}/archive`).expect(200);
      await alex.agent.put(`/v1/chats/${chat.id}/archive`).expect(200);
      await post(alex, chat.id, 'Still here?').expect(201);
      expect(ids(await list(alex))).toContain(chat.id);
      expect(ids(await list(sam, '?archived=true'))).toContain(chat.id);
      await post(sam, chat.id, 'Yes.').expect(201);
      expect(ids(await list(sam))).toContain(chat.id);
    });

    it('keeps a run at work going when its chat is archived', async () => {
      const chat = await newChat(alex, 'Busy archive');
      const runId = await ask(alex, chat.id, 'Work on this.');
      await alex.agent.put(`/v1/chats/${chat.id}/archive`).expect(200);
      expect((await runRow(runId)).status).toBe('queued');
      expect(ids(await list(alex, '?archived=true'))).toContain(chat.id);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    });

    it('refuses a 21st pin, and a person who can\'t read the chat', async () => {
      const chats = [];
      for (let index = 0; index < 20; index++) chats.push(await newChat(reese, `Pinned ${index}`));
      for (const chat of chats) await reese.agent.put(`/v1/chats/${chat.id}/pin`).expect(200);
      const extra = await newChat(reese, 'One too many');
      const refused = await reese.agent.put(`/v1/chats/${extra.id}/pin`).expect(409);
      expect(refused.body.error).toMatchObject({ code: 'conflict', message: 'You can pin up to 20 chats. Unpin one to pin this one.', details: { limit: 20 } });
      // Unpinning one makes room; pinned ones are always listed, newest pin first.
      await reese.agent.delete(`/v1/chats/${chats[0]!.id}/pin`).expect(200);
      await reese.agent.put(`/v1/chats/${extra.id}/pin`).expect(200);
      const listed = await list(reese);
      expect(listed.slice(0, 20).every((chat) => chat.pinned)).toBe(true);
      expect(listed[0]!.id).toBe(extra.id);

      // Not shared with them: 403 naming the creator; outside the workspace: 404.
      const refusedShare = await sam.agent.put(`/v1/chats/${extra.id}/pin`).expect(403);
      expect(refusedShare.body.error.details.creator).toMatchObject({ userId: reese.userId });
      await dana.agent.put(`/v1/chats/${extra.id}/archive`).expect(403);
      await peyton.agent.put(`/v1/chats/${extra.id}/pin`).expect(404);
    });

    it('drops a member\'s pin when they are taken off the chat', async () => {
      const chat = await newChat(alex, 'Taken off');
      await share(chat.id, [[sam, 'view']]);
      await sam.agent.put(`/v1/chats/${chat.id}/pin`).expect(200);
      await alex.agent.delete(`/v1/chats/${chat.id}/members/${sam.userId}`).expect(204);
      await share(chat.id, [[sam, 'view']]);
      expect((await list(sam)).find((row) => row.id === chat.id)).toMatchObject({ pinned: false });
    });
  });

  describe('delete', () => {
    it('lets the creator, owners and admins delete; not a member it is shared with, nor others', async () => {
      const chat = await newChat(sam, 'Sam only');
      // Another member it isn't shared with: 403 naming the creator. Outside: 404.
      expect((await reese.agent.delete(`/v1/chats/${chat.id}`).expect(403)).body.error.details.creator).toMatchObject({ userId: sam.userId });
      await peyton.agent.delete(`/v1/chats/${chat.id}`).expect(404);
      // An admin it isn't shared with may delete it.
      await dana.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      await dana.agent.delete(`/v1/chats/${chat.id}`).expect(404);

      const shared = await newChat(alex, 'Shared to reply');
      await share(shared.id, [[sam, 'reply']]);
      expect((await sam.agent.delete(`/v1/chats/${shared.id}`).expect(403)).body.error.message).toBe("Only the chat's creator, or an owner or admin, can delete it.");
      // The creator, with an API key as with a session.
      await fetch(`${t.url}/v1/chats/${shared.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${alex.key}` } }).then((res) => expect(res.status).toBe(204));

      const owners = await newChat(reese, 'Reese to delete');
      await alex.agent.delete(`/v1/chats/${owners.id}`).expect(204);
    });

    it('stops a run at work first, then the chat and its runs are gone from every route, list and search', async () => {
      const chat = await newChat(alex, 'Quarterly zebra plan');
      await share(chat.id, [[sam, 'reply']]);
      await post(sam, chat.id, 'The zebra numbers are in.').expect(201);
      const runId = await ask(alex, chat.id, 'Draft the zebra plan.');
      await sam.agent.put(`/v1/chats/${chat.id}/pin`).expect(200);
      const request = await reese.agent.post(`/v1/chats/${chat.id}/access-requests`).send({ access: 'view' }).expect(201);
      const found = await eventually(async () => {
        const results = (await alex.agent.get(`/v1/workspaces/${ws}/search?q=zebra`).expect(200)).body.results as Json[];
        return results.some((result) => result.chatId === chat.id) ? results : undefined;
      });
      expect(found.length).toBeGreaterThan(0);
      expect(((await alex.agent.get(`/v1/workspaces/${ws}/runs/active`).expect(200)).body as Json[]).map((run) => run.id)).toContain(runId);

      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);

      // The run was stopped by the person deleting, through Stop's path.
      expect(await runRow(runId)).toMatchObject({ status: 'stopped', stopped_by: { userId: alex.userId, name: 'Alex Morgan' } });
      // 404 on every route, for everyone.
      for (const person of [alex, sam]) {
        await person.agent.get(`/v1/chats/${chat.id}`).expect(404);
        await person.agent.get(`/v1/chats/${chat.id}/messages`).expect(404);
        await person.agent.get(`/v1/chats/${chat.id}/members`).expect(404);
        await person.agent.post(`/v1/chats/${chat.id}/messages`).send({ content: 'Hello?' }).expect(404);
        await person.agent.put(`/v1/chats/${chat.id}/pin`).expect(404);
        await person.agent.post(`/v1/chats/${chat.id}/files-token`).expect(404);
        await person.agent.get(`/v1/chats/${chat.id}/session`).expect(404);
        expect(ids(await list(person))).not.toContain(chat.id);
        expect(ids(await list(person, '?archived=true'))).not.toContain(chat.id);
      }
      await alex.agent.patch(`/v1/chats/${chat.id}`).send({ title: 'Back?' }).expect(404);
      await reese.agent.get(`/v1/chats/${chat.id}`).expect(404);
      // Its runs too, its person's included.
      await alex.agent.get(`/v1/runs/${runId}`).expect(404);
      await alex.agent.get(`/v1/runs/${runId}/events`).expect(404);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(404);
      for (const path of [`/v1/workspaces/${ws}/runs`, `/v1/workspaces/${ws}/runs?startedBy=me`, `/v1/workspaces/${ws}/runs/active`]) {
        expect(((await alex.agent.get(path).expect(200)).body as Json[]).map((run) => run.id)).not.toContain(runId);
      }
      // Never found again, title or messages.
      for (const person of [alex, sam]) {
        const results = (await person.agent.get(`/v1/workspaces/${ws}/search?q=zebra`).expect(200)).body.results as Json[];
        expect(results.map((result) => result.chatId)).not.toContain(chat.id);
      }
      await eventually(async () => {
        const rows = (await t.db.query(`SELECT 1 FROM search_documents WHERE chat_id = $1`, [chat.id])).rows;
        return rows.length === 0 ? true : undefined;
      });
      // Its members, marks and access requests are gone; the access request is out of the creator's Inbox.
      expect((await t.db.query(`SELECT 1 FROM chat_members WHERE chat_id = $1`, [chat.id])).rows).toEqual([]);
      expect((await t.db.query(`SELECT 1 FROM chat_marks WHERE chat_id = $1`, [chat.id])).rows).toEqual([]);
      const inbox = (await alex.agent.get(`/v1/workspaces/${ws}/inbox/access-requests`).expect(200)).body as Json[];
      expect(inbox.map((item) => item.request?.id)).not.toContain(request.body.id);
      // Messages and runs stay in the database, read by no route.
      expect((await t.db.query(`SELECT deleted_by FROM chats WHERE id = $1 AND deleted_at IS NOT NULL`, [chat.id])).rows).toEqual([{ deleted_by: alex.userId }]);
      expect((await t.db.query(`SELECT 1 FROM runs WHERE id = $1`, [runId])).rows).toHaveLength(1);
    });

    it('keeps its runs in spend, with no chat to open', async () => {
      const chat = await newChat(alex, 'Spend stays');
      const runId = await ask(alex, chat.id, 'Spend a little.');
      expect((await t.db.query(`SELECT 1 FROM run_spend WHERE run_id = $1`, [runId])).rows).toHaveLength(1);
      const before = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
      expect(before.totals.runs).toBeGreaterThan(0);
      const listedBefore = (before.topRuns as Json[]).find((run) => run.runId === runId);
      if (listedBefore) expect(listedBefore.chatId).toBe(chat.id);

      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);

      expect((await t.db.query(`SELECT 1 FROM run_spend WHERE run_id = $1`, [runId])).rows).toHaveLength(1);
      const after = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
      expect(after.totals.runs).toBe(before.totals.runs);
      const row = (after.topRuns as Json[]).find((run) => run.runId === runId);
      if (row) expect(row.chatId).toBeNull();
    });

    it('drops it from From chats and archives its files', async () => {
      const chat = await newChat(alex, 'With files');
      const token = (await alex.agent.post(`/v1/chats/${chat.id}/files-token`).expect(200)).body as Json;
      const rootId = token.rootId as string;
      const fromChats = async () => ((await alex.agent.post(`/v1/workspaces/${ws}/from-chats-token`).expect(200)).body.chats as Json[]).map((row) => row.chatId);
      expect(await fromChats()).toContain(chat.id);
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      expect(await fromChats()).not.toContain(chat.id);
      expect(t.storage.nodes.get(rootId)?.deleted).toBe(true);
    });
  });

  describe('the chat tools on the MCP server', () => {
    it('lists, reads, pins and archives the key\'s person\'s chats, as the routes do', async () => {
      const chat = await newChat(sam, 'Over MCP');
      await post(sam, chat.id, 'Hello from the app.').expect(201);
      const client = await connect(sam.key);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(expect.arrayContaining(['list_chats', 'read_chat', 'update_chat', 'delete_chat']));

      const listed = jsonOf(await callTool(client, 'list_chats')).chats as Json[];
      expect(listed.find((row) => row.id === chat.id)).toMatchObject({ title: 'Over MCP', access: 'owner', pinned: false, archived: false, url: expect.stringContaining('/chats/') });
      const read = jsonOf(await callTool(client, 'read_chat', { chatId: chat.id }));
      expect(read.messages.map((message: Json) => message.content)).toEqual(['Hello from the app.']);
      expect(read.hasMore).toBe(false);

      expect(jsonOf(await callTool(client, 'update_chat', { chatId: chat.id, pinned: true }))).toMatchObject({ id: chat.id, pinned: true });
      expect((await list(sam)).find((row) => row.id === chat.id)).toMatchObject({ pinned: true });
      expect(jsonOf(await callTool(client, 'update_chat', { chatId: chat.id, archived: true }))).toMatchObject({ pinned: false, archived: true });
      expect(ids(jsonOf(await callTool(client, 'list_chats', { archived: true })).chats)).toContain(chat.id);
      await callTool(client, 'update_chat', { chatId: chat.id, archived: false });

      // Someone else's chat it isn't shared with: the route's refusal, as a tool error.
      const alexs = await newChat(alex, 'Not for Sam');
      const refused = await callTool(client, 'read_chat', { chatId: alexs.id });
      expect(refused.isError).toBe(true);
      expect(refused.content[0]!.text).toContain("hasn't shared this chat with you");
    });

    it('asks before delete_chat, and deletes once the person allows it', async () => {
      const chat = await newChat(sam, 'Delete over MCP');
      const client = await connect(sam.key);
      const asked = await callTool(client, 'delete_chat', { chatId: chat.id });
      expect(asked.isError ?? false).toBe(false);
      expect(asked.content[0]!.text).toContain('waiting');
      await sam.agent.get(`/v1/chats/${chat.id}`).expect(200);

      await allowKeyWrites(sam.agent, ws, ['delete_chat']);
      const deleted = jsonOf(await callTool(client, 'delete_chat', { chatId: chat.id }));
      expect(deleted).toMatchObject({ deleted: true, chatId: chat.id, title: 'Delete over MCP' });
      await sam.agent.get(`/v1/chats/${chat.id}`).expect(404);

      // A member it is shared with can't, as with the route.
      const alexs = await newChat(alex, 'Alex keeps this');
      await share(alexs.id, [[sam, 'reply']]);
      const refused = await callTool(client, 'delete_chat', { chatId: alexs.id });
      expect(refused).toMatchObject({ isError: true, content: [{ text: "Only the chat's creator, or an owner or admin, can delete it." }] });
    });

    it('never offers them to a run', async () => {
      const chat = await newChat(alex, 'Run tools');
      const runId = await ask(alex, chat.id, 'Which tools do you have?');
      const context = await contextOf(runId);
      const client = await connect(context.mcp.token as string, '/internal/mcp');
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of ['list_chats', 'read_chat', 'update_chat', 'delete_chat']) expect(names).not.toContain(name);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    });
  });
});
