import { describe, expect, it } from 'vitest';
import { blobOf, viewedOf } from '../git-views.service.js';

describe('Viewed marks', () => {
  const files = [
    { path: 'a.ts', status: 'modified', oldSha: 'o1', newSha: 'n1' },
    { path: 'b.ts', status: 'modified', oldSha: 'o2', newSha: 'n2' },
    { path: 'gone.ts', status: 'deleted', oldSha: 'o3', newSha: null },
    { path: 'new.ts', status: 'added', oldSha: null, newSha: 'n4' },
    { path: 'compare.ts', status: 'modified', oldSha: null, newSha: null },
  ];

  it('marks a file viewed at its blob: the new one, or the old one when it was deleted', () => {
    expect(blobOf(files[0]!)).toBe('n1');
    expect(blobOf(files[2]!)).toBe('o3');
  });

  it('is viewed while the blob is the one marked, stale once the branch changed it', () => {
    const marks = new Map([
      ['a.ts', 'n1'],
      ['b.ts', 'older'],
      ['gone.ts', 'o3'],
      ['elsewhere.ts', 'x'],
      ['compare.ts', ''],
    ]);
    expect(viewedOf(files, marks)).toEqual({
      'a.ts': { viewed: true, stale: false },
      'b.ts': { viewed: false, stale: true },
      'gone.ts': { viewed: true, stale: false },
      // GitHub's compare names no blobs: viewed while it still doesn't.
      'compare.ts': { viewed: true, stale: false },
    });
  });
});
