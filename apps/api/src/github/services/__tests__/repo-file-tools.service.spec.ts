import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { MountEntry } from '../../lib/mount-entries.js';
import type { WorkspaceFiles } from '../../../mcp/lib/workspace-files.js';
import { RepoFileToolsService, withRepoGrep, withRepoReads } from '../repo-file-tools.service.js';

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
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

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
    // A logo in the repo, as GitHub gives its bytes; a video past the limit comes back cut.
    fileBytes: vi.fn(async (_actor: Actor, _id: string, query: { ref?: string; path?: string }, maxBytes: number) =>
      query.path === 'demo.mp4'
        ? { ref: query.ref, sha: 'abc', path: query.path, size: maxBytes + 10, bytes: Buffer.alloc(maxBytes), truncated: true }
        : { ref: query.ref, sha: 'abc', path: query.path, size: PNG.length, bytes: PNG, truncated: false },
    ),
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

  it('reads a repo file whole as base64 where read_file reads it, so fetch_file works there too', async () => {
    const { tools, reads } = service();
    const storage = { readFile: vi.fn(), readBase64: vi.fn(async () => ({ path: '/Engineering/notes.md', contentBase64: 'eA==' })), listFiles: vi.fn() };
    const files = withRepoReads(storage as unknown as WorkspaceFiles, tools, context({ task: 'ENG-1' }));
    expect(await files.readBase64({ path: '/Engineering/web/assets/logo.png' })).toEqual({
      path: '/Engineering/web/assets/logo.png',
      repo: 'acme/web',
      ref: 'main',
      sha: 'abc',
      size: PNG.length,
      mediaType: 'image/png',
      contentBase64: PNG.toString('base64'),
    });
    expect(reads.fileBytes).toHaveBeenCalledWith(actor, MOUNT.id, { ref: 'main', path: 'assets/logo.png' }, 25 * 1024 * 1024);
    // Too large, a repo's folder itself, and an Otterflo version: said plainly.
    await expect(files.readBase64({ path: '/Engineering/web/demo.mp4' })).rejects.toThrow('/Engineering/web/demo.mp4 is 25 MB; read_file gives files as base64 up to 25 MB.');
    await expect(files.readBase64({ path: '/Engineering/web' })).rejects.toThrow(/is the folder of the GitHub repo acme\/web/);
    await expect(files.readBase64({ path: '/Engineering/web/assets/logo.png', version: 2 })).rejects.toThrow(/have no Otterflo versions/);
    // Outside a repo folder, storage reads it as before.
    expect(await files.readBase64({ path: '/Engineering/notes.md' })).toEqual({ path: '/Engineering/notes.md', contentBase64: 'eA==' });
  });

  it("answers as storage does in a folder the person can't read, or outside a task run's, so nothing says a repo is there", async () => {
    for (const [options, where] of [
      [{ canRead: false }, {}],
      [{}, { task: 'MKT-1', teamRootId: 'root-marketing' }],
    ] as const) {
      const { tools, reads } = service(options);
      const nothing = (name: string) => async (input: { path?: string }) => {
        throw new ToolError(`${name}: nothing at ${input.path}`);
      };
      const storage = { listFiles: nothing('list'), readFile: nothing('read'), readBase64: nothing('base64') };
      const files = withRepoReads(storage as unknown as WorkspaceFiles, tools, context(where));
      const { grep } = withRepoGrep({ grep: nothing('grep') as (input: { pattern: string; path?: string }) => Promise<unknown> }, tools, context(where));
      for (const path of ['/Engineering/web', '/Engineering/web/README.md']) {
        await expect(files.listFiles({ path })).rejects.toThrow(`list: nothing at ${path}`);
        await expect(files.readFile({ path })).rejects.toThrow(`read: nothing at ${path}`);
        await expect(files.readFile({ path, version: 2 })).rejects.toThrow(`read: nothing at ${path}`);
        await expect(files.readBase64({ path })).rejects.toThrow(`base64: nothing at ${path}`);
        await expect(files.readBase64({ path, version: 2 })).rejects.toThrow(`base64: nothing at ${path}`);
        await expect(grep({ pattern: 'x', path })).rejects.toThrow(`grep: nothing at ${path}`);
        expect(await tools.reached(context(where), path)).toBeNull();
      }
      expect(reads.tree).not.toHaveBeenCalled();
      expect(reads.file).not.toHaveBeenCalled();
    }
    // Who reads the folder reaches the repo.
    expect(await service().tools.reached(context(), '/engineering/web/src')).toMatchObject({ mount: { id: MOUNT.id }, inner: 'src' });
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
