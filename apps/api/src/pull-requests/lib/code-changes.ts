// The changes across a workspace's repos (contracts/github.md, "Changes across repos"): GitHub's
// open pull requests joined with the branches of Otterflo's conversations, whether one is ready to
// merge, and where a page of them ends. Framework-free.
import type { PullDetails } from '../../github/lib/github-provider.js';
import type { PullRequestState } from '../../github/lib/github-types.js';
import { fromFork } from '../../github/lib/merge-cards.js';

export const CODE_CHANGE_STATES = ['open', 'merged'] as const;
export type CodeChangeState = (typeof CODE_CHANGE_STATES)[number];

/** Why a repo's open pull requests couldn't be read. */
export const UNREAD_REASONS = ['disconnected', 'rate_limited', 'unreachable'] as const;
export type UnreadReason = (typeof UNREAD_REASONS)[number];

/** The open pull requests read of a repo, at most: the newest GitHub has. */
export const OPEN_PULLS = 100;

/** A repo's open pull requests, as GitHub listed them. */
export interface OpenPulls {
  /** Null when there is no list, from now or before. */
  pulls: PullDetails[] | null;
  /** When GitHub was asked for it (ms). */
  readAt: number;
  /** Set when it couldn't be read now: `pulls` are from before. */
  unread: UnreadReason | null;
}

/** A conversation's branch as its row has it (`github_task_branches`). */
export interface ChangeRow {
  id: string;
  mountId: string;
  /** Its conversation: exactly one of the two. */
  chatId: string | null;
  taskId: string | null;
  branch: string;
  startedBy: string | null;
  updatedAt: Date;
  mergedAt: Date | null;
  /** It got work since its pull request was merged. */
  workedSince: boolean;
  /** Null without a pull request. */
  number: number | null;
  url: string | null;
  title: string | null;
  state: PullRequestState | null;
  draft: boolean;
  headSha: string | null;
  mergeState: string | null;
  mergeStateSha: string | null;
  additions: number | null;
  deletions: number | null;
  files: number | null;
}

/** The pull request of a change, as last heard of it. */
export interface ChangePull {
  number: number;
  url: string;
  title: string;
  draft: boolean;
  /** Its newest commit; null when that isn't sure. */
  headSha: string | null;
  headRef: string;
  /** From GitHub's list only. */
  author: string | null;
  updatedAt: string | null;
}

/** One change: a pull request, a conversation's or a person's own, or a conversation's branch without one. */
export interface Change {
  mountId: string;
  row: ChangeRow | null;
  pull: ChangePull | null;
  /** Its pull request's size as GitHub has it, or had it when it could last be asked. Null when not known. */
  size: ChangeSize | null;
}

export interface ChangeSize {
  files: number;
  added: number;
  removed: number;
}

/** GitHub's list can miss what happened in its last moments: a row changed this long before it was asked is still the newer one (ms). */
const LIST_LAG_MS = 5_000;

const isOpen = (row: ChangeRow) => row.number !== null && (row.state === null || row.state === 'open');

const pullOfRow = (row: ChangeRow): ChangePull => ({
  number: row.number!,
  url: row.url ?? '',
  title: row.title ?? '',
  draft: row.draft,
  headSha: row.headSha,
  headRef: row.branch,
  author: null,
  updatedAt: null,
});

/**
 * What is open in one repo: GitHub's open pull requests, each with the conversation's branch it is
 * of, then the conversations' branches GitHub's list doesn't have. Whichever was heard of last wins:
 * a pull request opened, closed or merged since GitHub was asked is as its row says, and one its row
 * calls open that a newer, whole list doesn't have was closed there. A branch with work since its
 * pull request was merged is one without. Which of those count is for whoever reads their work.
 */
