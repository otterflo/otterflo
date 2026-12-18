// The reads of a mounted repo (contracts/github.md, "Reads"): their limits, the checks on `ref`
// and `path`, the mirror requests' shapes ("Mirror reads"), and the small pieces both sources of
// a read share: sorting a folder, paging it, reading a diff, telling text from binary.
// Framework-free.

export const READ_LIMITS = {
  /** Branches a branch list holds. */
  branches: 100,
  /** Pull requests a list holds. */
  pulls: 50,
  /** Entries a tree page holds by default, and at most. */
  treePage: 200,
  treePageMax: 1000,
  /** A file's text, in bytes. */
  fileBytes: 1024 * 1024,
  /** Compares REST may spend on a branch list (ahead and behind). */
  restCompares: 20,
  /** How long the API waits for a runner's mirror. */
  mirrorWaitMs: 5000,
  /** The mirror counts as fresh this long after the API saw it fetch. */
  mirrorFreshSeconds: 30,
  /** Check runs read at once for a list of pull requests. */
  checksAtOnce: 8,
} as const;

// --- the Redis keys of mirror reads ("Mirror reads") ---------------------------------------------

/** API → server runners (consumer group `runner`): `id` and `sealed`. */
export const GIT_REQUESTS_STREAM = 'otterflo:git-requests';
/** runner → API: the list a request's reply lands on. */
export const gitReplyKey = (id: string) => `otterflo:git-replies:${id}`;
/** The runners that serve mirror reads, scored by the time (ms) until which they do. */
export const GIT_READERS = 'otterflo:git-readers';
/** Set while the API has seen a repo's mirror fetched lately: requests then carry no upstream. */
export const mirrorFreshKey = (workspaceId: string, repo: string) => `otterflo:github:mirror-fresh:${workspaceId}:${repo.toLowerCase()}`;
export const gitRequestAad = (id: string) => `git-request:${id}`;
export const gitReplyAad = (id: string) => `git-reply:${id}`;

/** `diff`, `log` and `merge_check`: contracts/git-changes.md, "Mirror reads added". */
export type MirrorOp = 'branches' | 'tree' | 'file' | 'compare' | 'diff' | 'log' | 'merge_check';

export interface MirrorRequest {
  op: MirrorOp;
  workspaceId: string;
  repo: string;
  defaultBranch: string;
  /** The provider's upstream, read access: the runner fetches what is new first. Never logged. */
  upstream?: { url: string; authorization: string };
  ref?: string;
  path?: string;
  offset?: number;
  limit?: number;
  base?: string;
  heads?: string[];
  /** `diff`, `log`, `merge_check`: the other side of the comparison. */
  head?: string;
  /** `diff`: from the merge base of `base` and `head` (default), or from `base` itself. */
  threeDot?: boolean;
  /** `diff`: files listed, at most (default 1,000). */
  maxFiles?: number;
  /** `log`: commits, 1 to 250. */
  max?: number;
}

/** One file of a mirror's `diff`: as a turn's report sends it (contracts/git-changes.md, "TurnChangesReport"). */
export interface MirrorDiffFile {
  path: string;
  oldPath: string | null;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied';
  additions: number;
  deletions: number;
  binary: boolean;
  generated: boolean;
  omitted: 'binary' | 'lock' | 'generated' | 'too_large' | 'total_cap' | 'not_kept' | null;
  oldSha: string | null;
  newSha: string | null;
  mode: { old: string | null; new: string | null } | null;
  patch: string | null;
}

/** A mirror's `diff`: `base...head` (or `base..head`), with the turn report's caps. */
export interface MirrorDiff {
  baseSha: string;
  headSha: string;
  mergeBase: string | null;
  files: MirrorDiffFile[];
  moreFiles: { count: number; additions: number; deletions: number };
  additions: number;
  deletions: number;
}

/** A mirror's `log`: `base..head`, newest first. */
export interface MirrorLog {
  commits: Array<{ sha: string; subject: string; author: string; date: string; parents: string[] }>;
  total: number;
}

/** A mirror's `merge_check`: whether `head` merges into `base` cleanly, at most 50 conflicting paths, and how many more. */
export interface MirrorMergeCheck {
  clean: boolean;
  conflicts: string[];
  more: number;
}

export type MirrorErrorCode = 'no_mirror' | 'not_found' | 'invalid' | 'failed';

export type MirrorReply<T> =
  | { ok: true; result: T; fetchedAt: string | null }
  | { ok: false; error: { code: MirrorErrorCode; message: string; warming?: boolean } };

export interface MirrorBranch {
  name: string;
  sha: string;
  date: string | null;
  author: string | null;
  ahead: number | null;
  behind: number | null;
}

