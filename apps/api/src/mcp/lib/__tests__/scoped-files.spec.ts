import { describe, expect, it } from 'vitest';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import { ToolError } from '../paths.js';
import { ScopedWorkspaceFiles } from '../workspace-files.js';

/** A storage session that fails the test if anything reaches it. */
const untouched = new Proxy({}, { get: () => () => Promise.reject(new Error('storage was called')) }) as unknown as StorageSession;

describe('ScopedWorkspaceFiles', () => {
  const files = new ScopedWorkspaceFiles(untouched, '/General/Company');

  it('refuses writes and restores outside its folder before reaching storage', async () => {
    for (const path of ['/General/notes.md', '/General/Company', '/General/Company-old/a.md', '/Sales/Company/a.md', 'General/notes.md', '/General//notes.md']) {
      await expect(files.writeFile({ path, content: 'x' }), path).rejects.toThrow(new ToolError('This run can only change files in /General/Company.'));
      await expect(files.restoreVersion({ path, version: 1 }), path).rejects.toThrow(ToolError);
    }
    await expect(files.writeFile({ path: '/General/Company/../notes.md', content: 'x' })).rejects.toThrow(/cannot contain/);
  });

  it('lets writes inside its folder through', async () => {
    await expect(files.writeFile({ path: '/General/Company/voice.md', content: 'x' })).rejects.toThrow(/storage was called/);
    await expect(files.writeFile({ path: 'General//Company/brand/colours.md', content: 'x' })).rejects.toThrow(/storage was called/);
  });
});
