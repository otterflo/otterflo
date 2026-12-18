// A turn's changes as the runner reports them (contracts/git-changes.md, "Internal routes",
// "What is sent"): checked against the caps both sides read (packages/diff/generated-files.json),
// kept as summaries and one patch text, and read back into DiffFiles. Framework-free.
import { type DiffFile, type DiffFileStatus, type DiffOmitted, generatedFiles, parsePatch } from '@otterflo/diff';
import type { KeptFile, MoreFiles, ReportCommit, ReportFile, ReportSnapshot, TurnChangesReport } from './change-types.js';

export const CAPS = generatedFiles.caps;
/** A report's body, at most. */
export const REPORT_MAX_BYTES = 4 * 1024 * 1024;

const SHA = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES: readonly DiffFileStatus[] = ['added', 'modified', 'deleted', 'renamed', 'copied'];
const OMITTED: readonly DiffOmitted[] = ['binary', 'lock', 'generated', 'too_large', 'total_cap', 'not_kept'];

/** Why a report can't be kept, in words; null when it can. */
export type ReportProblem = string | null;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isShaOrNull = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && /^[0-9a-f]{4,64}$/.test(value));

/** A repo-relative path: no leading slash, no `.` or `..` part, no NUL. */
export function isRepoPath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.length > 4096 || path.startsWith('/') || path.includes('\0')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function moreProblem(more: unknown, where: string): ReportProblem {
  if (!isObject(more) || !isCount(more.count) || !isCount(more.additions) || !isCount(more.deletions)) return `${where}.moreFiles needs count, additions and deletions.`;
  return null;
}

function fileProblem(file: unknown, where: string): ReportProblem {
  if (!isObject(file)) return `${where} isn't a file.`;
  if (!isRepoPath(file.path)) return `${where}.path must be a path inside the repo.`;
  if (file.oldPath !== null && file.oldPath !== undefined && !isRepoPath(file.oldPath)) return `${where}.oldPath must be a path inside the repo.`;
  if (!STATUSES.includes(file.status as DiffFileStatus)) return `${where}.status must be one of ${STATUSES.join(', ')}.`;
  if (!isCount(file.additions) || !isCount(file.deletions)) return `${where} needs additions and deletions.`;
  if (typeof file.binary !== 'boolean' || typeof file.generated !== 'boolean') return `${where} needs binary and generated.`;
  if (file.omitted !== null && file.omitted !== undefined && !OMITTED.includes(file.omitted as DiffOmitted)) return `${where}.omitted isn't a reason Otterflo knows.`;
  if (!isShaOrNull(file.oldSha) || !isShaOrNull(file.newSha)) return `${where}'s blob ids must be hex.`;
  if (file.mode !== null && file.mode !== undefined && !isObject(file.mode)) return `${where}.mode must be { old, new } or null.`;
  const patch = file.patch;
  if (patch !== null && patch !== undefined) {
    if (typeof patch !== 'string') return `${where}.patch must be text or null.`;
    if (file.omitted) return `${where} has a patch though it says it was left out.`;
    if (Buffer.byteLength(patch, 'utf8') > CAPS.filePatchBytes) return `${where}.patch is over ${CAPS.filePatchBytes} bytes: send its counts only, omitted "too_large".`;
    if ((file.additions as number) + (file.deletions as number) > CAPS.fileChangedLines) return `${where} changes over ${CAPS.fileChangedLines} lines: send its counts only, omitted "too_large".`;
  }
  return null;
}

function filesProblem(files: unknown, more: unknown, where: string): ReportProblem {
  if (!Array.isArray(files)) return `${where}.files must be a list.`;
  if (files.length > CAPS.files) return `${where}.files holds over ${CAPS.files} files: send the first ${CAPS.files} by path, and count the rest in moreFiles.`;
  let total = 0;
  for (const [index, file] of files.entries()) {
    const problem = fileProblem(file, `${where}.files[${index}]`);
    if (problem) return problem;
    const patch = (file as ReportFile).patch;
    if (patch) total += Buffer.byteLength(patch, 'utf8');
  }
  if (total > CAPS.totalPatchBytes) return `${where}'s patches are over ${CAPS.totalPatchBytes} bytes in all: leave the largest out, omitted "total_cap".`;
  return moreProblem(more, where);
}

