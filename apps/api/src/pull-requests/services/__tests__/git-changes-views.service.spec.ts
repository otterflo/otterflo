import { describe, expect, it } from 'vitest';
import { GitViewsService } from '../../../git-changes/services/git-views.service.js';
import { GitChangesPullViews } from '../git-changes-views.service.js';

/** GitViewsService over an in-memory git_file_views table: the adapter's only dependency. */
function harness() {
  const rows = new Map<string, { path: string; blob_sha: string }>();
  const key = (params: unknown[]) => (params as string[]).slice(0, 4).join('\0');
  const dataSource = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.startsWith('INSERT INTO "git_file_views"')) rows.set(key(params), { path: params[3] as string, blob_sha: params[4] as string });
      else if (sql.startsWith('DELETE FROM "git_file_views"')) rows.delete(key(params));
      else if (sql.includes('FROM "git_file_views"')) {
        const [user, mount, branch] = params as string[];
        return [...rows.entries()].filter(([k]) => k.startsWith(`${user}\0${mount}\0${branch}\0`)).map(([, row]) => row);
      }
      return [];
    },
  };
  const views = new GitViewsService(dataSource as never, {} as never);
  return { adapter: new GitChangesPullViews(views), views };
}

const at = { userId: 'u-alex', mountId: 'm-web', branch: 'otterflo/chat-rate-limit' };

describe('GitChangesPullViews (PULL_VIEWS over stream D)', () => {
  it('marks a file viewed at its blob, and reads it back viewed until the blob changes', async () => {
    const { adapter } = harness();
    expect(await adapter.mark({ ...at, path: 'src/a.ts', blobSha: 'b1', viewed: true })).toEqual({ viewed: true, stale: false });
    expect(await adapter.marks({ ...at, files: [{ path: 'src/a.ts', blobSha: 'b1' }, { path: 'src/b.ts', blobSha: 'b9' }] })).toEqual({ 'src/a.ts': { viewed: true, stale: false } });
    expect(await adapter.marks({ ...at, files: [{ path: 'src/a.ts', blobSha: 'b2' }] })).toEqual({ 'src/a.ts': { viewed: false, stale: true } });
  });

  it('unmarks, and keeps marks per branch', async () => {
    const { adapter } = harness();
    await adapter.mark({ ...at, path: 'src/a.ts', blobSha: 'b1', viewed: true });
    expect(await adapter.marks({ ...at, branch: 'other', files: [{ path: 'src/a.ts', blobSha: 'b1' }] })).toEqual({});
    expect(await adapter.mark({ ...at, path: 'src/a.ts', blobSha: 'b1', viewed: false })).toEqual({ viewed: false, stale: false });
    expect(await adapter.marks({ ...at, files: [{ path: 'src/a.ts', blobSha: 'b1' }] })).toEqual({});
  });

  it('shares the marks the task Code tab sets through GitViewsService, a file without a blob included', async () => {
    const { adapter, views } = harness();
    await views.mark(at.userId, at.mountId, { branch: at.branch, path: 'src/c.ts', viewed: true, blobSha: 'c1' });
    await adapter.mark({ ...at, path: 'img/logo.bin', blobSha: '', viewed: true });
    expect(await adapter.marks({ ...at, files: [{ path: 'src/c.ts', blobSha: 'c1' }, { path: 'img/logo.bin', blobSha: null }] })).toEqual({
      'src/c.ts': { viewed: true, stale: false },
      'img/logo.bin': { viewed: true, stale: false },
    });
  });
});
