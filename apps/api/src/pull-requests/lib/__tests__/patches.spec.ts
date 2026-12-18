import { describe, expect, it } from 'vitest';
import { anchorInDiff, diffFile, readHunks } from '../patches.js';

describe("GitHub's files as DiffFiles", () => {
  it('reads hunk-only patches with their line numbers', () => {
    const hunks = readHunks('@@ -16,3 +16,4 @@ async function limit(req) {\n   const a = 1;\n-  return next();\n+  const b = 2;\n+  return next(b);\n   }');
    expect(hunks).toHaveLength(1);
    expect(hunks[0]).toMatchObject({ oldStart: 16, oldLines: 3, newStart: 16, newLines: 4, section: 'async function limit(req) {' });
    expect(hunks[0]!.lines.map((line) => [line.kind, line.oldLine, line.newLine])).toEqual([
      ['context', 16, 16],
      ['del', 17, null],
      ['add', null, 17],
      ['add', null, 18],
      ['context', 18, 19],
    ]);
    expect(readHunks('@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b')[0]!.lines[0]!.noNewline).toBe(true);
  });

  it('marks a file GitHub left the patch out of, and keeps blob ids', () => {
    expect(diffFile({ filename: 'big.json', status: 'modified', additions: 5000, deletions: 0, sha: 'abc' })).toMatchObject({ omitted: 'too_large', newSha: 'abc', hunks: [] });
    expect(diffFile({ filename: 'logo.png', status: 'added', additions: 0, deletions: 0 })).toMatchObject({ binary: true, omitted: 'binary' });
    expect(diffFile({ filename: 'old.ts', status: 'removed', additions: 0, deletions: 2, sha: 'def', patch: '@@ -1,2 +0,0 @@\n-a\n-b' })).toMatchObject({ status: 'deleted', oldSha: 'def', newSha: null });
    expect(diffFile({ filename: 'new.ts', previous_filename: 'old.ts', status: 'renamed', additions: 0, deletions: 0 })).toMatchObject({ status: 'renamed', oldPath: 'old.ts' });
  });

  it('tells whether an anchor is in the diff', () => {
    const files = [diffFile({ filename: 'a.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1,2 +1,2 @@\n one\n-two\n+TWO' })];
    expect(anchorInDiff(files, { path: 'a.ts', side: 'RIGHT', line: 2 })).toBe(true);
    expect(anchorInDiff(files, { path: 'a.ts', side: 'LEFT', line: 2 })).toBe(true);
    expect(anchorInDiff(files, { path: 'a.ts', side: 'RIGHT', line: 9 })).toBe(false);
    expect(anchorInDiff(files, { path: 'b.ts', side: 'RIGHT', line: 1 })).toBe(false);
  });
});
