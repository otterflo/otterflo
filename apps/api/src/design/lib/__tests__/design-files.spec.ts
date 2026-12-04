import { describe, expect, it } from 'vitest';
import { emptyManifest } from '@otterflo/design';
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import { cleanPath, designName, DesignError, insideDesign, isDesignAt, nextName, orderArtboards } from '../design-files.js';

/** A storage session that knows which paths hold files. */
const holding = (...paths: string[]) => ({
  resolve: async (path: string) => (paths.some((each) => each.toLowerCase() === path.toLowerCase()) ? ({ kind: 'file' } as StorageNode) : null),
});
const folder = (path: string) => ({ kind: 'folder' as const, name: path.split('/').pop()!, path });

describe('design files', () => {
  it('name a new design as given, a plain folder (an old .design ending is dropped)', () => {
    expect(designName(' Social posts ')).toBe('Social posts');
    expect(designName('social-posts.design')).toBe('social-posts');
    expect(designName(' Launch.DESIGN ')).toBe('Launch');
    expect(() => designName('a/b')).toThrow(DesignError);
    expect(() => designName('  ')).toThrow(DesignError);
  });

  it('know a design by the design.json it holds, or by its legacy name', async () => {
    const storage = holding('/Marketing/Social posts/design.json');
    expect(await isDesignAt(storage, folder('/Marketing/Social posts'))).toBe(true);
    expect(await isDesignAt(storage, folder('/Marketing/Plans'))).toBe(false);
    expect(await isDesignAt(storage, folder('/Marketing/old.design'))).toBe(true);
    expect(await isDesignAt(storage, { kind: 'file', name: 'design.json', path: '/Marketing/design.json' })).toBe(false);
  });

  it('know a path inside a design', async () => {
    const storage = holding('/Marketing/Social posts/design.json');
    expect(await insideDesign(storage, '/Marketing/Social posts/assets')).toBe(true);
    expect(await insideDesign(storage, '/Marketing/Social posts')).toBe(true);
    expect(await insideDesign(storage, '/Marketing/old.design/artboards')).toBe(true);
    expect(await insideDesign(storage, '/Marketing/Plans')).toBe(false);
    expect(await insideDesign(storage, '/Marketing')).toBe(false);
  });

  it('read paths the way the file tools do', () => {
    expect(cleanPath('Marketing//launch.design/')).toBe('/Marketing/launch.design');
    expect(() => cleanPath('/Marketing/../Finance')).toThrow(DesignError);
  });

  it('give a taken asset name " 2", then " 3"', () => {
    expect(nextName('logo.png', 1)).toBe('logo.png');
    expect(nextName('logo.png', 2)).toBe('logo 2.png');
    expect(nextName('logo', 3)).toBe('logo 3');
  });

  it('order artboards as the manifest says, then the rest by name', () => {
    const artboard = (id: string, name: string | null) => ({ id, tree: { name } });
    const ordered = orderArtboards(
      [artboard('dddddddd', 'beta'), artboard('aaaaaaaa', 'Zed'), artboard('cccccccc', 'Alpha'), artboard('bbbbbbbb', null)],
      { ...emptyManifest(), order: ['aaaaaaaa', 'eeeeeeee'] },
    );
    expect(ordered.map((a) => a.id)).toEqual(['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd']);
  });
});
