import { describe, expect, it } from 'vitest';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import { ToolError } from '../paths.js';
import { guardRefusal, ScopedWorkspaceFiles } from '../workspace-files.js';

/** A storage session that fails the test if anything reaches it. */
const untouched = new Proxy({}, { get: () => () => Promise.reject(new Error('storage was called')) }) as unknown as StorageSession;

describe('ScopedWorkspaceFiles', () => {
  const files = new ScopedWorkspaceFiles(untouched, { path: '/General/Company' });

  it('refuses writes and restores outside its folder before reaching storage', async () => {
    for (const path of ['/General/notes.md', '/General/Company', '/General/Company-old/a.md', '/Sales/Company/a.md', 'General/notes.md', '/General//notes.md']) {
      await expect(files.writeFile({ path, content: 'x' }), path).rejects.toThrow(new ToolError('This run can only change files in /General/Company.'));
      await expect(files.restoreVersion({ path, version: 1 }), path).rejects.toThrow(ToolError);
    }
    await expect(files.writeFile({ path: '/General/Company/../notes.md', content: 'x' })).rejects.toThrow(/cannot contain/);
  });

  it('lets writes inside its folder through', async () => {
    await expect(files.writeFile({ path: '/General/Company/voice.md', content: 'x' })).rejects.toThrow(/storage was called/);
    await expect(files.writeFile({ path: 'General//Company/brand/colors.md', content: 'x' })).rejects.toThrow(/storage was called/);
  });

  describe('kept to one file (a fix run)', () => {
    const one = new ScopedWorkspaceFiles(untouched, { path: '/Marketing/tasks/MKT-1.md', file: true });

    it('refuses every other path before reaching storage', async () => {
      for (const path of ['/Marketing/tasks/MKT-2.md', '/Marketing/tasks/mkt-1.md', '/Marketing/tasks', '/Marketing/tasks/MKT-1.md/x', '/Marketing/project.md']) {
        await expect(one.writeFile({ path, content: 'x' }), path).rejects.toThrow(new ToolError('This run can only change /Marketing/tasks/MKT-1.md.'));
        await expect(one.restoreVersion({ path, version: 1 }), path).rejects.toThrow(ToolError);
      }
    });

    it('lets writes and restores of the file itself through', async () => {
      await expect(one.writeFile({ path: '/Marketing/tasks/MKT-1.md', content: 'x' })).rejects.toThrow(/storage was called/);
      await expect(one.writeFile({ path: 'Marketing//tasks/MKT-1.md', content: 'x' })).rejects.toThrow(/storage was called/);
      await expect(one.restoreVersion({ path: '/Marketing/tasks/MKT-1.md', version: 2 })).rejects.toThrow(/storage was called/);
    });
  });

  // contracts/agent-swarms.md, "Files, scopes and conflicts".
  describe("kept to a helper's scope", () => {
    const helper = new ScopedWorkspaceFiles(untouched, { helper: { write: ['/Engineering/web/pricing', '/Engineering/copy/pricing.md'], shared: ['/Engineering/plan.md'] } });

    it('refuses writes outside its write paths with scope_outside, before reaching storage', async () => {
      for (const path of ['/Engineering/web/other.tsx', '/Engineering/web/pricing-old/a.tsx', '/Engineering/copy/other.md', '/General/notes.md']) {
        const error = (await helper.writeFile({ path, content: 'x' }).catch((caught: unknown) => caught)) as ToolError;
        expect(error, path).toBeInstanceOf(ToolError);
        expect(error.message).toBe('This helper may change only /Engineering/web/pricing and /Engineering/copy/pricing.md. Say what else needs changing in your summary.');
        expect(error.code).toBe('scope_outside');
        await expect(helper.restoreVersion({ path, version: 1 }), path).rejects.toThrow(ToolError);
      }
    });

    it('lets writes inside its write paths through, regardless of case', async () => {
      await expect(helper.writeFile({ path: '/Engineering/web/pricing/Table.tsx', content: 'x' })).rejects.toThrow(/storage was called/);
      await expect(helper.writeFile({ path: '/engineering/WEB/pricing/a/b.tsx', content: 'x' })).rejects.toThrow(/storage was called/);
      await expect(helper.writeFile({ path: '/Engineering/copy/pricing.md', content: 'x' })).rejects.toThrow(/storage was called/);
      await expect(helper.restoreVersion({ path: '/Engineering/web/pricing/Table.tsx', version: 2 })).rejects.toThrow(/storage was called/);
    });

    it('changes a shared file only with write_file and a baseVersion, never by a restore', async () => {
      const unversioned = (await helper.writeFile({ path: '/Engineering/plan.md', content: 'x' }).catch((caught: unknown) => caught)) as ToolError;
      expect(unversioned.message).toBe(
        '/Engineering/plan.md is shared with other helpers: change it only with write_file and the baseVersion you read, so nobody\'s change is overwritten.',
      );
      expect(unversioned.code).toBe('scope_outside');
      await expect(helper.restoreVersion({ path: '/Engineering/plan.md', version: 1 })).rejects.toThrow(/shared with other helpers/);
      await expect(helper.writeFile({ path: '/Engineering/plan.md', content: 'x', baseVersion: 6 })).rejects.toThrow(/storage was called/);
    });

    it("keeps a lead out of a working helper's write paths with scope_held, read at each write", async () => {
      let working = true;
      const lead = new ScopedWorkspaceFiles(untouched, {
        held: async (path) => (working && path.startsWith('/Engineering/copy') ? { helper: 'DEV-14', path: '/Engineering/copy' } : null),
      });
      const error = (await lead.writeFile({ path: '/Engineering/copy/intro.md', content: 'x' }).catch((caught: unknown) => caught)) as ToolError;
      expect(error.message).toBe("/Engineering/copy is DEV-14's until it ends. Change it once DEV-14 ended, or ask it with message_helper.");
      expect(error.code).toBe('scope_held');
      await expect(lead.writeFile({ path: '/Engineering/web/a.tsx', content: 'x' })).rejects.toThrow(/storage was called/);
      working = false;
      await expect(lead.writeFile({ path: '/Engineering/copy/intro.md', content: 'x' })).rejects.toThrow(/storage was called/);
    });

    it('reads one guard part at a time: a folder kept run is refused as before', async () => {
      expect(await guardRefusal({ folder: { path: '/General/Company' } }, '/General/notes.md')).toEqual(new ToolError('This run can only change files in /General/Company.'));
      expect(await guardRefusal({ helper: { write: ['/A'], shared: [] } }, '/A/b.md', { kind: 'other' })).toBeNull();
      // A design or a comment changes in place: never a shared file.
      expect((await guardRefusal({ helper: { write: ['/A'], shared: ['/B.md'] } }, '/B.md', { kind: 'other' }))?.code).toBe('scope_outside');
    });
  });
});
