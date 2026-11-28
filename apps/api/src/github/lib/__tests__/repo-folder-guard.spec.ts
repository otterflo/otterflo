import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceFiles } from '../../../mcp/lib/workspace-files.js';
import { guardRepoFolders } from '../repo-folder-guard.js';

describe("Otterflo's file tools inside repo folders", () => {
  const files = () => {
    const writeFile = vi.fn(async (input: { path: string }) => ({ path: input.path, version: 1, size: 1, created: true }));
    const restoreVersion = vi.fn(async (input: { path: string; version: number }) => ({ path: input.path, version: 2, restoredFrom: input.version }));
    return { writeFile, restoreVersion, readFile: vi.fn() } as unknown as WorkspaceFiles & { writeFile: typeof writeFile; restoreVersion: typeof restoreVersion };
  };
  const refusal = async (path: string) =>
    path.toLowerCase().startsWith('/engineering/app/') ? 'The folder is the GitHub repo acme/app. Change them in your checkout at /workspace/app.' : null;

  it('refuses writes and restores inside a repo folder, pointing to the checkout, and never reaches storage', async () => {
    const plain = files();
    const { writeFile, restoreVersion } = plain;
    const guarded = guardRepoFolders(plain, refusal);
    await expect(guarded.writeFile({ path: '/Engineering/app/README.md', content: 'x' })).rejects.toThrow('Change them in your checkout at /workspace/app.');
    await expect(guarded.restoreVersion({ path: '/Engineering/App/src/a.ts', version: 1 })).rejects.toThrow(/GitHub repo acme\/app/);
    expect(writeFile).not.toHaveBeenCalled();
    expect(restoreVersion).not.toHaveBeenCalled();
  });

  it('lets every other write through as it was', async () => {
    const plain = files();
    const guarded = guardRepoFolders(plain, refusal);
    await expect(guarded.writeFile({ path: '/Engineering/app-notes.md', content: 'x' })).resolves.toMatchObject({ created: true });
    await expect(guarded.restoreVersion({ path: '/Engineering/notes.md', version: 3 })).resolves.toMatchObject({ restoredFrom: 3 });
  });
});
