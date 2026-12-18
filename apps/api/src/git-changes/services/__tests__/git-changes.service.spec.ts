import { describe, expect, it } from 'vitest';
import type { BranchPush } from '../../../github/services/github-runs.service.js';
import { GitChangesService } from '../git-changes.service.js';

/** Turns of one branch: A→B, B→C, C→D, and D→E made after a forced push elsewhere. */
function service(rows: Array<{ id: string; startSha: string; endSha: string; pushedAt: Date | null }>) {
  const marked: string[] = [];
  const told: unknown[] = [];
  const turns = {
    find: async () => rows,
    update: async (where: { id: { value: string[] } }) => {
      marked.push(...where.id.value);
    },
  };
  const branches = { changesUpdated: async (_row: unknown, change: unknown) => void told.push(change) };
  const none = {} as never;
  const changes = new GitChangesService(none, turns as never, none, none, none, none, none, none, branches as never, none, none, none, none, none, none, none, none, none);
  return { changes, marked, told };
}

const push = (after: string, forced = false): BranchPush => ({
  run: { id: 'r1', workspaceId: 'w1' },
  row: { id: 'b1', workspaceId: 'w1', mountId: 'm1', taskId: null, chatId: 'c1', branch: 'otterflo/chat-1' } as never,
  repo: 'acme/api',
  before: '0'.repeat(40),
  after,
  forced,
});

describe('pushed or not', () => {
  const rows = () => [
    { id: 't3', startSha: 'C', endSha: 'D', pushedAt: null },
    { id: 't2', startSha: 'B', endSha: 'C', pushedAt: null },
    { id: 't1', startSha: 'A', endSha: 'B', pushedAt: null },
  ];

  it('marks the turn that ends at the push, and the earlier ones along its chain', async () => {
    const { changes, marked, told } = service(rows());
    await changes.markPushed(push('D'));
    expect(marked.sort()).toEqual(['t1', 't2', 't3']);
    expect(told).toEqual([{ what: 'push' }]);
  });

  it('marks nothing past where the push is', async () => {
    const { changes, marked } = service(rows());
    await changes.markPushed(push('C'));
    expect(marked.sort()).toEqual(['t1', 't2']);
  });

  it('marks only its own turn on a forced push: what it replaced is gone from GitHub', async () => {
    const { changes, marked } = service(rows());
    await changes.markPushed(push('D', true));
    expect(marked).toEqual(['t3']);
  });

  it('says nothing when no turn ends at the push, or all were marked', async () => {
    const none = service(rows());
    await none.changes.markPushed(push('Z'));
    expect(none.marked).toEqual([]);
    expect(none.told).toEqual([]);
    const already = service(rows().map((row) => ({ ...row, pushedAt: new Date() })));
    await already.changes.markPushed(push('D'));
    expect(already.marked).toEqual([]);
  });
});
