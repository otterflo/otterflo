// The pull request page's shapes (contracts/pull-request-review.md, "Shapes"), as the API answers
// them; the web app's apps/web/src/features/github/pull/types.ts is the same. Framework-free.
import type { DiffAnchor, DiffFile, DiffStats, FileViewed } from '@otterflo/diff';

/*
 * The shapes (contracts/pull-request-review.md, "Shapes" and "REST"), as
 * `/v1/plugins/repos/:mountId/pull-requests/:number` answers them.
 */

export type PullPersonKind = 'person' | 'agent' | 'via_otterflo' | 'bot';

/** Someone on GitHub, with who they are in Otterflo when Otterflo knows. */
export interface PullPerson {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  /** `agent`: an agent's comment through the App ("Otterflo for Alex"); `via_otterflo`: a person's through the App ("Alex Morgan via Otterflo"). */
  kind: PullPersonKind;
  otterflo: { userId: string; name: string } | null;
  agent: { id: string; name: string } | null;
}

export type ReviewerState = 'waiting' | 'commented' | 'approved' | 'changes_requested' | 'dismissed';

export interface Reviewer {
  person: PullPerson;
  team: { slug: string; name: string } | null;
  state: ReviewerState;
  at: string | null;
}

export interface PullCheck {
  id: string;
  kind: 'check_run' | 'status';
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
  required: boolean | null;
  url: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationSeconds: number | null;
  /** GitHub's words, from outside Otterflo: at most 400 characters. */
  summary: string | null;
  /** The error count, "2 errors", or null. */
  annotations: string | null;
  /** A failed GitHub Actions job whose log can be read. */
  logAvailable: boolean;
}

export interface PullComment {
  id: string;
  nodeId: string;
  author: PullPerson;
  body: string;
  createdAt: string;
  updatedAt: string;
  url: string | null;
  review: { id: string; state: string } | null;
}

export interface ReviewThread {
  id: string;
  anchor: DiffAnchor;
  isResolved: boolean;
  isOutdated: boolean;
  resolvedBy: PullPerson | null;
  comments: PullComment[];
  viewerCanReply: boolean;
  viewerCanResolve: boolean;
}

/** The viewer's own draft line comment, kept by Otterflo until posted or submitted. */
export interface ReviewDraft {
  id: string;
  anchor: DiffAnchor;
  commitId: string;
  body: string;
  updatedAt: string;
}

export type TimelineKind =
  | 'opened'
  | 'pushed'
  | 'force_pushed'
  | 'commented'
  | 'reviewed'
  | 'review_requested'
  | 'checks'
  | 'ready_for_review'
  | 'converted_to_draft'
  | 'auto_merge_enabled'
  | 'merged'
  | 'closed'
  | 'reopened';

export interface TimelineItem {
  kind: TimelineKind;
  at: string;
  by: PullPerson | null;
  /**
   * `pushed`: `{ commits: [{ sha, subject }] }`; `commented`: `{ commentId, excerpt, body }`;
   * `reviewed`: `{ state, excerpt, body }`; `review_requested`: `{ reviewer }`; `checks`:
   * `{ state: "passed" | "failed", names }`; `merged`: `{ method }`. `excerpt` is one line of at
   * most 140 characters, `body` the whole text in Markdown, at most 20,000.
   */
  detail: Record<string, unknown> | null;
}

export type MergeMethod = 'squash' | 'merge' | 'rebase';

export type MergeBoxState =
  | 'ready'
  | 'checks_pending'
  | 'checks_failed'
  | 'review_required'
  | 'blocked'
  | 'behind'
  | 'conflicts'
  | 'draft'
  | 'unknown'
  | 'merged'
  | 'closed';

export interface MergeLine {
  kind: 'checks' | 'reviews' | 'base';
  /** null: neither (waiting). */
  ok: boolean | null;
  text: string;
  detail: string | null;
}

export interface MergeBox {
  state: MergeBoxState;
  /** "Ready to merge", "Checks running", "Conflicts with main"… */
  title: string;
  /** The line under the title, when the state has one ("1 check failed that isn't required", "GitHub blocks merging: …"). */
  message: string | null;
  lines: MergeLine[];
  /** The repo's allowed methods, in the order squash, merge, rebase. */
  methods: MergeMethod[];
  autoMerge: { allowed: boolean; shown: boolean; enabled: { method: MergeMethod; by: PullPerson | null; at: string } | null };
  /** Commits the base has that the head doesn't, or null. */
  behindBy: number | null;
  /** The base's commits the head lacks, newest last (at most 5), for the dots of `behind`. */
  baseCommits: Array<{ sha: string; subject: string }>;
  conflicts: { files: string[]; more: number } | null;
  /** The failed check `checks_failed` names, or null. */
  failedCheck: string | null;
  mergedBy: PullPerson | null;
  /** How it was merged, when Otterflo knows: "squash", "merge", "rebase". */
  mergedWith: MergeMethod | null;
}

export type PullAction =
  | 'comment'
  | 'line_comment'
  | 'reply'
  | 'review_comment'
  | 'approve'
  | 'request_changes'
  | 'resolve'
  | 'mark_viewed'
  | 'request_reviewers'
  | 'edit'
  | 'close'
  | 'update_branch'
  | 'merge'
  | 'auto_merge'
  | 'rewrite'
  | 'fix';

