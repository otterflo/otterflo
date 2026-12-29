import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { readerFor } from '../../../sharing/lib/hidden-parts.js';
import { ChatWorkService } from '../chat-work.service.js';

const WORKSPACE = '22222222-2222-4222-8222-222222222222';
const id = (kind: number, n: number) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAM: Actor = { userId: id(1, 1), name: 'Sam Taylor', email: 'sam@acme.example', image: null, apiKey: null, activeWorkspaceId: WORKSPACE } as Actor;
const TEAM = { id: id(2, 1), name: 'Engineering', key: 'ENG', rootId: id(3, 1) };
const CLOSED = { id: id(2, 2), name: 'Finance', key: 'FIN', rootId: id(3, 2) };

/** The service over `count` chats, each with two branches and three runs of its own, `others` people in the nth, and the SQL it asked. */
function service(count: number, others: (n: number) => number = () => 0) {
  const chats = Array.from({ length: count }, (_, n) => ({ id: id(4, n), focus: null, memberCount: others(n) }));
  const query = vi.fn(async (sql: string, _params: unknown[]) => {
    if (sql.includes('"chat_messages"')) return (_params[0] as string[]).map((chatId) => ({ chat_id: chatId, author_user_id: id(1, 2), author_name: 'Riley Moore', text: `About ${chatId}`, created_at: '2026-12-26T10:00:00Z' }));
    if (sql.includes('"github_task_branches"')) {
      return chats.flatMap((chat, n) => [1, 2].map((k) => ({ id: id(5, n * 2 + k), chat_id: chat.id, branch: `otterflo/chat-${n}`, mount_id: id(6, k), repo: `acme/api-${k}`, path: `/Engineering/api-${k}`, node_id: null, team_id: TEAM.id, readable: true, created_at: '2026-12-20T00:00:00Z', turn_run_id: null, turn_at: null, push_run_id: null, push_at: null, files: null, pr_number: null, pr_state: null })));
    }
    if (sql.includes('FROM "runs" r')) {
      return chats.flatMap((chat, n) => [1, 2, 3].map((k) => ({ chat_id: chat.id, started_by: SAM.userId, created_at: `2026-12-2${k}T00:00:00Z`, changed_files: [], files: [{ nodeId: id(7, n * 3 + k), added: k, removed: 0 }], missing: [] })));
    }
    if (sql.includes('"search_documents"')) return (_params[0] as string[]).map((nodeId) => ({ node_id: nodeId, root_id: TEAM.rootId, path: `/Engineering/${nodeId}.md` }));
    throw new Error(`Unexpected query: ${sql}`);
  });
  // Each read's own transaction: what it set before it read, if anything.
  const settings: string[][] = [];
  const transaction = async (work: (tx: unknown) => Promise<unknown>) => {
    const own: string[] = [];
    return work({
      query: async (sql: string, params: unknown[]) => {
        if (sql.startsWith('SET LOCAL ')) return void own.push(sql);
        settings.push([...own]);
        return query(sql, params);
      },
    });
  };
  const list = vi.fn(async () => chats);
  const shareRoots = { teams: vi.fn(async () => [TEAM, CLOSED]), reader: vi.fn(async (_ws: string, _user: string, teams: (typeof TEAM)[]) => readerFor(teams, { all: false, roots: new Set([TEAM.rootId]) })) };
  return { work: new ChatWorkService({ transaction } as never, { list } as never, shareRoots as never), query, settings, list, shareRoots, chats };
}

describe('ChatWorkService', () => {
  it('asks the database the same few times for one chat and for a full list', async () => {
    const one = service(1);
    const full = service(500);
    expect((await one.work.list(SAM, WORKSPACE)).items).toHaveLength(1);
    const { items } = await full.work.list(SAM, WORKSPACE);
    // In the list's order, whatever order the rows came in.
    expect(items.map((item) => item.chatId)).toEqual(full.chats.map((chat) => chat.id));
    expect(items[7]).toMatchObject({ about: { kind: 'file', nodeId: id(7, 24) }, changes: { added: 3, removed: 0, files: 1 } });
    expect(one.query).toHaveBeenCalledTimes(3);
    expect(full.query).toHaveBeenCalledTimes(3);
    // With other people in them, one more for all of them: what was typed last.
    const shared = [service(1, () => 1), service(500, () => 40)];
    for (const { work, query } of shared) {
      await work.list(SAM, WORKSPACE);
      expect(query).toHaveBeenCalledTimes(4);
    }
    for (const { query, settings, list, shareRoots } of [one, full, ...shared]) {
      // Compiling them would take Postgres longer than reading: 270 ms of 300 with 500 chats.
      expect(settings).toEqual(query.mock.calls.map(() => ['SET LOCAL jit = off']));
      expect(list).toHaveBeenCalledTimes(1);
      expect(shareRoots.teams).toHaveBeenCalledTimes(1);
      expect(shareRoots.reader).toHaveBeenCalledTimes(1);
    }
  });

  it('reads what was typed last in the chats with other people only, and answers a chat that has nothing else to say', async () => {
    const { work, query, chats } = service(3, (n) => (n === 1 ? 2 : 0));
    const { items } = await work.list(SAM, WORKSPACE);
    const asked = query.mock.calls.filter(([sql]) => sql.includes('"chat_messages"'));
    expect(asked.map(([, params]) => params[0])).toEqual([[chats[1]!.id]]);
    expect(items.map((item) => item.lastMessage)).toEqual([null, { authorId: id(1, 2), authorName: 'Riley Moore', text: `About ${chats[1]!.id}`, at: new Date('2026-12-26T10:00:00Z') }, null]);

    // Nothing worked on in any of them.
    query.mockImplementation(async (sql, params) => (sql.includes('"chat_messages"') ? [{ chat_id: (params[0] as string[])[0], author_user_id: id(1, 2), author_name: 'Riley Moore', text: 'Thanks', created_at: '2026-12-26T10:00:00Z' }] : []));
    expect(await work.list(SAM, WORKSPACE)).toEqual({
      items: [{ chatId: chats[1]!.id, about: null, changes: null, pullRequest: null, lastMessage: { authorId: id(1, 2), authorName: 'Riley Moore', text: 'Thanks', at: new Date('2026-12-26T10:00:00Z') } }],
    });
  });

  it('looks for repos and files in the folders the reader can open, and nowhere else', async () => {
    const { work, query } = service(2);
    await work.list(SAM, WORKSPACE);
    for (const [, params] of query.mock.calls) expect(JSON.stringify(params)).not.toContain(CLOSED.rootId);
    expect(query.mock.calls.filter(([, params]) => JSON.stringify(params).includes(TEAM.rootId))).toHaveLength(2);
  });

  it('asks nothing more for a person with no chats', async () => {
    const { work, query, shareRoots } = service(0);
    expect(await work.list(SAM, WORKSPACE)).toEqual({ items: [] });
    expect(query).not.toHaveBeenCalled();
    expect(shareRoots.teams).not.toHaveBeenCalled();
  });
});
