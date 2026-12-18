// What the runner sends at a turn's end and what the API serves (contracts/git-changes.md,
// "Internal routes", "Shapes", "REST"). Framework-free.
import type { DiffFile, DiffFileStatus, DiffFileSummary, DiffOmitted, DiffStats, FileViewed } from '@otterflo/diff';

/** The files a list leaves out, counted in its totals. */
export interface MoreFiles {
  count: number;
  additions: number;
  deletions: number;
}

export const NO_MORE_FILES: MoreFiles = { count: 0, additions: 0, deletions: 0 };

/** One file of a TurnChangesReport (and of the mirror's `diff`): counts, flags and git's own text. */
export interface ReportFile {
  path: string;
  oldPath: string | null;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  generated: boolean;
  omitted: DiffOmitted | null;
  oldSha: string | null;
  newSha: string | null;
  mode: { old: string | null; new: string | null } | null;
  /** Git's text for this one file, from its `diff --git` line; null when `omitted` is set. */
  patch: string | null;
}

export interface ReportCommit {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

export interface ReportSnapshot {
  mergeBase: string;
  files: ReportFile[];
  moreFiles: MoreFiles;
  additions: number;
  deletions: number;
}

/** `POST /internal/runs/:runId/turns/:turn/changes`. */
export interface TurnChangesReport {
  mountId: string;
  branch: string;
  baseBranch: string;
  startSha: string;
  endSha: string;
  startClean: boolean;
  endClean: boolean;
  commits: ReportCommit[];
  commitCount: number;
  files: ReportFile[];
  moreFiles: MoreFiles;
  additions: number;
  deletions: number;
  /** What the whole branch changes as it stands at the turn's end; null without a merge base. */
  snapshot: ReportSnapshot | null;
}

/** A kept file: a DiffFileSummary with what says why its hunks are missing and its blobs. */
export type KeptFile = DiffFileSummary & Pick<DiffFile, 'omitted' | 'oldSha' | 'newSha' | 'mode'>;

export type UndoMode = 'drop' | 'revert';
export type UndoState = 'pending' | 'done' | 'conflict' | 'failed' | 'moot';
export const UNDO_STATES: readonly UndoState[] = ['pending', 'done', 'conflict', 'failed', 'moot'];

export interface TurnUndoView {
  id: string;
  mode: UndoMode;
  state: UndoState;
  sha: string | null;
  conflictFiles: string[];
  message: string | null;
  by: { userId: string; name: string };
  at: string;
  settledAt: string | null;
}

export interface UndoAbility {
  allowed: boolean;
  mode: UndoMode | null;
  reason: string | null;
}

export interface TurnInfoView {
  runId: string;
  turn: number;
  at: string;
  agent: { id: string; name: string };
  person: { userId: string; name: string };
  title: string;
  startSha: string;
  endSha: string;
  pushed: boolean;
  commits: Array<{ sha: string; subject: string }>;
  commitCount: number;
  undo: TurnUndoView | null;
  canUndo: UndoAbility;
}

export type ChangeScope = 'turn' | 'branch' | 'commit';
export type ChangeSource = 'turn' | 'snapshot' | 'mirror' | 'github';

export interface ChangeViewer {
  viewed: Record<string, FileViewed>;
  newToYou: string[];
  seenSha: string | null;
}

export interface ChangeSetView {
  scope: ChangeScope;
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  pushed: boolean;
  source: ChangeSource;
  stats: DiffStats;
  files: DiffFile[];
  moreFiles: MoreFiles;
  turn: TurnInfoView | null;
  commit: { sha: string; subject: string; body: string | null; author: string; date: string | null } | null;
  viewer: ChangeViewer;
}

export interface BranchCommitView {
  sha: string;
  subject: string;
  author: { name: string; agent: { id: string; name: string } | null };
  date: string;
  pushed: boolean;
  turn: { runId: string; turn: number } | null;
  newToYou: boolean;
}

export interface TurnRepoChangesView {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  stats: DiffStats;
  files: DiffFileSummary[];
  moreFiles: MoreFiles;
  commitCount: number;
  pushed: boolean;
  undo: TurnUndoView | null;
  canUndo: UndoAbility;
}
