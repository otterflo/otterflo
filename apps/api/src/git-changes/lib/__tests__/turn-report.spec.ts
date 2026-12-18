import { describe, expect, it } from 'vitest';
import type { ReportFile } from '../change-types.js';
import { CAPS, diffFiles, isRepoPath, keep, reportProblem, turnTitle } from '../turn-report.js';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const PATCH = 'diff --git a/src/app.ts b/src/app.ts\nindex 1111111..2222222 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,2 @@\n one\n-two\n+TWO\n';

const file = (over: Record<string, unknown> = {}): ReportFile => ({
  path: 'src/app.ts',
  oldPath: null,
  status: 'modified',
  additions: 1,
  deletions: 1,
  binary: false,
  generated: false,
  omitted: null,
  oldSha: '1111111',
  newSha: '2222222',
  mode: null,
  patch: PATCH,
  ...over,
}) as ReportFile;

const report = (over: Record<string, unknown> = {}) => ({
  mountId: '6f1c4a2e-1b2c-4d3e-8f90-0a1b2c3d4e5f',
  branch: 'otterflo/chat-4f0e2a77-rate-limit',
  baseBranch: 'main',
  startSha: SHA_A,
  endSha: SHA_B,
  startClean: true,
  endClean: true,
  commits: [{ sha: SHA_B, subject: 'Change two', author: 'Otterflo for Alex Morgan', date: '2026-12-17T10:04:05Z' }],
  commitCount: 1,
  files: [file()],
  moreFiles: { count: 0, additions: 0, deletions: 0 },
  additions: 1,
  deletions: 1,
  snapshot: { mergeBase: SHA_A, files: [file()], moreFiles: { count: 0, additions: 0, deletions: 0 }, additions: 1, deletions: 1 },
  ...over,
});

describe('reportProblem', () => {
  it('takes a well-formed report, with or without a snapshot', () => {
    expect(reportProblem(report())).toBeNull();
    expect(reportProblem(report({ snapshot: null }))).toBeNull();
  });

  it('refuses shapes it can’t keep', () => {
    expect(reportProblem('nope')).toMatch(/JSON object/);
    expect(reportProblem(report({ mountId: 'm1' }))).toMatch(/mountId/);
    expect(reportProblem(report({ endSha: 'abc' }))).toMatch(/full commit ids/);
    expect(reportProblem(report({ files: [file({ path: '../etc/passwd' })] }))).toMatch(/path inside the repo/);
    expect(reportProblem(report({ files: [file({ status: 'gone' })] }))).toMatch(/status/);
    expect(reportProblem(report({ files: [file({ omitted: 'lock' })] }))).toMatch(/left out/);
    expect(reportProblem(report({ commitCount: 0 }))).toMatch(/commitCount/);
  });

  it('holds the caps both sides read', () => {
    const many = Array.from({ length: CAPS.files + 1 }, (_, i) => file({ path: `f${i}.ts`, patch: null, omitted: 'too_large' }));
    expect(reportProblem(report({ files: many }))).toMatch(/over 1000 files/);
    expect(reportProblem(report({ files: [file({ patch: `x`.repeat(CAPS.filePatchBytes + 1) })] }))).toMatch(/too_large/);
    expect(reportProblem(report({ files: [file({ additions: CAPS.fileChangedLines, deletions: 1 })] }))).toMatch(/over 5000 lines/);
    const half = 'y'.repeat(CAPS.filePatchBytes - 10);
    const total = Array.from({ length: 5 }, (_, i) => file({ path: `g${i}.ts`, patch: half }));
    expect(reportProblem(report({ files: total }))).toMatch(/total_cap/);
    expect(reportProblem(report({ commits: Array.from({ length: CAPS.commits + 1 }, () => ({ sha: SHA_B, subject: 's' })), commitCount: 200 }))).toMatch(/commits holds over 100/);
    expect(reportProblem(report({ snapshot: { mergeBase: SHA_A, files: many, moreFiles: { count: 0, additions: 0, deletions: 0 }, additions: 0, deletions: 0 } }))).toMatch(/^snapshot/);
  });
});

describe('keep and diffFiles', () => {
  it('keeps files by path with their text joined, and reads the hunks back', () => {
    const kept = keep([file({ path: 'z.ts', patch: PATCH.replaceAll('src/app.ts', 'z.ts') }), file()]);
    expect(kept.files.map((entry) => entry.path)).toEqual(['src/app.ts', 'z.ts']);
    expect(kept.patchBytes).toBeGreaterThan(0);
    const files = diffFiles(kept.files, kept.patch);
    expect(files.map((entry) => [entry.path, entry.hunks.length, entry.omitted])).toEqual([
      ['src/app.ts', 1, null],
      ['z.ts', 1, null],
    ]);
    expect(files[0]!.hunks[0]!.lines.map((line) => line.kind)).toEqual(['context', 'del', 'add']);
  });

  it('says why a file has no hunks: the runner’s reason, else not kept', () => {
    const kept = keep([file({ path: 'pnpm-lock.yaml', patch: null, omitted: 'lock', generated: true }), file()]);
    expect(diffFiles(kept.files, kept.patch).map((entry) => [entry.path, entry.omitted])).toEqual([
      ['pnpm-lock.yaml', 'lock'],
      ['src/app.ts', null],
    ]);
    // Retention dropped the text: the counts stay, the file says not_kept.
    expect(diffFiles(kept.files, null).map((entry) => [entry.path, entry.omitted, entry.additions])).toEqual([
      ['pnpm-lock.yaml', 'lock', 1],
      ['src/app.ts', 'not_kept', 1],
    ]);
    // A mode change alone has nothing to keep.
    expect(diffFiles(keep([file({ path: 'run.sh', additions: 0, deletions: 0, patch: null, mode: { old: '100644', new: '100755' } })]).files, null)[0]!.omitted).toBeNull();
  });
});

describe('isRepoPath and turnTitle', () => {
  it('takes repo-relative paths only', () => {
    expect(isRepoPath('src/app.ts')).toBe(true);
    for (const bad of ['', '/etc/passwd', 'a/../b', './a', 'a//b', 'a\0b']) expect(isRepoPath(bad)).toBe(false);
  });

  it('labels a turn by the first 80 characters of its prompt, plain', () => {
    expect(turnTitle('Add a **Retry-After** header\n\nto 429s')).toBe('Add a Retry-After header to 429s');
    const long = turnTitle('word '.repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('…')).toBe(true);
    expect(turnTitle(null)).toBe('');
  });
});
