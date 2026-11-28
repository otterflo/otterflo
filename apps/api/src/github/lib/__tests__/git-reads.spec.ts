import { describe, expect, it } from 'vitest';
import {
  addedLines,
  changeOf,
  cursorOffset,
  eachAtMost,
  gitReplyAad,
  gitRequestAad,
  isBinary,
  isGitRef,
  nextCursor,
  repoPath,
  sortEntries,
  summarizeChecks,
  textOf,
} from '../git-reads.js';

describe('the reads of a mounted repo: their pieces', () => {
  it('takes branch, tag and commit names as git allows them, and nothing that could be an option', () => {
    for (const good of ['main', 'otterflo/DEV-12-add-csv-export', 'v1.2.0', 'a'.repeat(40), 'sam/cart-rounding']) expect(isGitRef(good), good).toBe(true);
    for (const bad of ['', '-x', '--upload-pack=x', 'a..b', 'a b', 'a:b', 'HEAD@{1}', 'a/', '/a', '.hidden', 'x.lock', 'a\\b', 'x~1', 'x^', 'a*', 'a'.repeat(256)]) {
      expect(isGitRef(bad), bad).toBe(false);
    }
  });

  it('takes paths from the repo’s top, never out of it or into .git', () => {
    expect(repoPath(undefined)).toBe('');
    expect(repoPath('/src/export/')).toBe('src/export');
    for (const bad of ['../etc', 'a/../b', '.git/config', 'src/.GIT', 'a//b', 'a/./b', 'x\0y']) expect(repoPath(bad), bad).toBeNull();
  });

  it('lists folders first, then by name, a page at a time', () => {
    const entries = sortEntries([
      { name: 'README.md', kind: 'file' as const },
      { name: 'src', kind: 'folder' as const },
      { name: '.github', kind: 'folder' as const },
      { name: 'package.json', kind: 'file' as const },
    ]);
    expect(entries.map((entry) => entry.name)).toEqual(['.github', 'src', 'package.json', 'README.md']);
    expect(cursorOffset(undefined)).toBe(0);
    expect(cursorOffset('200')).toBe(200);
    expect(cursorOffset('-1')).toBeNull();
    expect(cursorOffset('abc')).toBeNull();
    expect(nextCursor(0, 200, 450)).toBe('200');
    expect(nextCursor(400, 50, 450)).toBeNull();
  });

  it('reads the lines a diff adds, with or without context', () => {
    expect(addedLines('@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n three\n+four')).toEqual([2, 4]);
    expect(addedLines('diff --git a/x b/x\nnew file mode 100644\n@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file')).toEqual([1, 2]);
    expect(addedLines('@@ -10 +10 @@\n-x\n+y\n@@ -20,0 +21,2 @@\n+p\n+q')).toEqual([10, 21, 22]);
    expect(addedLines(null)).toEqual([]);
    expect(changeOf('added')).toBe('added');
    expect(changeOf('renamed')).toBe('modified');
    expect(changeOf('removed')).toBeNull();
  });

  it('tells text from binary as git does, and never cuts a character in two', () => {
    expect(isBinary(Buffer.from('plain text'))).toBe(false);
    expect(isBinary(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))).toBe(true);
    const cafe = Buffer.from('café', 'utf8');
    expect(textOf(cafe.subarray(0, 4), true)).toBe('caf');
    expect(textOf(cafe, false)).toBe('café');
    expect(textOf(Buffer.from('🦦 otter', 'utf8').subarray(0, 2), true)).toBe('');
  });

  it('sums up checks as the screens count them', () => {
    expect(
      summarizeChecks([
        { status: 'completed', conclusion: 'failure' },
        { status: 'completed', conclusion: 'timed_out' },
        { status: 'completed', conclusion: 'success' },
        { status: 'completed', conclusion: 'skipped' },
        { status: 'in_progress', conclusion: null },
      ]),
    ).toEqual({ total: 5, passed: 2, failed: 2, running: 1 });
  });

  it('keeps mirror reads apart from source requests, and works a few at a time', async () => {
    expect(gitRequestAad('r1')).toBe('git-request:r1');
    expect(gitReplyAad('r1')).toBe('git-reply:r1');
    let running = 0;
    let most = 0;
    const out = await eachAtMost([1, 2, 3, 4, 5], 2, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(most).toBe(2);
  });
});
