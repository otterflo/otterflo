import { describe, expect, it, vi } from 'vitest';
import { RepoChangesService } from '../repo-changes.service.js';

const WORKSPACE = '22222222-2222-4222-8222-222222222222';
const id = (kind: number, n: number) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SAM = id(1, 1);
const ALEX = id(1, 2);
const ROOT = id(3, 1);
const FROM = new Date('2026-12-25T00:00:00.000Z');
const AT = '2026-12-26T10:00:00.000Z';

/** The service over `count` chats with a branch each in the repo at `path`, every other one Alex's, and the SQL it asked. */
function service(count: number, path = '/Engineering/api') {
  const branches = Array.from({ length: count }, (_, n) => ({ id: id(5, n), chat_id: id(4, n) }));
  const query = vi.fn(async (sql: string, params: unknown[]) => {
    if (sql.startsWith('SELECT b."id", b."chat_id"')) return branches;
    if (sql.startsWith('SELECT c."id" FROM "chats"')) return branches.filter((_, n) => n % 2 === 0).map((branch) => ({ id: branch.chat_id }));
    if (sql.includes('jsonb_path_query_array')) return branches.map((branch) => ({ id: branch.id, count: 2, subjects: [['Answer Retry-After']] }));
    if (sql.includes('"git_branch_snapshots"')) {
      return branches.map((branch, n) => ({ ...branch, task_id: null, branch: 'otterflo/chat-4f0e2a77-why-we-lose-customers', mount_id: id(6, 1), repo: 'acme/api', path, node_id: null, team_id: id(2, 1), readable: n % 2 === 0, created_at: AT, turn_run_id: id(7, n), turn_at: AT, push_run_id: null, push_at: null, additions: 5, deletions: 1, files: 2, pr_number: null, pr_state: null }));
    }
    if (sql.includes('FROM "runs" r')) return (params[0] as string[]).map((run, n) => ({ id: run, agent: { id: 'claude-code', name: 'Claude Code', version: 'x' }, started_by: n % 2 ? ALEX : SAM, person_name: n % 2 ? 'Alex Morgan' : 'Sam Taylor' }));
    if (sql.startsWith('SELECT "id", "title", "created_by" FROM "chats"')) return branches.map((branch, n) => ({ id: branch.chat_id, title: 'Why we lose customers', created_by: n % 2 ? ALEX : SAM }));
    throw new Error(`Unexpected query: ${sql}`);
  });
  return { changes: new RepoChangesService({ query } as never), query };
}

describe('RepoChangesService', () => {
  const reader = { userId: SAM, roots: new Set([ROOT]) };

  it('asks the database the same few times for one branch and for a hundred', async () => {
    const one = service(1);
    const full = service(100);
    expect(await one.changes.since(WORKSPACE, reader, FROM)).toHaveLength(1);
    expect(await full.changes.since(WORKSPACE, reader, FROM)).toHaveLength(100);
    expect(one.query).toHaveBeenCalledTimes(6);
    expect(full.query).toHaveBeenCalledTimes(6);
  });

  it('asks once when no repo got new work', async () => {
    const { changes, query } = service(0);
    expect(await changes.since(WORKSPACE, reader, FROM)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('leaves out a repo under a hidden folder, as the tree does', async () => {
    expect(await service(2, '/Engineering/.tools/api').changes.since(WORKSPACE, reader, FROM)).toEqual([]);
  });

  it("names the chat and its branch on the reader's own only", async () => {
    const [own, theirs] = await service(2).changes.since(WORKSPACE, reader, FROM);
    expect(own).toEqual({
      id: id(5, 0),
      repo: 'acme/api',
      name: 'api',
      path: '/Engineering/api',
      nodeId: null,
      mountId: id(6, 1),
      teamId: id(2, 1),
      branch: 'otterflo/chat-4f0e2a77-why-we-lose-customers',
      title: 'Answer Retry-After',
      agent: { id: 'claude-code', name: 'Claude Code' },
      person: { userId: SAM, name: 'Sam Taylor' },
      chatId: id(4, 0),
      added: 5,
      removed: 1,
      files: 2,
      commits: 2,
      pullRequest: null,
      at: AT,
    });
    expect(theirs).toEqual({ ...own, id: id(5, 1), branch: null, chatId: null, person: { userId: ALEX, name: 'Alex Morgan' } });
    expect(JSON.stringify(theirs).toLowerCase()).not.toMatch(/customers|4f0e2a77/);
  });
});
