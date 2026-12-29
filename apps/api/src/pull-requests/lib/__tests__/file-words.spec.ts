import { describe, expect, it } from 'vitest';
import { fileWords, MAX_FILE_WORDS, MAX_WORDS_CHARS, wordsNow } from '../file-words.js';
import { diffFile } from '../patches.js';

const changed = (filename: string, sha: string | null, status = 'modified') => diffFile({ filename, sha, status, additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-a\n+b' });

describe('what changed in each file, in plain words (contracts/pull-request-review.md, "Plain words for each file")', () => {
  it('keeps what a model said of the files it read, on one line, with the content it is about', () => {
    const read = [changed('src/a.ts', 'a1'), changed('src/gone.ts', 'g0', 'removed'), changed('src/unknown.ts', null)];
    const said = [
      { path: 'src/a.ts', what: ' Tells callers\nwhen to\u0000 try again. ' },
      { path: 'src/a.ts', what: 'Said twice' },
      { path: 'src/gone.ts', what: 'Removes the old limit' },
      { path: 'src/unknown.ts', what: 'Has no blob' },
      { path: 'src/elsewhere.ts', what: "Isn't in the diff" },
      { path: 'src/gone.ts' },
      { what: 'No path' },
      'words',
      null,
    ];
    expect(fileWords(said, read)).toEqual([
      { path: 'src/a.ts', sha: 'a1', what: 'Tells callers when to try again' },
      { path: 'src/gone.ts', sha: 'g0', what: 'Removes the old limit' },
    ]);
    for (const nothing of [null, undefined, {}, 'text', [{ path: 'src/a.ts', what: ' ' }]]) expect(fileWords(nothing, read), JSON.stringify(nothing)).toEqual([]);
    // Half a character is nothing Postgres stores.
    expect(fileWords([{ path: 'src/a.ts', what: 'Adds \ud83d' }], read)[0]!.what).toBe('Adds \ufffd');
  });

  it('keeps at most 20 files, and 80 characters of each', () => {
    const read = Array.from({ length: 30 }, (_, n) => changed(`src/${n}.ts`, `s${n}`));
    const words = fileWords(read.map((file) => ({ path: file.path, what: '\u{1F9A6}'.repeat(100) })), read);
    expect(words).toHaveLength(MAX_FILE_WORDS);
    expect([...words[0]!.what]).toHaveLength(MAX_WORDS_CHARS);
    expect(words[0]!.what).toBe(`${'\u{1F9A6}'.repeat(79)}…`);
    expect(fileWords([{ path: 'src/0.ts', what: 'x'.repeat(80) }], read)[0]!.what).toBe('x'.repeat(80));
  });

  it('shows them only while the file is what they are about', () => {
    const words = [
      { path: 'src/a.ts', sha: 'a1', what: 'Tells callers when to try again' },
      { path: 'src/b.ts', sha: 'b1', what: 'Checks it' },
    ];
    expect(wordsNow(words, [changed('src/a.ts', 'a1'), changed('src/b.ts', 'b1')])).toEqual({ 'src/a.ts': 'Tells callers when to try again', 'src/b.ts': 'Checks it' });
    expect(wordsNow(words, [changed('src/a.ts', 'a2'), changed('src/b.ts', 'b1')])).toEqual({ 'src/b.ts': 'Checks it' });
    // Deleted since: what is known of it is its old blob.
    expect(wordsNow(words, [changed('src/a.ts', 'a0', 'removed')])).toBeNull();
    expect(wordsNow([], [changed('src/a.ts', 'a1')])).toBeNull();
  });
});
