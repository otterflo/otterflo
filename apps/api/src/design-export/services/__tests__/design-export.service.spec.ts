import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import type { ItemGrant, RootGrants } from '../../../tokens/lib/access-token.js';
import type { ExportDesignDto } from '../../dto/design-export.dto.js';
import { DesignExportService } from '../design-export.service.js';

/* Where an export is saved: in any folder the caller can write to, their own Private included. */

const HTML = '<div data-artboard data-oid="k3f9x2ab" data-name="Sign in" style="width: 360px; height: 640px;"></div>';
/** Whose Private is whose: a private root's id is a version-8 UUID. */
const MINE = '22222222-2222-8222-8222-222222222221';
const DANAS = '22222222-2222-8222-8222-222222222222';
const WRITE = ['list', 'read', 'write'] as const;
const READ = ['list', 'read'] as const;
const folder = (id: string, rootId: string, path: string) => ({ id, parentId: null, rootId, kind: 'folder', name: path.split('/').at(-1)!, path }) as unknown as StorageNode;
const alex = { userId: 'u1' } as Actor;

/** What storage shows with a token that reaches private files (`folders`), and the grants such a token has. */
function setUp({ folders, roots = {}, items = [] }: { folders: StorageNode[]; roots?: RootGrants; items?: ItemGrant[] }) {
  const saved: string[] = [];
  // The storage service finds a private folder only with a token that names its root, or what is shared from it.
  const issue = vi.fn(async (_actor: Actor, _workspace: string, _agent?: unknown, options: { myFiles?: string } = {}) =>
    options.myFiles === 'write' ? { token: 'with-private', roots, items } : { token: 'without', roots: roots['*'] ? { '*': roots['*'] } : {}, items: [] },
  );
  const storage = {
    withToken: (token: string) => {
      const seen = token === 'with-private' ? folders : [];
      return {
        node: async (id: string) => seen.find((node) => node.id === id) ?? null,
        resolve: async (path: string) => seen.find((node) => node.path === path) ?? null,
        list: async () => ({ nodes: [] }),
        createFile: async (parentId: string, name: string) => {
          const path = `${folders.find((node) => node.id === parentId)!.path}/${name}`;
          saved.push(`${token}: ${path}`);
          return { node: { id: 'file', path } };
        },
      };
    },
  };
  const files = {
    list: async () => ({ assets: new Map() }),
    readManifest: async () => ({ manifest: { format: 1, order: [], bindings: {} } }),
    readArtboards: async () => [{ id: 'k3f9x2ab', html: HTML, tree: { name: 'Sign in', root: { label: null }, width: 360, height: 640 } }],
    /** Read when the drawing starts. */
    readKit: vi.fn(async () => null),
  };
  const designs = { designForActor: async () => ({ files, design: { name: 'Sign in' } }) };
  const service = new DesignExportService(designs as never, {} as never, {} as never, { issue } as never, storage as never);
  const save = (actor: Actor, saveTo: string) => service.export(actor, 'w', 'd', { format: 'svg', saveTo } as ExportDesignDto);
  return { save, saved, drawn: files.readKit };
}

describe('saving an export', () => {
  const own = { folders: [folder('exports', MINE, '/Private/exports')], roots: { [MINE]: [...WRITE] } };

  it('puts the files in a folder of the person’s own Private', async () => {
    const { save, saved } = setUp(own);
    await expect(save(alex, '/Private/exports')).resolves.toEqual({ kind: 'saved', files: [{ path: '/Private/exports/Sign in.svg', nodeId: 'file' }] });
    expect(saved).toEqual(['with-private: /Private/exports/Sign in.svg']);
  });

  it('never reaches it for an API key', async () => {
    const { save, saved } = setUp(own);
    await expect(save({ ...alex, apiKey: { id: 'k', name: 'Script' } } as Actor, '/Private/exports')).rejects.toMatchObject({ status: 404 });
    expect(saved).toEqual([]);
  });
});

describe('saving an export in a folder somebody shared', () => {
  const folders = [
    folder('pitch', DANAS, '/Shared with you/Pitch'),
    folder('drafts', DANAS, '/Shared with you/Pitch/Drafts'),
    folder('exports', DANAS, '/Shared with you/Pitch/Drafts/exports'),
    folder('pitch-2', DANAS, '/Shared with you/Pitch 2'),
  ];
  const item = (node: string, actions: ItemGrant['actions'], as = 'Pitch'): ItemGrant => ({ node, root: DANAS, actions: [...actions], as });

  it('works in the folder and what is in it, when it is shared to edit', async () => {
    const { save, saved } = setUp({ folders, items: [item('pitch', [...WRITE])] });
    await save(alex, '/Shared with you/Pitch');
    await save(alex, '/Shared with you/Pitch/Drafts/exports');
    expect(saved).toEqual(['with-private: /Shared with you/Pitch/Sign in.svg', 'with-private: /Shared with you/Pitch/Drafts/exports/Sign in.svg']);
    // A folder in it that is shared to edit as well, where the whole is only to view.
    const inner = setUp({ folders, items: [item('pitch', [...READ]), item('drafts', [...WRITE], 'Drafts')] });
    await inner.save(alex, '/Shared with you/Pitch/Drafts/exports');
    expect(inner.saved).toHaveLength(1);
    await expect(inner.save(alex, '/Shared with you/Pitch')).rejects.toMatchObject({ status: 403 });
  });

  it('is refused before anything is drawn when it is shared to view, to an owner of the workspace too', async () => {
    const roots: RootGrants[] = [{ [MINE]: [...WRITE] }, { '*': [...WRITE], [MINE]: [...WRITE] }];
    for (const grants of roots) {
      const { save, saved, drawn } = setUp({ folders, roots: grants, items: [item('pitch', [...READ]), item('pitch-2', [...WRITE], 'Pitch 2')] });
      await expect(save(alex, '/Shared with you/Pitch')).rejects.toMatchObject({ status: 403, message: "You can't save files in /Shared with you/Pitch." });
      expect(drawn).not.toHaveBeenCalled();
      expect(saved).toEqual([]);
    }
  });
});
