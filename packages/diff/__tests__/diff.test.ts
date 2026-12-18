import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, gaps, generatedFiles, parsePatch, statsOf, summarize, unquotePath, type DiffFile } from '../index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const byPath = (files: DiffFile[], path: string) => {
  const file = files.find((f) => f.path === path);
  if (!file) throw new Error(`no ${path} in ${files.map((f) => f.path).join(', ')}`);
  return file;
};

describe('parsePatch on git’s text', () => {
  const files = parsePatch(fixture('all.patch'));

  it('reads every file of a patch, in order', () => {
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['app.ts', 'modified'],
      ['copy.md', 'added'],
      ['gone.txt', 'deleted'],
      ['img.bin', 'added'],
      ['new-name.ts', 'renamed'],
      ['run.sh', 'modified'],
      ['tail.txt', 'modified'],
      ['tést file.txt', 'modified'],
    ]);
  });

  it('numbers lines on both sides and keeps the section after the hunk header', () => {
    const app = byPath(files, 'app.ts');
    expect(app).toMatchObject({ additions: 2, deletions: 2, binary: false, generated: false, omitted: null, oldPath: null, mode: null });
    expect(app.oldSha).toBe('6dfea0f667d1e00f86aec4d9e75e9fffbaa9f740');
    expect(app.newSha).toBe('ea8b4aeb0e454a7f55e5fcf1ad38949ea066f06d');
    expect(app.hunks).toHaveLength(2);
    expect(app.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 5, newStart: 1, newLines: 5, section: null });
    expect(app.hunks[0].lines.slice(0, 3)).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'one', noNewline: false },
      { kind: 'del', oldLine: 2, newLine: null, text: 'two', noNewline: false },
      { kind: 'add', oldLine: null, newLine: 2, text: 'TWO', noNewline: false },
    ]);
    expect(app.hunks[1]).toMatchObject({ oldStart: 16, newStart: 16, section: 'fifteen' });
    expect(app.hunks[1].lines.at(-1)).toEqual({ kind: 'context', oldLine: 20, newLine: 20, text: 'twenty', noNewline: false });
  });

  it('reads added and deleted files with their modes and null blob ids', () => {
    const added = byPath(files, 'copy.md');
    expect(added).toMatchObject({ additions: 6, deletions: 0, oldSha: null, mode: { old: null, new: '100644' } });
    expect(added.hunks[0].lines[5]).toMatchObject({ kind: 'add', newLine: 6, text: 'line 6' });
    const deleted = byPath(files, 'gone.txt');
    expect(deleted).toMatchObject({ additions: 0, deletions: 1, newSha: null, oldPath: null, mode: { old: '100644', new: null } });
    expect(deleted.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0 });
  });

  it('marks binary files and leaves their hunks out', () => {
    expect(byPath(files, 'img.bin')).toMatchObject({ binary: true, omitted: 'binary', additions: 0, deletions: 0, hunks: [] });
  });

  it('reads the names of binary files that were added, deleted or changed, spaces included', () => {
    const binary = (line: string) => parsePatch(`diff --git a/x b/x\nindex 1111111..2222222 100644\n${line}\n`)[0]!;
    expect(binary('Binary files a/img one.png and b/img one.png differ')).toMatchObject({ path: 'img one.png', binary: true, omitted: 'binary' });
    expect(binary('Binary files a/old.bin and /dev/null differ')).toMatchObject({ path: 'old.bin' });
    // A long line reads in one pass.
    const long = `Binary files a/${'and '.repeat(20_000)}x and b/y differ`;
    const started = Date.now();
    expect(binary(long).path).toBe('y');
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('reads renames with their old path', () => {
    const renamed = byPath(files, 'new-name.ts');
    expect(renamed).toMatchObject({ oldPath: 'old-name.ts', additions: 1, deletions: 0 });
    expect(renamed.hunks[0].section).toBe('export const a = 1;');
  });

  it('reads a mode change alone as modified, with no hunks', () => {
    expect(byPath(files, 'run.sh')).toMatchObject({ status: 'modified', mode: { old: '100644', new: '100755' }, hunks: [], additions: 0 });
  });

  it('marks the line before "No newline at end of file"', () => {
    const tail = byPath(files, 'tail.txt');
    expect(tail.hunks[0].lines).toEqual([
      { kind: 'del', oldLine: 1, newLine: null, text: 'tail', noNewline: true },
      { kind: 'add', oldLine: null, newLine: 1, text: 'tail2', noNewline: false },
    ]);
  });

  it('unquotes paths git quoted, the tab after them included', () => {
    expect(byPath(files, 'tést file.txt').hunks[0].lines.map((l) => l.text)).toEqual(['x', 'y']);
    expect(unquotePath('"a/t\\303\\251st \\"q\\".txt"')).toBe('a/tést "q".txt');
    expect(unquotePath('plain/name.ts')).toBe('plain/name.ts');
  });

  it('reads copies', () => {
    const [copied] = parsePatch(fixture('copy.patch'));
    expect(copied).toMatchObject({ path: 'copy.md', oldPath: 'base.md', status: 'copied', additions: 1 });
  });

  it('reads CRLF lines without their carriage returns', () => {
    const [file] = parsePatch(fixture('crlf.patch'));
    expect(file.path).toBe('crlf.txt');
    expect(file.hunks[0].lines.map((l) => [l.kind, l.text])).toEqual([
      ['context', 'one'],
      ['del', 'two'],
      ['add', 'TWO'],
    ]);
  });

  it('reads a patch whose whole text has CRLF endings', () => {
    const [file] = parsePatch(fixture('all.patch').split('\n').slice(0, 17).join('\r\n'));
    expect(file).toMatchObject({ path: 'app.ts', additions: 2, deletions: 2 });
    expect(file.hunks[1].section).toBe('fifteen');
  });

  it('marks lock files generated but keeps their hunks', () => {
    const [lock] = parsePatch('diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\nindex 1111111..2222222 100644\n--- a/pnpm-lock.yaml\n+++ b/pnpm-lock.yaml\n@@ -1 +1 @@\n-a\n+b\n');
    expect(lock).toMatchObject({ generated: true, omitted: null, additions: 1, deletions: 1 });
  });

  it('reads a submodule bump as one line', () => {
    const [sub] = parsePatch(
      'diff --git a/vendor/lib b/vendor/lib\nindex 1111111111111111111111111111111111111111..2222222222222222222222222222222222222222 160000\n--- a/vendor/lib\n+++ b/vendor/lib\n@@ -1 +1 @@\n-Subproject commit 1111111111111111111111111111111111111111\n+Subproject commit 2222222222222222222222222222222222222222\n',
    );
    expect(sub).toMatchObject({ path: 'vendor/lib', status: 'modified', binary: false, additions: 1, deletions: 1, mode: null });
  });

  it('reads an empty text as no files', () => {
    expect(parsePatch('')).toEqual([]);
  });
});