export interface PullAbility {
  allowed: boolean;
  /** How it would go: as the person on GitHub, through Otterflo's app, kept in Otterflo only, or null. */
  actsAs: 'person' | 'app' | 'none' | null;
  reason: string | null;
}

export interface PullViewer {
  userId: string;
  name: string;
  isAuthor: boolean;
  github: { available: boolean; connected: boolean; login: string | null; needsReconnect: boolean };
  can: Record<PullAction, PullAbility>;
}

export type BodySource = 'opened' | 'summary' | 'agent' | 'ai' | 'person' | 'github';

export interface BodyBy {
  source: BodySource;
  /** The person, or the agent's person. */
  name: string | null;
  agent: { id: string; name: string } | null;
  at: string;
}

export interface PullConversation {
  taskId: string | null;
  taskTitle: string | null;
  taskStatus: string | null;
  chatId: string | null;
  chatTitle: string | null;
  personId: string | null;
}

export interface PullCounts {
  files: number;
  additions: number;
  deletions: number;
  commits: number;
  checks: number;
  threads: number;
  unresolvedThreads: number;
}

/** Why something on the page can't be shown, and where an owner of the GitHub account fixes it. */
export interface PullProblem {
  message: string;
  url: string | null;
}

export interface PullChecksSummary {
  total: number;
  passed: number;
  failed: number;
  running: number;
  items: PullCheck[];
  /** Why the checks couldn't be read, or null. With one, the rest says nothing: whether any ran isn't known. */
  problem: PullProblem | null;
}

export interface PullWatch {
  on: boolean;
  stoppedReason: string | null;
}

/** `GET …/pull-requests/:number`. */
export interface PullPage {
  mountId: string;
  repo: string;
  number: number;
  url: string;
  nodeId: string;
  title: string;
  body: string;
  bodyBy: BodyBy | null;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  locked: boolean;
  headBranch: string;
  baseBranch: string;
  headSha: string;
  baseSha: string;
  fromFork: boolean;
  author: PullPerson | null;
  /** "Otterflo for Alex Morgan" when Otterflo opened it for a conversation. */
  madeBy: { agent: { id: string; name: string } | null; person: { userId: string; name: string } | null } | null;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  mergedBy: PullPerson | null;
  conversation: PullConversation | null;
  counts: PullCounts;
  checks: PullChecksSummary;
  reviewers: Reviewer[];
  reviewDecision: 'approved' | 'changes_requested' | 'review_required' | null;
  merge: MergeBox;
  viewer: PullViewer;
  watch: PullWatch | null;
}

/** `GET …/files`. */
export interface PullFiles {
  baseSha: string;
  headSha: string;
  source: 'mirror' | 'github';
  stats: DiffStats;
  files: DiffFile[];
  moreFiles: { count: number; additions: number; deletions: number } | null;
  viewed: Record<string, FileViewed>;
  /** What changed in a file, in plain words, by its path: only files that haven't changed since it was written. Null when there are none. */
  words: Record<string, string> | null;
}

/** `GET …/threads`. */
export interface PullThreads {
  threads: ReviewThread[];
  drafts: ReviewDraft[];
}

/** `GET …/timeline`. */
export interface PullTimeline {
  items: TimelineItem[];
  nextCursor: string | null;
}

/** `GET …/checks`. Checks that can't be read are an error with `checks.problem`'s words and `url`. */
export interface PullChecks {
  headSha: string;
  checks: PullCheck[];
}

/** `GET …/checks/:checkId/log`. */
export interface PullCheckLog {
  name: string;
  lines: string[];
  truncated: boolean;
  url: string | null;
}

export interface PullCommit {
  sha: string;
  subject: string;
  author: PullPerson | null;
  date: string | null;
}

/** `GET …/commits`. */
export interface PullCommits {
  commits: PullCommit[];
  total: number;
}

/**
 * `GET …/commits/:sha`: a ChangeSet (contracts/git-changes.md, "Shapes", `scope: "commit"`). Added by
 * the web side (stream R) with only the fields the Commits tab reads, until stream D exports ChangeSet.
 */
export interface PullCommitChanges {
  scope: 'commit';
  base: { ref: string | null; sha: string };
  head: { ref: string | null; sha: string };
  stats: DiffStats;
  files: DiffFile[];
  moreFiles: { count: number; additions: number; deletions: number } | null;
  commit: { sha: string; subject: string; body: string | null; author: string | null; date: string | null } | null;
}

/** `POST …/rewrite`: shown, not saved, until Use it. */
export interface PullRewrite {
  body: string;
  model: { provider: string; id: string };
  usage: { inputTokens: number; outputTokens: number; costCents: number | null };
}

/** `POST …/fix`. */
export interface PullFixAnswer {
  runId: string | null;
  delivered: 'new_run' | 'message';
  chatId?: string;
  taskId?: string;
}

/** `github.pull.updated` on the person's event stream. */
export interface PullUpdatedEvent {
  workspaceId: string;
  mountId: string;
  number: number;
  parts: Array<'header' | 'files' | 'threads' | 'checks' | 'reviews' | 'timeline' | 'merge'>;
}