export function openChanges(mount: { id: string }, list: OpenPulls, rows: readonly ChangeRow[]): Change[] {
  const newer = (row: ChangeRow) => !list.pulls || row.updatedAt.getTime() >= list.readAt - LIST_LAG_MS;
  const byNumber = new Map(rows.map((row) => [row.number, row]));
  const byBranch = new Map(rows.map((row) => [row.branch, row]));
  const joined = new Set<ChangeRow>();
  const changes: Change[] = [];
  const add = (row: ChangeRow | null, pull: ChangePull | null) =>
    changes.push({
      mountId: mount.id,
      row,
      // GitHub can't be asked now: a newer commit may be there.
      pull: pull && list.unread ? { ...pull, headSha: null } : pull,
      size: row && pull && row.number === pull.number ? sizeAt(row, pull.headSha) : null,
    });
  for (const listed of list.pulls ?? []) {
    const row = byNumber.get(listed.number) ?? (fromFork(listed) ? undefined : byBranch.get(listed.headRef)) ?? null;
    if (row) joined.add(row);
    const { number, url, title, draft, headSha, headRef, author, updatedAt } = listed;
    let pull: ChangePull = { number, url, title, draft, headSha, headRef, author, updatedAt };
    if (row?.number === number) {
      // Merged is for good. A closed one can be open again.
      if (!isOpen(row) && (row.state === 'merged' || newer(row))) continue;
      if (newer(row)) pull = { ...pullOfRow(row), headSha: !row.headSha || row.headSha === headSha ? headSha : null, author, updatedAt };
    }
    add(row, pull);
  }
  const whole = !!list.pulls && list.pulls.length < OPEN_PULLS;
  for (const row of rows) {
    if (joined.has(row)) continue;
    if (row.number === null || (row.state === 'merged' && row.workedSince)) add(row, null);
    else if (isOpen(row) && (!whole || newer(row))) add(row, pullOfRow(row));
  }
  return changes;
}

/** GitHub's `mergeable_state`s that merge now. Never `unstable`: something on it failed, or still runs. */
const MERGES = new Set(['clean', 'has_hooks']);

/**
 * Whether an open pull request can be merged now (contracts/github.md, "Ready to merge"): GitHub's
 * last word on it, and only when it was about its newest commit. Null when that isn't known, and for
 * one no conversation has.
 */
export function readyToMerge(change: Change): boolean | null {
  const { pull, row } = change;
  if (!pull || !row || row.number !== pull.number) return null;
  if (pull.draft) return false;
  if (!row.mergeState || !pull.headSha || row.mergeStateSha !== pull.headSha) return null;
  return MERGES.has(row.mergeState);
}

/** A pull request's size as GitHub said it of `headSha`. */
export function sizeAt(row: ChangeRow, headSha: string | null): ChangeSize | null {
  if (!headSha || row.mergeStateSha !== headSha || row.files === null || row.additions === null || row.deletions === null) return null;
  return { files: row.files, added: row.additions, removed: row.deletions };
}

// --- pages ----------------------------------------------------------------------------------------

/** Where a page ends: its last change's time, and its id among those of the same time. */
export interface Place {
  /** ISO 8601, as precise as the list is sorted by. */
  at: string;
  id: string;
}

const TIME = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** What a place's id is: among the merged always the branch's, among the open mostly `<mountId>:<number>`. */
const ID: Record<CodeChangeState, RegExp> = { open: new RegExp(`^${UUID}(:[1-9]\\d{0,9})?$`), merged: new RegExp(`^${UUID}$`) };

/** A time the database takes as well: to JavaScript February 31 is a day in March. */
const isTime = (at: string) => TIME.test(at) && new Date(at).toJSON()?.slice(0, 19) === at.slice(0, 19);

export function encodePlace(state: CodeChangeState, place: Place): string {
  return Buffer.from(JSON.stringify([state, place.at, place.id])).toString('base64url');
}

/** The place in a cursor this list gave for the same state, else null. */
export function decodePlace(state: CodeChangeState, cursor: string): Place | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 3) return null;
    const [of, at, id] = parsed as unknown[];
    if (of !== state || typeof at !== 'string' || !isTime(at) || typeof id !== 'string' || !ID[state].test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

/** Newest first, then by id: the page after `place`, and whether more follows. */
export function pageAfter<T extends { at: Date; id: string }>(changes: readonly T[], place: Place | null, limit: number): { page: T[]; more: boolean } {
  const sorted = [...changes].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : 1));
  const from = place ? Date.parse(place.at) : 0;
  const rest = place ? sorted.filter((change) => change.at.getTime() < from || (change.at.getTime() === from && change.id > place.id)) : sorted;
  return { page: rest.slice(0, limit), more: rest.length > limit };
}
