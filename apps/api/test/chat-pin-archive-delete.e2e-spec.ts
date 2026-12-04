// Pin, archive and delete for chats (contracts/product-api.md, "Pin, archive and delete"): pins and
// archives are each person's own, with the 20-pin limit and the lists' order; a message brings an
// archived chat back for its sender; deleting is for everyone, by the creator, owners and admins,
// stops a run at work, and leaves the chat and its runs 404 everywhere and out of every list and
// search, while its runs keep counting in Usage. Then the chat tools on the MCP server: for keys,
// never for runs, and delete_chat asks.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChatFilesService } from '../src/chats/services/chat-files.service.js';
import { ChatSweepService } from '../src/chats/services/chat-sweep.service.js';
import { ChatsService } from '../src/chats/services/chats.service.js';
import { ChatPinArchiveDelete1796396260237 } from '../src/database/migrations/1796396260237-ChatPinArchiveDelete.js';
import { GithubToolsService } from '../src/github/services/github-tools.service.js';
import { GithubWebhooksService } from '../src/github/services/github-webhooks.service.js';
import { RunsService } from '../src/runs/services/runs.service.js';
import { SessionsService } from '../src/sessions/services/sessions.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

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
      // Stopping it is still its person's, owners' and admins' (it was stopped as the chat was deleted).
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
      await sam.agent.post(`/v1/runs/${runId}/stop`).expect(404);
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

  describe('what a deletion never leaves behind', () => {
    const actorOf = (person: Person) => ({ userId: person.userId, name: 'Alex Morgan', email: person.email, image: null, apiKey: null, activeWorkspaceId: ws });

    it('never starts a run in a deleted chat, whatever path starts it', async () => {
      const chat = await newChat(alex, 'No new runs');
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      const runs = t.app.get(RunsService);
      // A move, finish-in-cloud or anything else that checked the chat before it was deleted starts here.
      await expect(runs.start({ workspaceId: ws, kind: 'chat', startedBy: actorOf(alex), instruction: 'Carry on.', agent: 'otterflo', chatId: chat.id })).rejects.toMatchObject({
        status: 404,
      });
      expect((await t.db.query(`SELECT 1 FROM runs WHERE chat_id = $1`, [chat.id])).rows).toEqual([]);
    });

    it("fires a routine whose chat was deleted into a new chat", async () => {
      const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
      const routine = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name: 'Daily note', folder: { teamId: general.id }, instruction: 'Write the daily note.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
          .expect(201)
      ).body as Json;
      const first = routine.action.chatId as string;
      await alex.agent.delete(`/v1/chats/${first}`).expect(204);
      expect((await t.db.query(`SELECT chat_id FROM routines WHERE id = $1`, [routine.id])).rows[0].chat_id).toBeNull();
      const fired = (await alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body as Json;
      expect(fired.status).toBe('started');
      const run = (await t.db.query(`SELECT chat_id FROM runs WHERE id = $1`, [fired.run.id])).rows[0] as Json;
      expect(run.chat_id).not.toBe(first);
      await alex.agent.get(`/v1/chats/${run.chat_id}`).expect(200);
      expect((await t.db.query(`SELECT chat_id FROM routines WHERE id = $1`, [routine.id])).rows[0].chat_id).toBe(run.chat_id);
      await alex.agent.post(`/v1/runs/${fired.run.id}/stop`).expect(202);
    });

    it("lets a deleted chat's run be stopped by its person, owners and admins, without seeing it, and the sweep stops any left", async () => {
      const chat = await newChat(alex, 'Left running');
      await share(chat.id, [[sam, 'reply']]);
      const runId = await ask(alex, chat.id, 'Keep going.');
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      // As if the deletion's stop never reached it.
      const revive = () => t.db.query(`UPDATE runs SET status = 'queued', stopped_by = NULL, claimed_at = NULL WHERE id = $1`, [runId]);
      await revive();
      await alex.agent.get(`/v1/runs/${runId}`).expect(404);
      await sam.agent.post(`/v1/runs/${runId}/stop`).expect(404);
      await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
      expect((await runRow(runId)).status).toBe('stopped');
      await revive();
      await dana.agent.post(`/v1/runs/${runId}/stop`).expect(202);
      expect((await runRow(runId)).status).toBe('stopped');

      await revive();
      expect((await t.app.get(ChatsService).sweepDeleted()).runs).toBeGreaterThanOrEqual(1);
      expect(await runRow(runId)).toMatchObject({ status: 'stopped', stopped_by: { userId: alex.userId } });
      // The sweep's own lock: one instance at a time.
      await t.redis.del('otterflo:chats:deleted-sweep');
      expect(await t.app.get(ChatSweepService).runIfFree()).toMatchObject({ runs: 0 });
      expect(await t.app.get(ChatSweepService).runIfFree()).toBeNull();
    });

    it("archives its files under the deletion's lock, makes no root after it, and the sweep retries what failed", async () => {
      const chat = await newChat(alex, 'Files to archive');
      const rootId = (await alex.agent.post(`/v1/chats/${chat.id}/files-token`).expect(200)).body.rootId as string;
      // Ending its sessions failing doesn't keep its files from being archived.
      const sessions = t.app.get(SessionsService);
      const endChat = vi.spyOn(sessions, 'endChat').mockRejectedValueOnce(new Error('Redis is down'));
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      expect(endChat).toHaveBeenCalledTimes(1);
      endChat.mockRestore();
      expect(t.storage.nodes.get(rootId)?.deleted).toBe(true);
      expect((await t.db.query(`SELECT files_archived_at FROM chats WHERE id = $1`, [chat.id])).rows[0].files_archived_at).not.toBeNull();

      // Storage missed it: the sweep archives it again, and notes it.
      t.storage.nodes.get(rootId)!.deleted = false;
      await t.db.query(`UPDATE chats SET files_archived_at = NULL WHERE id = $1`, [chat.id]);
      expect((await t.app.get(ChatsService).sweepDeleted()).roots).toBeGreaterThanOrEqual(1);
      expect(t.storage.nodes.get(rootId)?.deleted).toBe(true);
      expect((await t.db.query(`SELECT files_archived_at FROM chats WHERE id = $1`, [chat.id])).rows[0].files_archived_at).not.toBeNull();

      // No root, and no token to write one, for a chat deleted before its first file.
      const bare = await newChat(alex, 'No files yet');
      await alex.agent.delete(`/v1/chats/${bare.id}`).expect(204);
      const files = t.app.get(ChatFilesService) as unknown as { makeRoot(chat: Json, actor: Json): Promise<string> };
      await expect(files.makeRoot({ id: bare.id, workspaceId: ws }, actorOf(alex))).rejects.toMatchObject({ status: 404 });
      expect((await t.db.query(`SELECT files_root_id FROM chats WHERE id = $1`, [bare.id])).rows[0].files_root_id).toBeNull();
    });

    it("expires its runs' waiting cards, a write to an app account's included, and answers one with 404", async () => {
      const chat = await newChat(alex, 'Cards waiting');
      const runId = await ask(alex, chat.id, 'Ask me first.');
      const card = async (plugin: Json | null) =>
        (
          await t.db.query(
            `INSERT INTO approvals (id, run_id, workspace_id, requested_for, tool, title, details, input, source, plugin, expires_at)
             VALUES (gen_random_uuid(), $1, $2, $3, 'write_file', 'Save plan.md', 'Otterflo wants to save /General/plan.md.', '{}', 'mcp', $4, now() + interval '1 day') RETURNING id`,
            [runId, ws, alex.userId, plugin ? JSON.stringify(plugin) : null],
          )
        ).rows[0].id as string;
      const plain = await card(null);
      const write = await card({ accountId: randomUUID(), handle: '@acme', items: [] });
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      const statusOf = async (id: string) => (await t.db.query(`SELECT status FROM approvals WHERE id = $1`, [id])).rows[0].status as string;
      // The run's stop cancels a plain card too, whichever comes first; a write to an app account waits past its run, so only the deletion ends it.
      expect(['expired', 'canceled']).toContain(await statusOf(plain));
      expect(await statusOf(write)).toBe('expired');
      await t.db.query(`UPDATE approvals SET status = 'pending', decided_at = NULL WHERE id = $1`, [write]);
      await alex.agent.post(`/v1/approvals/${write}`).send({ decision: 'allow_once' }).expect(404);
      await alex.agent.get(`/v1/approvals/${write}`).expect(404);
    });

    it('takes a waiting spend request with it, and lets one being decided finish', async () => {
      const budget = (await alex.agent.put(`/v1/workspaces/${ws}/budgets`).send({ scope: 'workspace', limitCents: 10_000_000 }).expect(200)).body as Json;
      try {
        const chat = await newChat(alex, 'Over budget');
        const request = async (status: string) =>
          (
            await t.db.query(
              `INSERT INTO spend_requests (workspace_id, asked_by, budget_id, month, kind, chat_id, start, status, expires_at)
               VALUES ($1, $2, $3, date_trunc('month', now())::date, 'chat', $4, $5, $6, now() + interval '7 days') RETURNING id`,
              [ws, alex.userId, budget.id, chat.id, JSON.stringify({ kind: 'chat', chatId: chat.id, content: 'Go on.', attachments: [], agent: null, model: null }), status],
            )
          ).rows[0].id as string;
        const pending = await request('pending');
        const deciding = await request('deciding');
        await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
        const left = (await t.db.query(`SELECT id FROM spend_requests WHERE id = ANY($1::uuid[])`, [[pending, deciding]])).rows as Json[];
        expect(left.map((row) => row.id)).toEqual([deciding]);
      } finally {
        await alex.agent.delete(`/v1/workspaces/${ws}/budgets/${budget.id}`).expect(204);
      }
    });

    it("turns off its pull requests' watches, and GitHub's webhooks and watch tools skip it", async () => {
      const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
      const mountId = randomUUID();
      await t.db.query(
        `INSERT INTO repo_mounts (id, workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id) VALUES ($1, $2, $3, 'web', 'acme/web', '1001', 'main', '42')`,
        [mountId, ws, general.id],
      );
      const chat = await newChat(alex, 'Watched PR');
      const branch = `otterflo/chat-${chat.id.slice(0, 8)}`;
      await t.db.query(
        `INSERT INTO github_task_branches (workspace_id, mount_id, chat_id, branch, base_branch, started_by, watch, watch_pending, watch_due_at)
         VALUES ($1, $2, $3, $4, 'main', $5, true, '[]', now())`,
        [ws, mountId, chat.id, branch, alex.userId],
      );
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      expect((await t.db.query(`SELECT watch, watch_stopped_reason, watch_pending FROM github_task_branches WHERE chat_id = $1`, [chat.id])).rows[0]).toEqual({
        watch: false,
        watch_stopped_reason: 'turned_off',
        watch_pending: null,
      });
      const webhooks = t.app.get(GithubWebhooksService) as unknown as { linkChatBranch(mount: Json, branch: string, prefix: string, pull: Json): Promise<unknown> };
      expect(await webhooks.linkChatBranch({ id: mountId, workspaceId: ws, teamId: general.id, defaultBranch: 'main' }, `${branch}-x`, chat.id.slice(0, 8), {})).toBeNull();
      const tools = t.app.get(GithubToolsService) as unknown as { mayWatch(caller: Json, row: Json): Promise<boolean> };
      expect(await tools.mayWatch({ actor: { userId: alex.userId } }, { workspaceId: ws, chatId: chat.id, startedBy: alex.userId })).toBe(false);
    });

    it('keeps a deleted chat out of the Inbox and the pin limit, refuses a run actor, and a mark is never pinned and archived', async () => {
      const chat = await newChat(alex, 'Requested');
      await alex.agent.delete(`/v1/chats/${chat.id}`).expect(204);
      // A request written as it was deleted.
      await t.db.query(
        `INSERT INTO chat_access_requests (chat_id, workspace_id, requester_id, access, expires_at) VALUES ($1, $2, $3, 'view', now() + interval '7 days')`,
        [chat.id, ws, reese.userId],
      );
      const inbox = (await alex.agent.get(`/v1/workspaces/${ws}/inbox/access-requests`).expect(200)).body as Json[];
      expect(inbox.map((item) => item.chat?.id)).not.toContain(chat.id);

      // Pins of chats Sam can't read don't count toward his 20.
      const others = [];
      for (let index = 0; index < 20; index++) others.push(await newChat(alex, `Not Sam's ${index}`));
      for (const other of others) {
        await t.db.query(`INSERT INTO chat_marks (chat_id, user_id, workspace_id, pinned_at) VALUES ($1, $2, $3, now())`, [other.id, sam.userId, ws]);
      }
      const mine = await newChat(sam, 'Sam can pin this');
      await sam.agent.put(`/v1/chats/${mine.id}/pin`).expect(200);

      // Never pinned and archived at once.
      await expect(
        t.db.query(`INSERT INTO chat_marks (chat_id, user_id, workspace_id, pinned_at, archived_at) VALUES ($1, $2, $3, now(), now())`, [mine.id, alex.userId, ws]),
      ).rejects.toMatchObject({ code: '23514' });

      // An agent run never deletes a chat, even its person's.
      const run = { id: randomUUID(), agent: { id: 'otterflo', name: 'Otterflo' }, expiresAt: new Date(Date.now() + 60_000) };
      await expect(t.app.get(ChatsService).delete({ ...actorOf(sam), run }, mine.id)).rejects.toMatchObject({ status: 403 });
      await sam.agent.get(`/v1/chats/${mine.id}`).expect(200);
    });

    it('refuses to revert its migration while deleted chats exist', async () => {
      const runner = t.app.get(DataSource).createQueryRunner();
      await runner.startTransaction();
      try {
        await expect(new ChatPinArchiveDelete1796396260237().down(runner)).rejects.toThrow(/were deleted: reverting this migration would bring them back/);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
      expect((await t.db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'chats' AND column_name = 'deleted_at'`)).rows).toHaveLength(1);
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

    it('asks before every delete_chat on a card that names the chat, and deletes once the person allows it', async () => {
      const chat = await newChat(sam, 'Delete over MCP');
      await t.db.query(`INSERT INTO chat_members (chat_id, user_id, workspace_id, access) VALUES ($1, $2, $3, 'view'), ($1, $4, $3, 'view')`, [chat.id, reese.userId, ws, dana.userId]);
      // Ask or Off only: no rule, not even the person's own Allowed or a workspace's `*`, skips the card.
      expect((await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'delete_chat', rule: 'allowed', personal: true }).expect(400)).body.error.message).toBe(
        'delete_chat can only be Ask or Off: deleting a chat for everyone asks each time.',
      );
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: '*', rule: 'allowed' }).expect(200);
      try {
        const client = await connect(sam.key);
        const asked = jsonOf(await callTool(client, 'delete_chat', { chatId: chat.id }));
        expect(asked).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
        await sam.agent.get(`/v1/chats/${chat.id}`).expect(200);
        const cards = (await sam.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[];
        expect(cards.find((card) => card.id === asked.approvalId)).toMatchObject({
          tool: 'delete_chat',
          title: 'Delete “Delete over MCP”, shared with 2 people',
          details: expect.stringMatching(/^.+ wants to delete “Delete over MCP” for everyone: it's shared with 2 people\. It can't be undone\.$/),
        });
        await sam.agent.post(`/v1/approvals/${asked.approvalId}`).send({ decision: 'allow_once' }).expect(200);
        const deleted = jsonOf(await callTool(client, 'check_approval', { approvalId: asked.approvalId }));
        expect(deleted).toMatchObject({ deleted: true, chatId: chat.id, title: 'Delete over MCP' });
        await sam.agent.get(`/v1/chats/${chat.id}`).expect(404);

        // A chat they may not delete makes no card: the call refuses it, as the route does.
        const alexs = await newChat(alex, 'Alex keeps this');
        await share(alexs.id, [[sam, 'reply']]);
        const refused = await callTool(client, 'delete_chat', { chatId: alexs.id });
        expect(refused).toMatchObject({ isError: true, content: [{ text: "Only the chat's creator, or an owner or admin, can delete it." }] });
        const after = (await sam.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[];
        expect(after.filter((card) => card.tool === 'delete_chat')).toEqual([]);
      } finally {
        await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/*?personal=false`).expect(204);
      }
    });

    it("names a chat an owner or admin can't open by its creator on the card", async () => {
      const chat = await newChat(reese, 'Reese private');
      const client = await connect(dana.key);
      const asked = jsonOf(await callTool(client, 'delete_chat', { chatId: chat.id }));
      const card = ((await dana.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[]).find((row) => row.id === asked.approvalId);
      expect(card?.title).toBe("Delete a chat by Reese Lane you can't open");
      expect(card?.details).toContain("It isn't shared with anyone.");
      await dana.agent.post(`/v1/approvals/${asked.approvalId}`).send({ decision: 'deny' }).expect(200);
      await reese.agent.get(`/v1/chats/${chat.id}`).expect(200);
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
