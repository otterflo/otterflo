import { describe, expect, it } from 'vitest';
import { emptyManifest } from '@otterflo/design';
import { cleanPath, designName, DesignError, nextName, orderArtboards } from '../design-files.js';

describe('design files', () => {
  it('name designs with .design, once', () => {
    expect(designName('social-posts')).toBe('social-posts.design');
    expect(designName(' Launch.DESIGN ')).toBe('Launch.DESIGN');
    expect(() => designName('a/b')).toThrow(DesignError);
    expect(() => designName('  ')).toThrow(DesignError);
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
