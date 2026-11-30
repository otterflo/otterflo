import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { MountEntry } from '../../lib/mount-entries.js';
import { RepoFileToolsService, withRepoGrep } from '../repo-file-tools.service.js';

const WS = '0b9e2c1a-4f3d-4e6b-9a7c-1d2e3f4a5b6c';
const MOUNT: MountEntry = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: WS,
  teamId: 'team-eng',
  rootId: 'root-eng',
  path: '/Engineering/web',
  repo: 'acme/web',
  defaultBranch: 'main',
  installationId: '9001',
};
const actor = { userId: 'u-alex' } as Actor;

/** The service over a database that holds one mount and, for the task, a pushed branch. */
function service(options: { branch?: string | null; canRead?: boolean } = {}) {
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM "repo_mounts"')) {
        return [{ id: MOUNT.id, team_id: MOUNT.teamId, root_id: MOUNT.rootId, team_name: 'Engineering', subpath: 'web', repo: MOUNT.repo, default_branch: 'main', installation_id: '9001' }];
      }
      if (sql.includes('FROM "github_task_branches"')) return options.branch ? [{ branch: options.branch }] : [];
      return [];
    }),
  };
  const reads = {
    canRead: vi.fn(async () => options.canRead ?? true),
    tree: vi.fn(async (_actor: Actor, _id: string, query: { ref?: string; path?: string }) => ({ ref: query.ref, sha: 'abc', path: query.path ?? '', lastCommit: null, entries: [], total: 0, nextCursor: null })),
    file: vi.fn(async (_actor: Actor, _id: string, query: { ref?: string; path?: string }) => ({ ref: query.ref, sha: 'abc', path: query.path, size: 3, binary: false, text: 'one', truncated: false, change: null, addedLines: [] })),
  };
  return { tools: new RepoFileToolsService(db as never, reads as never), reads };
}

const context = (input: { task?: string | null; teamRootId?: string | null } = {}) => ({
  actor,
  workspaceId: WS,
  run: async () => (input.task ? { kind: 'task', taskId: input.task } : null),
  teamRootId: async () => input.teamRootId ?? null,
});

describe('RepoFileToolsService', () => {
  it('finds the mount a path is at or inside, any case', async () => {
    const { tools } = service();
    expect(await tools.at(WS, '/engineering/WEB/src/a.ts')).toMatchObject({ mount: { id: MOUNT.id }, inner: 'src/a.ts' });
    expect(await tools.at(WS, '/Engineering/web')).toMatchObject({ inner: '' });
    expect(await tools.at(WS, '/Engineering/website')).toBeNull();
  });

  it("reads a task run's branch once it is on GitHub, else the default branch", async () => {
    const pushed = service({ branch: 'otterflo/ENG-1-add-csv-export' });
    const at = (await pushed.tools.at(WS, '/Engineering/web/README.md'))!;
    expect((await pushed.tools.read(context({ task: 'ENG-1' }), at)).meta.ref).toBe('otterflo/ENG-1-add-csv-export');
    expect((await pushed.tools.read(context(), at)).meta.ref).toBe('main');
    const notYet = service({ branch: null });
    expect((await notYet.tools.read(context({ task: 'ENG-1' }), at)).meta.ref).toBe('main');
  });

  it("keeps a task run to its team's folder", async () => {
    const { tools, reads } = service();
    const at = (await tools.at(WS, '/Engineering/web/README.md'))!;
    await expect(tools.read(context({ teamRootId: 'root-marketing' }), at)).rejects.toEqual(new ToolError('Nothing at /Engineering/web/README.md.'));
    expect(reads.file).not.toHaveBeenCalled();
  });

  it("names the repos a grep on a folder around them didn't search, only those the person reads", async () => {
    const { tools } = service();
    const grep = vi.fn(async (_input: { pattern: string; path?: string }) => ({ matches: [], truncated: false }));
    const wrapped = withRepoGrep({ grep }, tools, context());
    expect(await wrapped.grep({ pattern: 'x', path: '/Engineering' })).toMatchObject({ reposNotSearched: [{ path: '/Engineering/web', repo: 'acme/web' }] });
    const hidden = withRepoGrep({ grep }, service({ canRead: false }).tools, context());
    expect(await hidden.grep({ pattern: 'x', path: '/Engineering' })).toEqual({ matches: [], truncated: false });
  });
});
