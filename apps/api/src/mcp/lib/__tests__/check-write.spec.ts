import { describe, expect, it } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import { ScopedWorkspaceFiles, WorkspaceFiles } from '../workspace-files.js';

/**
 * A storage session that resolves only: the folders and files it holds, `403` for a root its token
 * can't reach (a task run's Private), and nothing else. Nothing is ever written.
 */
function resolving(nodes: Record<string, 'file' | 'folder'>, forbidden: string[] = []): StorageSession {
  return {
    resolve: async (path: string) => {
      if (forbidden.some((root) => path === root || path.startsWith(`${root}/`))) throw new StorageError(403, 'forbidden', 'Forbidden');
      const kind = nodes[path];
      return kind ? { id: `node-${path}`, kind, path, name: path.split('/').at(-1), version: 1 } : null;
    },
  } as unknown as StorageSession;
}

// generate_image checks its saveTo so before it spends anything (contracts/model-routing.md, "Images").
describe('WorkspaceFiles.checkWrite', () => {
  const files = new WorkspaceFiles(resolving({ '/Marketing': 'folder', '/Marketing/Spring launch': 'folder', '/Marketing/hero.png': 'file', '/Marketing/brief.md': 'file' }, ['/Private']));

  it('lets a new file in a folder the caller reaches through, its missing folders too, and a file that is there', async () => {
    await expect(files.checkWrite('/Marketing/Spring launch/cover.png')).resolves.toBeUndefined();
    await expect(files.checkWrite('/Marketing/Spring launch/2027/q1/cover.png')).resolves.toBeUndefined();
    await expect(files.checkWrite('/Marketing/hero.png')).resolves.toBeUndefined();
  });

  it('refuses what a write there would refuse, before anything is written', async () => {
    await expect(files.checkWrite('/Private/cover.png')).rejects.toThrow("You don't have access to /Private/cover.png.");
    await expect(files.checkWrite('/Sales/cover.png')).rejects.toThrow('There is no team folder "Sales"');
    await expect(files.checkWrite('/Marketing/Spring launch')).rejects.toThrow('/Marketing/Spring launch is a folder.');
    await expect(files.checkWrite('/Marketing/brief.md/cover.png')).rejects.toThrow('/Marketing/brief.md is a file, not a folder.');
    await expect(files.checkWrite('/cover.png')).rejects.toThrow('Write to a file inside a team folder');
    await expect(files.checkWrite('/Marketing/AGENTS.md')).rejects.toThrow();
  });

  it("refuses a path outside a run's scope, as its writes are", async () => {
    const scoped = new ScopedWorkspaceFiles(resolving({ '/Marketing': 'folder' }), { path: '/Marketing/Spring launch' });
    await expect(scoped.checkWrite('/Marketing/cover.png')).rejects.toThrow('This run can only change files in /Marketing/Spring launch.');
    await expect(scoped.checkWrite('/Marketing/Spring launch/cover.png')).resolves.toBeUndefined();
  });
});