/** What is wrong with a report's body, or null. Paths, caps and shapes; not whether the mount is the run's. */
export function reportProblem(body: unknown): ReportProblem {
  if (!isObject(body)) return 'Send the turn’s changes as a JSON object.';
  if (typeof body.mountId !== 'string' || !UUID.test(body.mountId)) return 'mountId must be one of the run’s mounts.';
  for (const key of ['branch', 'baseBranch'] as const) {
    if (typeof body[key] !== 'string' || !body[key] || (body[key] as string).length > 255) return `${key} must be a branch name.`;
  }
  if (typeof body.startSha !== 'string' || !SHA.test(body.startSha) || typeof body.endSha !== 'string' || !SHA.test(body.endSha)) return 'startSha and endSha must be full commit ids.';
  if (typeof body.startClean !== 'boolean' || typeof body.endClean !== 'boolean') return 'startClean and endClean must be true or false.';
  if (!Array.isArray(body.commits)) return 'commits must be a list.';
  if (body.commits.length > CAPS.commits) return `commits holds over ${CAPS.commits}: send the last ${CAPS.commits}, and commitCount.`;
  for (const commit of body.commits) {
    if (!isObject(commit) || typeof commit.sha !== 'string' || !SHA.test(commit.sha) || typeof commit.subject !== 'string') return 'Each commit needs its sha and subject.';
  }
  if (!isCount(body.commitCount) || body.commitCount < body.commits.length) return 'commitCount must count every commit of the turn.';
  if (!isCount(body.additions) || !isCount(body.deletions)) return 'additions and deletions must be counts.';
  const problem = filesProblem(body.files, body.moreFiles, 'report');
  if (problem) return problem;
  if (body.snapshot !== null && body.snapshot !== undefined) {
    const snapshot = body.snapshot;
    if (!isObject(snapshot) || typeof snapshot.mergeBase !== 'string' || !SHA.test(snapshot.mergeBase)) return 'snapshot.mergeBase must be a full commit id.';
    if (!isCount(snapshot.additions) || !isCount(snapshot.deletions)) return 'snapshot needs additions and deletions.';
    return filesProblem(snapshot.files, snapshot.moreFiles, 'snapshot');
  }
  return null;
}

/** A report's file as it is kept: its summary, why its hunks are missing, and its blobs. */
export function keptFile(file: ReportFile): KeptFile {
  return {
    path: file.path,
    oldPath: file.oldPath ?? null,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    binary: file.binary,
    generated: file.generated,
    omitted: file.omitted ?? null,
    oldSha: file.oldSha ?? null,
    newSha: file.newSha ?? null,
    mode: file.mode ?? null,
  };
}

const byPath = <T extends { path: string }>(a: T, b: T) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Files, by path, and their patches joined into one text (null when none has one). */
export function keep(files: readonly ReportFile[]): { files: KeptFile[]; patch: string | null; patchBytes: number } {
  const sorted = [...files].sort(byPath);
  const patches = sorted.map((file) => file.patch).filter((patch): patch is string => typeof patch === 'string' && patch.length > 0);
  const patch = patches.length ? patches.map((text) => (text.endsWith('\n') ? text : `${text}\n`)).join('') : null;
  return { files: sorted.map(keptFile), patch, patchBytes: patch ? Buffer.byteLength(patch, 'utf8') : 0 };
}

/**
 * Kept files with their hunks read back from the kept text. A file whose text isn't there (left
 * out by the runner, or by retention) has none: its `omitted` says why, `not_kept` when nothing
 * else does.
 */
export function diffFiles(files: readonly KeptFile[], patch: string | null): DiffFile[] {
  const parsed = new Map<string, DiffFile>();
  if (patch) for (const file of parsePatch(patch)) parsed.set(file.path, file);
  return files.map((file) => {
    const hunks = parsed.get(file.path)?.hunks ?? [];
    // Lines changed, but their text isn't here: say so, so the file shows collapsed.
    const omitted = file.omitted ?? (!hunks.length && file.additions + file.deletions > 0 ? 'not_kept' : null);
    return { ...file, omitted, hunks };
  });
}

/** Files read from git's text (a mirror's `diff`), with their counts and flags as the runner gave them. */
export function diffFilesOfReport(files: readonly ReportFile[]): DiffFile[] {
  const { files: kept, patch } = keep(files);
  return diffFiles(kept, patch);
}

/** The commits as they are kept: at most CAPS.commits. */
export function keptCommits(commits: readonly ReportCommit[]): ReportCommit[] {
  return commits.slice(-CAPS.commits).map((commit) => ({ sha: commit.sha, subject: commit.subject, author: commit.author ?? '', date: commit.date ?? '' }));
}

/** A snapshot's parts as kept. */
export function keepSnapshot(snapshot: ReportSnapshot): { mergeBase: string; files: KeptFile[]; moreFiles: MoreFiles; additions: number; deletions: number; patch: string | null } {
  const kept = keep(snapshot.files);
  return { mergeBase: snapshot.mergeBase, files: kept.files, moreFiles: snapshot.moreFiles, additions: snapshot.additions, deletions: snapshot.deletions, patch: kept.patch };
}

/** The report, typed, once `reportProblem` said nothing. */
export function asReport(body: unknown): TurnChangesReport {
  return body as TurnChangesReport;
}

/**
 * A turn's title (contracts/git-changes.md, "TurnInfo"): the first 80 characters of the prompt that
 * started it, plain text on one line.
 */
export function turnTitle(prompt: string | null | undefined): string {
  const plain = (prompt ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= 80) return plain;
  return `${plain.slice(0, 79).trimEnd()}…`;
}
