import { describe, expect, it } from 'vitest';
import { designPathOfChange, relativeUrl } from '../design-index.js';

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