describe('parsePatch on GitHub’s hunk-only patches', () => {
  it('takes the path and status it is given', () => {
    const [file] = parsePatch('@@ -10,4 +10,5 @@ async function limit(req, res, next) {\n   const key = keyOf(req);\n-  if (over) return res.status(429).end();\n+  if (over) {\n+    res.set("Retry-After", String(wait));\n+    return res.status(429).end();\n+  }\n', {
      path: 'src/middleware/rate-limit.ts',
      status: 'modified',
    });
    expect(file).toMatchObject({ path: 'src/middleware/rate-limit.ts', oldPath: null, status: 'modified', additions: 4, deletions: 1, oldSha: null, newSha: null });
    expect(file.hunks[0].section).toBe('async function limit(req, res, next) {');
    // The hunk says 4 old and 5 new lines though it carries 2 and 5: it reads what is there.
    expect(file.hunks[0].lines.at(-1)).toMatchObject({ kind: 'add', newLine: 14 });
  });

  it('reads a rename with its old path', () => {
    const [file] = parsePatch('@@ -1 +1 @@\n-a\n+b', { path: 'b.ts', oldPath: 'a.ts', status: 'renamed' });
    expect(file).toMatchObject({ path: 'b.ts', oldPath: 'a.ts', status: 'renamed', additions: 1, deletions: 1 });
  });

  it('gives a file with no patch (GitHub left it out) no hunks', () => {
    const [file] = parsePatch('', { path: 'big.json', status: 'modified' });
    expect(file).toMatchObject({ path: 'big.json', hunks: [] });
  });

  it('refuses hunks with no file to put them on', () => {
    expect(() => parsePatch('@@ -1 +1 @@\n-a\n+b')).toThrow(/needs its file/);
  });
});

