import type { DiffFile, DiffFileSummary, DiffStats, FileViewed } from "@otterflo/diff";

/*
 * What an agent changed, as the API serves it (contracts/git-changes.md, "Shapes" and "REST"): a
 * turn's changes per repo, the whole branch, its commits, and Undo this turn.
 */

/** The files a list leaves out, counted in its totals. */
export interface MoreFiles {
  count: number;
  additions: number;
  deletions: number;
}

export type UndoMode = "drop" | "revert";
export type UndoState = "pending" | "done" | "conflict" | "failed" | "moot";

/** An undo of one turn in one repo ("Undo this turn"). */
export interface TurnUndo {
  id: string;
  mode: UndoMode;
  state: UndoState;
  /** The reverting commit, once done (revert), or the local "Undo:" commit (drop). */
  sha: string | null;
  /** The files later changes touched (`conflict`). */
  conflictFiles: string[];
  /** In words, for `failed` (and the API's own notes). */
  message: string | null;
  by: { userId: string; name: string };
  at: string;
  settledAt: string | null;
}

/** Whether the caller may undo a turn, and how; `reason` in words when not. */
export interface UndoAbility {
  allowed: boolean;
  mode: UndoMode | null;
  reason: string | null;
}

/** One turn (contracts/git-changes.md, "Words"): labeled by its first words, its agent and when. */
export interface TurnInfo {
  runId: string;
  turn: number;
  at: string;
  agent: { id: string; name: string };
  person: { userId: string; name: string };
  /** The first 80 characters of the prompt that started it; empty when the reader can't see that prompt. */
  title: string;
  startSha: string;
  endSha: string;
  pushed: boolean;
  commits: Array<{ sha: string; subject: string }>;
  commitCount: number;
  undo: TurnUndo | null;
  canUndo: UndoAbility;
}

export interface ChangeRef {
  ref: string;
  sha: string;
}

export type ChangeScope = "turn" | "branch" | "commit";
export type ChangeSource = "turn" | "snapshot" | "mirror" | "github";

/** One commit's own facts, for `scope: "commit"`. */
export interface ChangeCommit {
  sha: string;
  subject: string;
  body: string | null;
  author: string | { name: string } | null;
  date: string | null;
}

/** The caller's own marks on the branch ("Viewed and new to you"). */
export interface ChangeViewer {
  viewed: Record<string, FileViewed>;
  newToYou: string[];
  seenSha: string | null;
}

/** The answer of every diff scope. */
export interface ChangeSet {
  scope: ChangeScope;
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  base: ChangeRef;
  head: ChangeRef;
  /** GitHub has `head.sha`. */
  pushed: boolean;
  source: ChangeSource;
  stats: DiffStats;
  files: DiffFile[];
  moreFiles: MoreFiles;
  turn: TurnInfo | null;
  commit: ChangeCommit | null;
  viewer: ChangeViewer;
}

/** A commit of the branch (`scope=commits`). */
export interface BranchCommit {
  sha: string;
  subject: string;
  /** `agent` set for a commit a kept turn made; `name` the person it was for. */
  author: { name: string; agent: { id: string; name: string } | null };
  date: string;
  pushed: boolean;
  turn: { runId: string; turn: number } | null;
  newToYou: boolean;
}

export interface BranchCommits {
  commits: BranchCommit[];
  total: number;
  pushed: boolean;
  source: ChangeSource;
}

/** One repo a turn changed, as `GET /v1/runs/:runId/changes` lists it. */
export interface TurnRepoChanges {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  stats: DiffStats;
  /** At most 50. */
  files: DiffFileSummary[];
  moreFiles: MoreFiles;
  commitCount: number;
  pushed: boolean;
  undo: TurnUndo | null;
  canUndo: UndoAbility;
}

/** `GET /v1/runs/:runId/changes`: the conversation it belongs to, and each turn's repos. */
export interface RunChanges {
  runId: string;
  workspaceId: string;
  chatId: string | null;
  taskId: string | null;
  turns: Array<{ turn: number; at: string; repos: TurnRepoChanges[] }>;
}

/** The run event `git.changes`: a turn's changes in one repo were saved. */
export interface GitChangesEvent {
  turn: number;
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  stats: DiffStats;
  /** At most 20. */
  files: DiffFileSummary[];
  moreFiles: MoreFiles;
}

/** The me-event `github.changes.updated`: a turn was saved, an undo moved, or a push marked turns pushed. */
export interface GithubChangesUpdated {
  workspaceId: string;
  mountId: string;
  taskId?: string | null;
  chatId?: string | null;
  branch: string;
  runId?: string | null;
  turn?: number | null;
  what: "turn" | "undo" | "push";
}

/** Whose conversation a diff belongs to: a chat's, or a task's in a workspace. */
export type Conversation = { kind: "chat"; chatId: string } | { kind: "task"; taskId: string; workspaceId: string };

/** The scopes the changes route takes. */
export type ChangesQuery =
  | { scope: "turn"; runId: string; turn: number; path?: string }
  | { scope: "turns" }
  | { scope: "branch"; path?: string }
  | { scope: "commits"; sha?: undefined }
  | { scope: "commits"; sha: string; path?: string };