export type Change = 'added' | 'modified' | null;

export interface TreeEntry {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  size: number | null;
  lastCommit: { sha: string; message: string; date: string } | null;
  change: Change;
}

export interface MirrorTree {
  sha: string;
  lastCommit: { sha: string; message: string; author: string; date: string } | null;
  entries: TreeEntry[];
  total: number;
}

export interface MirrorFile {
  sha: string;
  size: number;
  binary: boolean;
  text: string | null;
  truncated: boolean;
  change: Change;
  addedLines: number[];
}

export type MirrorCompare = Record<string, { sha: string; ahead: number; behind: number }>;

// --- `ref` and `path` ------------------------------------------------------------------------------

/** A branch, tag or commit name as git allows it (`git check-ref-format`), at most 255 characters. */
export function isGitRef(ref: string): boolean {
  if (!ref || ref.length > 255) return false;
  if (ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/') || ref.endsWith('.') || ref.endsWith('.lock')) return false;
  if (ref.includes('..') || ref.includes('//') || ref.includes('@{') || ref === '@') return false;
  // Control characters, space and ~ ^ : ? * [ \ are never in a name.
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(ref)) return false;
  return ref.split('/').every((part) => part && !part.startsWith('.'));
}

/** A path inside the repo, from its top: "" for the top. Null when it isn't one. */
export function repoPath(path: string | undefined): string | null {
  const trimmed = (path ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  if (trimmed.length > 4096 || /[\x00]/.test(trimmed)) return null;
  const names = trimmed.split('/');
  if (names.some((name) => !name || name === '.' || name === '..' || name.toLowerCase() === '.git')) return null;
  return names.join('/');
}

// --- folders -----------------------------------------------------------------------------------

/** Folders first, then by name, as GitHub lists them. */
export function sortEntries<T extends { name: string; kind: 'folder' | 'file' }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    const folded = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    return folded || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
}

/** A page's start in a folder, from a cursor (an entry count, as text). Null for a cursor that isn't one. */
export function cursorOffset(cursor: string | undefined): number | null {
  if (cursor === undefined || cursor === '') return 0;
  return /^[0-9]{1,9}$/.test(cursor) ? Number(cursor) : null;
}

/** The cursor of the next page, or null after the last. */
export function nextCursor(offset: number, shown: number, total: number): string | null {
  return offset + shown < total ? String(offset + shown) : null;
}

// --- files -------------------------------------------------------------------------------------

/** Binary, as git decides it: a NUL in the first 8,000 bytes. */
export function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

/** UTF-8 text, without a character the cut at `truncated` split in two. */
export function textOf(bytes: Buffer, truncated: boolean): string {
  let end = bytes.length;
  if (truncated) {
    // Back up over a cut multi-byte character: at most 3 continuation bytes and its lead.
    let back = 0;
    while (back < 4 && end - back - 1 >= 0 && (bytes[end - back - 1]! & 0xc0) === 0x80) back += 1;
    const lead = bytes[end - back - 1];
    if (lead !== undefined && lead >= 0xc0) {
      const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
      if (back + 1 < need) end = end - back - 1;
    }
  }
  return bytes.subarray(0, end).toString('utf8');
}

/**
 * The line numbers a unified diff adds or changes on its new side: each `+` line, counted from its
 * hunk's `+start`. Context lines move the count; `-` lines don't.
 */
export function addedLines(patch: string | null | undefined): number[] {
  if (!patch) return [];
  const added: number[] = [];
  let line = 0;
  let inHunk = false;
  for (const text of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      line = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (text.startsWith('+')) added.push(line++);
    else if (text.startsWith(' ')) line += 1;
    else if (text.startsWith('\\')) continue;
  }
  return added;
}

/** A compare's status as an entry's `change`. */
export function changeOf(status: string | undefined): Change {
  if (status === 'added') return 'added';
  if (status === 'modified' || status === 'renamed') return 'modified';
  return null;
}

// --- checks ------------------------------------------------------------------------------------

/** Check conclusions that count as failed, as FAILED_CONCLUSIONS. */
const FAILED = new Set(['failure', 'timed_out']);

export interface CheckSummary {
  total: number;
  passed: number;
  failed: number;
  running: number;
}

export function summarizeChecks(checks: ReadonlyArray<{ status: string; conclusion: string | null }>): CheckSummary {
  let passed = 0;
  let failed = 0;
  let running = 0;
  for (const check of checks) {
    if (check.status !== 'completed') running += 1;
    else if (check.conclusion && FAILED.has(check.conclusion)) failed += 1;
    else passed += 1;
  }
  return { total: checks.length, passed, failed, running };
}

/** Runs `work` on each item, at most `atOnce` at a time, in order. */
export async function eachAtMost<T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}