describe('gaps', () => {
  const files = parsePatch(fixture('all.patch'));

  it('finds the lines above, between and below the hunks', () => {
    expect(gaps(byPath(files, 'app.ts'))).toEqual([{ side: 'RIGHT', from: 6, to: 15, afterHunk: 0 }]);
  });

  it('says nothing is hidden below a last hunk that reaches the file’s end', () => {
    expect(gaps(byPath(files, 'tail.txt'))).toEqual([]);
    expect(gaps(byPath(files, 'new-name.ts'))).toEqual([{ side: 'RIGHT', from: 1, to: 1, afterHunk: null }]);
  });

  it('leaves the end open when the file goes on after the last hunk', () => {
    const [file] = parsePatch('@@ -5,7 +5,7 @@\n a\n b\n c\n-d\n+D\n e\n f\n g\n', { path: 'x.ts' });
    expect(gaps(file)).toEqual([
      { side: 'RIGHT', from: 1, to: 4, afterHunk: null },
      { side: 'RIGHT', from: 12, to: Infinity, afterHunk: 0 },
    ]);
  });

  it('counts a hunk of deletions only as sitting after the line it names', () => {
    // `+4,0`: the deleted lines were after new line 4; `+20,0`: after new line 20.
    const [file] = parsePatch('@@ -5,1 +4,0 @@\n-x\n@@ -22,1 +20,0 @@\n-y\n', { path: 'x.ts' });
    expect(gaps(file)).toEqual([
      { side: 'RIGHT', from: 1, to: 4, afterHunk: null },
      { side: 'RIGHT', from: 5, to: 20, afterHunk: 0 },
    ]);
  });

  it('has none for added, deleted and binary files', () => {
    expect(gaps(byPath(files, 'copy.md'))).toEqual([]);
    expect(gaps(byPath(files, 'gone.txt'))).toEqual([]);
    expect(gaps(byPath(files, 'img.bin'))).toEqual([]);
  });
});

interface ClassifyCase {
  name: string;
  path: string;
  additions: number;
  deletions: number;
  addedChars?: number;
  expect: { generated: boolean; omitted: 'lock' | 'generated' | null };
}

describe('classify, against the cases the runner reads too', () => {
  const cases = JSON.parse(readFileSync(new URL('../cases/classify.json', import.meta.url), 'utf8')) as ClassifyCase[];

  it('has cases', () => {
    expect(cases.length).toBeGreaterThan(10);
  });

  for (const c of cases) {
    it(c.name, () => {
      expect(classify(c.path, { additions: c.additions, deletions: c.deletions, addedChars: c.addedChars })).toEqual(c.expect);
    });
  }

  it('reads every lock file name the list has', () => {
    for (const name of generatedFiles.lockFiles) expect(classify(`x/${name}`, { additions: 1, deletions: 0 }).omitted).toBe('lock');
  });
});

describe('helpers', () => {
  it('summarizes a file and counts stats with the files left out', () => {
    const [file] = parsePatch(fixture('all.patch'));
    expect(summarize(file)).toEqual({ path: 'app.ts', oldPath: null, status: 'modified', additions: 2, deletions: 2, binary: false, generated: false });
    expect(statsOf([file, file], { count: 3, additions: 10, deletions: 1 })).toEqual({ files: 5, additions: 14, deletions: 5 });
    expect(statsOf([])).toEqual({ files: 0, additions: 0, deletions: 0 });
  });

  it('keeps the caps the spec names', () => {
    expect(generatedFiles.caps).toEqual({ filePatchBytes: 262144, fileChangedLines: 5000, totalPatchBytes: 1048576, files: 1000, commits: 100 });
  });
});
