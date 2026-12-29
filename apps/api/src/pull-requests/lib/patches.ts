// A pull request's files as DiffFiles (contracts/pull-request-review.md, "GET …/files"): GitHub's
// `/pulls/{number}/files` and `/commits/{sha}` list each file with a hunk-only `patch`, which
// `@otterflo/diff`'s `parsePatch` reads (stream D). A file GitHub left the patch out of comes
// `omitted: "too_large"`. Until stream D's parser is built (it throws "not built yet"), a small
// reader of hunk-only patches here stands in, so the page works on either. Framework-free.
import { type DiffFile, type DiffFileStatus, type DiffHunk, parsePatch } from '@otterflo/diff';

/** A file as GitHub's REST lists it. */
export interface GithubFile {
  sha?: string | null;
  filename: string;
  previous_filename?: string | null;
  status: string;
  additions: number;
  deletions: number;
  patch?: string | null;
}

const STATUS: Record<string, DiffFileStatus> = {
  added: 'added',
  removed: 'deleted',
  modified: 'modified',
  changed: 'modified',
  renamed: 'renamed',
  copied: 'copied',
  unchanged: 'modified',
};

/** GitHub's files as DiffFiles, in GitHub's order. */
export function diffFiles(files: readonly GithubFile[]): DiffFile[] {
  return files.map(diffFile);
}

export function diffFile(file: GithubFile): DiffFile {
  const status = STATUS[file.status] ?? 'modified';
  const oldPath = status === 'renamed' || status === 'copied' ? (file.previous_filename ?? null) : null;
  const base: DiffFile = {
    path: file.filename,
    oldPath,
    status,
    additions: file.additions,
    deletions: file.deletions,
    binary: false,
    generated: false,
    omitted: null,
    // GitHub's `sha` is the file's blob at the head (for a deleted file, nothing there).
    oldSha: status === 'deleted' ? (file.sha ?? null) : null,
    newSha: status === 'deleted' ? null : (file.sha ?? null),
    mode: null,
    hunks: [],
  };
  if (!file.patch) {
    // A binary file has no patch and no line counts; anything else GitHub left out was too large.
    const binary = file.additions === 0 && file.deletions === 0 && status !== 'renamed';
    return { ...base, binary, omitted: binary ? 'binary' : 'too_large' };
  }
  return { ...base, hunks: hunksOf(file.patch, { path: file.filename, oldPath, status }) };
}

/** A file's blob: its new one, or its old one when deleted. */
export function blobOf(file: Pick<DiffFile, 'newSha' | 'oldSha'>): string | null {
  return file.newSha ?? file.oldSha ?? null;
}

function hunksOf(patch: string, file: { path: string; oldPath: string | null; status: DiffFileStatus }): DiffHunk[] {
  try {
    const parsed = parsePatch(patch, file);
    if (parsed[0]) return parsed[0].hunks;
  } catch {
    // stream D's parser isn't built yet: read it here.
  }
  return readHunks(patch);
}

/** Hunks of a hunk-only patch, as git writes them. */
export function readHunks(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let hunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of patch.replace(/\r\n/g, '\n').split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(raw);
    if (header) {
      hunk = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        section: header[5]?.trim() || null,
        lines: [],
      };
      oldLine = hunk.oldStart;
      newLine = hunk.newStart;
      hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (raw.startsWith('\\')) {
      const last = hunk.lines.at(-1);
      if (last) last.noNewline = true;
      continue;
    }
    const mark = raw[0];
    const text = raw.slice(1);
    if (mark === '+') hunk.lines.push({ kind: 'add', oldLine: null, newLine: newLine++, text, noNewline: false });
    else if (mark === '-') hunk.lines.push({ kind: 'del', oldLine: oldLine++, newLine: null, text, noNewline: false });
    else if (mark === ' ' || raw === '') {
      // A trailing empty line after the last hunk isn't a line of the file.
      if (raw === '' && oldLine >= hunk.oldStart + hunk.oldLines && newLine >= hunk.newStart + hunk.newLines) continue;
      hunk.lines.push({ kind: 'context', oldLine: oldLine++, newLine: newLine++, text, noNewline: false });
    }
  }
  return hunks;
}

/** Whether an anchor's line is in a file's hunks on its side. */
export function anchorInDiff(files: readonly DiffFile[], anchor: { path: string; side: 'LEFT' | 'RIGHT'; line: number }): boolean {
  const file = files.find((one) => one.path === anchor.path);
  if (!file) return false;
  return file.hunks.some((hunk) => hunk.lines.some((line) => (anchor.side === 'RIGHT' ? line.newLine === anchor.line : line.oldLine === anchor.line)));
}
