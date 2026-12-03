import { describe, expect, it } from 'vitest';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import { designPathOfChange, legacyDesignFolders, relativeUrl, systemKitReader, type SystemTokens } from '../design-index.js';

describe('the designs the one-time rename finds', () => {
  it('are folders below a team folder still named .design, not inside another one, by path', () => {
    const node = (path: string, kind = 'folder') => ({ kind, name: path.split('/').pop()!, path });
    const found = legacyDesignFolders([
      node('/Marketing/Spring.design'),
      node('/Marketing/Spring.design/assets/old.design'),
      node('/Marketing/notes.design', 'file'),
      node('/Marketing/Archive/Deck.DESIGN'),
      node('/Marketing/Social posts'),
      node('/Sales.design'),
    ]);
    expect(found.map((each) => each.path)).toEqual(['/Marketing/Archive/Deck.DESIGN', '/Marketing/Spring.design']);
  });
});

describe('the brand kit Otterflo reads for a design’s own files', () => {
  const marketing = 'root-marketing';
  const system = (asked: string[]): SystemTokens => ({
    teamFolder: async () => null,
    teamFolderNamed: async (_ws, name) =>
      ({ general: { rootId: 'root-general', isGeneral: true }, marketing: { rootId: marketing, isGeneral: false }, finance: { rootId: 'root-finance', isGeneral: false } })[
        name.toLowerCase()
      ] ?? null,
    forTeamFolder: async (_ws, rootId, actions) => {
      asked.push(`${rootId}:${actions.join(',')}`);
      return {} as StorageSession;
    },
  });

  it("is read in General or the design's own team folder, listing and reading only; nowhere else", async () => {
    const asked: string[] = [];
    const reader = systemKitReader(system(asked), 'ws', marketing);
    expect(await reader('/General/Company/brand')).not.toBeNull();
    expect(await reader('/Marketing/Brand')).not.toBeNull();
    expect(await reader('/Finance/Brand')).toBeNull();
    expect(await reader('/Nowhere/brand')).toBeNull();
    expect(asked).toEqual(['root-general:list,read', `${marketing}:list,read`]);
  });
});

describe('the design a change may touch', () => {
  const file = (path: string, kind = 'update') => designPathOfChange({ path, nodeKind: 'file', kind });
  const folder = (path: string, kind: string) => designPathOfChange({ path, nodeKind: 'folder', kind });

  it('is the folder above artboards/ and assets/', () => {
    expect(file('/Marketing/Spring launch/Social posts/artboards/instagram-post.html')).toBe('/Marketing/Spring launch/Social posts');
    expect(file('/Marketing/Social posts/assets/logo.svg', 'create')).toBe('/Marketing/Social posts');
    expect(file('/Marketing/Social posts/Artboards/hero.html', 'delete')).toBe('/Marketing/Social posts');
  });

  it('is the folder holding design.json or index.html', () => {
    expect(file('/Marketing/Social posts/design.json')).toBe('/Marketing/Social posts');
    expect(file('/Marketing/Social posts/INDEX.html')).toBe('/Marketing/Social posts');
  });

  it('is a folder renamed or moved, which may be a design, and the one above a new artboards/ folder', () => {
    expect(folder('/Marketing/Social posts', 'rename')).toBe('/Marketing/Social posts');
    expect(folder('/Marketing/Social posts/artboards', 'create')).toBe('/Marketing/Social posts');
    expect(folder('/Marketing/Plans', 'create')).toBeNull();
  });

  it('is nothing for other files, or for a team folder', () => {
    expect(file('/Marketing/plan.md')).toBeNull();
    expect(file('/Marketing/design.json')).toBeNull();
    expect(file('/Marketing/artboards/x.html')).toBeNull();
    expect(folder('/Marketing', 'rename')).toBeNull();
  });
});

describe('relativeUrl', () => {
  it('reaches the brand kit from a design folder, as a URL', () => {
    expect(relativeUrl('/Marketing/Spring launch/Social posts', '/General/Company/brand/fonts/Display Bold.woff2')).toBe(
      '../../../General/Company/brand/fonts/Display%20Bold.woff2',
    );
    expect(relativeUrl('/General/Social posts', '/General/Company/brand/fonts/a(1).woff2')).toBe('../Company/brand/fonts/a%281%29.woff2');
  });
});
