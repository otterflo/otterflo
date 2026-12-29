import { describe, expect, it, vi } from 'vitest';
import { readBranchCommits, readBranchWork, repoName } from '../branch-work.js';

const WORKSPACE = '22222222-2222-4222-8222-222222222222';
const ROOT = '11111111-1111-4111-8111-111111111111';
const CHAT = '4f0e2a77-1111-4111-8111-111111111111';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-12-26T10:00:00.000Z';
const LATER = '2026-12-26T11:00:00.000Z';

/** A row as the read's SQL answers it. */
const row = (patch: Record<string, unknown> = {}) => ({
  id: id(1),
  chat_id: CHAT,
  task_id: null,
  branch: 'otterflo/chat-4f0e2a77-rate-limits',
  mount_id: id(2),
  repo: 'acme/api',
  path: '/Engineering/api',
  node_id: id(3),
  team_id: id(4),
  readable: true,
  created_at: '2026-12-26T09:00:00.000Z',
  turn_run_id: id(5),
  turn_at: AT,
  push_run_id: null,
  push_at: null,
  additions: 64,
  deletions: 21,
  files: 3,
  pr_number: null,
  pr_title: null,
  pr_state: null,
  pr_draft: false,
  pr_url: null,
  ...patch,
});
const read = async (rows: unknown[]) => (await readBranchWork(async () => rows, { workspaceId: WORKSPACE, rootIds: [ROOT], readableChatIds: [CHAT], of: { chatIds: [CHAT] } }))[0]!;

describe('readBranchWork', () => {
  it('asks nothing when there is nothing to read, or nowhere to read it', async () => {
    const query = vi.fn(async () => []);
    expect(await readBranchWork(query, { workspaceId: WORKSPACE, rootIds: [ROOT], readableChatIds: [], of: { chatIds: [] } })).toEqual([]);
    expect(await readBranchWork(query, { workspaceId: WORKSPACE, rootIds: [], readableChatIds: [CHAT], of: { chatIds: [CHAT] } })).toEqual([]);
    expect(await readBranchCommits(query, [])).toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
  });

  it("reads a branch's newest work, its lines and its pull request", async () => {
    expect(await read([row({ pr_number: 212, pr_title: 'Add Retry-After', pr_state: 'open', pr_url: 'https://github.com/acme/api/pull/212' })])).toEqual({
      id: id(1),
      chatId: CHAT,
      taskId: null,
      branch: 'otterflo/chat-4f0e2a77-rate-limits',
      mountId: id(2),
      repo: 'acme/api',
      name: 'api',
      path: '/Engineering/api',
      nodeId: id(3),
      teamId: id(4),
      readable: true,
      newest: { runId: id(5), at: new Date(AT), reported: true },
      workedAt: new Date(AT),
      counts: { added: 64, removed: 21, files: 3 },
      pullRequest: { number: 212, title: 'Add Retry-After', state: 'open', draft: false, url: 'https://github.com/acme/api/pull/212' },
    });
  });

  it('takes a later push no turn reported for the newest work, and an earlier one for none', async () => {
    const push = { push_run_id: id(6), push_at: LATER, additions: null, deletions: null, files: null };
    expect(await read([row(push)])).toMatchObject({ newest: { runId: id(6), at: new Date(LATER), reported: false }, workedAt: new Date(LATER), counts: null });
    expect(await read([row({ ...push, turn_run_id: null, turn_at: null })])).toMatchObject({ newest: { runId: id(6), reported: false } });
    expect(await read([row({ push_run_id: id(6), push_at: '2026-12-26T08:00:00.000Z' })])).toMatchObject({ newest: { runId: id(5), reported: true } });
  });

  it('goes by when the branch was made before any work on it', async () => {
    expect(await read([row({ turn_run_id: null, turn_at: null, additions: null, deletions: null, files: null })])).toMatchObject({
      newest: null,
      workedAt: new Date('2026-12-26T09:00:00.000Z'),
      counts: null,
    });
  });
});

describe('readBranchCommits', () => {
  it("answers each branch's count and its newest subjects, newest first", async () => {
    // Turns come newest first; a turn's commits are kept oldest first.
    const query = vi.fn(async (_sql: string, _params: unknown[]) => [
      { id: id(1), count: 4, subjects: [['Add a test', 'Answer Retry-After'], ['Read the limits', null]] },
      { id: id(2), count: 0, subjects: null },
    ]);
    const commits = await readBranchCommits(query, [
      { id: id(1), readable: true },
      { id: id(2), readable: false },
    ]);
    expect(commits).toEqual(
      new Map([
        [id(1), { count: 4, subjects: ['Answer Retry-After', 'Add a test', 'Read the limits'] }],
        [id(2), { count: 0, subjects: [] }],
      ]),
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![1]).toEqual([[id(1), id(2)], [true, false]]);
  });
});

describe('repoName', () => {
  it('is the name without its owner', () => {
    expect(repoName('acme/api')).toBe('api');
    expect(repoName('api')).toBe('api');
  });
});
