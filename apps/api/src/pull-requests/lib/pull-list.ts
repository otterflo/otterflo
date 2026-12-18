// The repo page's pull request list (contracts/github.md, "The repo page"): the GitHub searches
// behind each view and filter, the list's own cursors, a row from GitHub's fields, and Yours' merge
// of the login's pull requests with those Otterflo opened for the viewer. Framework-free.
import { invalid } from '../../common/lib/errors.js';
import type { PullDetails } from '../../github/lib/github-provider.js';

export const PULL_LIST_STATES = ['open', 'closed'] as const;
export const PULL_LIST_VIEWS = ['all', 'review', 'mine', 'agents', 'failing'] as const;
export const PULL_LIST_CHECKS = ['passing', 'failing', 'running'] as const;
export const PULL_LIST_SORTS = ['updated', 'created', 'oldest', 'comments'] as const;

export type PullListState = (typeof PULL_LIST_STATES)[number];
export type PullListView = (typeof PULL_LIST_VIEWS)[number];
export type PullListChecks = (typeof PULL_LIST_CHECKS)[number];
export type PullListSort = (typeof PULL_LIST_SORTS)[number];

/** Rows a page. */
export const PULL_PAGE = 25;
/** How many of Yours' rows from Otterflo are read by number, newest first. */
export const MINE_LOOKUPS = 20;
/** How many of the login's own pull requests Yours merges with Otterflo's. */
export const MINE_SEARCH = 100;
/** GitHub's search stops at 1,000 results. */
export const SEARCH_LIMIT = 1_000;
/** The repo's own list pages past that: a cursor's offset stays under this. */
export const MAX_OFFSET = 100_000;
/** Words of the search box GitHub is asked for. */
export const MAX_WORDS = 10;

/** What the quick views' counts are asked for (`GET …/pull-request-list/views`): the state and the filters. */
export type PullViewsAsk = Pick<PullListAsk, 'state' | 'author' | 'checks' | 'q'>;

/** What the list was asked for (`GET …/pull-request-list`). */
export interface PullListAsk {
  state: PullListState;
  view: PullListView;
  /** A GitHub login. */
  author: string | null;
  checks: PullListChecks | null;
  q: string;
  sort: PullListSort;
  cursor: string | null;
}

/** A login as GitHub allows it: letters, digits and single dashes, at most 39. */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** An App's slug as GitHub writes it in `author:app/<slug>`. */
const APP_SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** The search box's words, each in double quotes so a typed qualifier stays a word; at most 10. */
export function searchWords(q: string): string[] {
  return q
    .replace(/["\\]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, MAX_WORDS)
    .map((word) => `"${word.slice(0, 100)}"`);
}

const CHECKS_QUALIFIER: Record<PullListChecks, string> = { passing: 'status:success', failing: 'status:failure', running: 'status:pending' };
const SORT_QUALIFIER: Record<PullListSort, string> = { updated: 'sort:updated-desc', created: 'sort:created-desc', oldest: 'sort:created-asc', comments: 'sort:comments-desc' };

/** Who the views are about: the viewer's GitHub login, and the App Otterflo acts as. */
export interface ViewContext {
  login: string | null;
  appSlug: string | null;
}

/** A view's qualifier; null when it can't be searched (no login for review or Yours, no slug for agents); "" for all. */
export function viewQualifier(view: PullListView, context: ViewContext): string | null {
  switch (view) {
    case 'all':
      return '';
    case 'review':
      return context.login ? `review-requested:${context.login}` : null;
    case 'mine':
      return context.login ? `author:${context.login}` : null;
    case 'agents':
      return context.appSlug ? `author:app/${context.appSlug}` : null;
    case 'failing':
      return CHECKS_QUALIFIER.failing;
  }
}

/** One GitHub search's text: the repo's pull requests in a state, with the filters, a view's qualifier and the sort. */
export function searchText(repo: string, input: { state: PullListState; author: string | null; checks: PullListChecks | null; q: string; sort: PullListSort; qualifier: string }): string {
  const parts = [`repo:${repo}`, 'is:pr', `is:${input.state}`];
  if (input.qualifier) parts.push(input.qualifier);
  if (input.author) parts.push(`author:${input.author}`);
  if (input.checks) parts.push(CHECKS_QUALIFIER[input.checks]);
  parts.push(...searchWords(input.q));
  parts.push(SORT_QUALIFIER[input.sort]);
  return parts.join(' ');
}

/** Whether the Author or Checks menu or the search box narrows the list. */
export const isFiltered = (ask: Pick<PullListAsk, 'author' | 'checks' | 'q'>): boolean => !!(ask.author || ask.checks || searchWords(ask.q).length);

/** GitHub's order for the repo's own list, by sort; Most commented is a search's alone. */
const LIST_ORDER: Partial<Record<PullListSort, { field: 'UPDATED_AT' | 'CREATED_AT'; direction: 'ASC' | 'DESC' }>> = {
  updated: { field: 'UPDATED_AT', direction: 'DESC' },
  created: { field: 'CREATED_AT', direction: 'DESC' },
  oldest: { field: 'CREATED_AT', direction: 'ASC' },
};
/** The repo's own list's states: Closed is closed and merged, as `is:closed` finds them. */
export const LIST_STATES: Record<PullListState, string[]> = { open: ['OPEN'], closed: ['CLOSED', 'MERGED'] };

/**
 * The repo's own list, in GitHub's order, when nothing needs a search: All, no Author, Checks or
 * words, and a sort the list has (not Most commented). Null when the page must search.
 */
export function listOrder(ask: Pick<PullListAsk, 'view' | 'author' | 'checks' | 'q' | 'sort'>): { field: 'UPDATED_AT' | 'CREATED_AT'; direction: 'ASC' | 'DESC' } | null {
  if (ask.view !== 'all' || isFiltered(ask)) return null;
  return LIST_ORDER[ask.sort] ?? null;
}

/** The App's slug for `author:app/…`, or null when the provider can't say (contracts/github.md, "The repo page"). */
export function appSlugOf(provider: string, setting: string | undefined): string | null {
  if (provider === 'fake') return 'otterflo-fake';
  if (provider === 'cloud') return 'otterflo';
  return setting && APP_SLUG.test(setting) ? setting : null;
}

// --- the list's own cursors --------------------------------------------------------------------------

/** Where a page starts: its offset, and GitHub's cursor after (Next) or before (Previous) it. */
export interface PullCursor {
  o: number;
  a?: string;
  b?: string;
}

export function encodeCursor(cursor: PullCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** A cursor this route made, or `400 invalid`. */
export function decodeCursor(text: string | null | undefined): PullCursor {
  if (!text) return { o: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    throw invalid("That page of the list isn't one Otterflo gave.");
  }
  const cursor = parsed as Partial<PullCursor> | null;
  const ok =
    !!cursor &&
    typeof cursor === 'object' &&
    Number.isInteger(cursor.o) &&
    cursor.o! >= 0 &&
    cursor.o! < MAX_OFFSET &&
    cursor.o! % PULL_PAGE === 0 &&
    (cursor.a === undefined || (typeof cursor.a === 'string' && cursor.a.length > 0 && cursor.a.length <= 200)) &&
    (cursor.b === undefined || (typeof cursor.b === 'string' && cursor.b.length > 0 && cursor.b.length <= 200)) &&
    !(cursor.a !== undefined && cursor.b !== undefined);
  if (!ok) throw invalid("That page of the list isn't one Otterflo gave.");
  return { o: cursor.o!, ...(cursor.a ? { a: cursor.a } : {}), ...(cursor.b ? { b: cursor.b } : {}) };
}

// --- a row from GitHub's fields ------------------------------------------------------------------------

/** A pull request as `RepoPullRequests` reads it (lib/pull-list-operation.ts, the `PullRow` fragment). */
export interface RawListPull {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  headRefName: string;
  baseRefName: string;
  totalCommentsCount: number | null;
  author: { __typename?: string; login: string; avatarUrl?: string | null; name?: string | null } | null;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  latestOpinionatedReviews: { nodes: Array<{ state: string } | null> | null } | null;
  reviewRequests: { totalCount: number } | null;
  /** Fields GitHub refused on this row (its answer's errors, `markBlanks`): their lanes stay empty. */
  blank?: string[];
  commits: {
    nodes: Array<{
      commit: {
        statusCheckRollup: {
          state: string;
          contexts: {
            checkRunCountsByState: Array<{ state: string; count: number }> | null;
            statusContextCountsByState: Array<{ state: string; count: number }> | null;
          } | null;
        } | null;
      } | null;
    } | null> | null;
  } | null;
}

export interface PullRowChecks {
  state: 'passed' | 'failed' | 'running' | 'none';
  total: number;
  passed: number;
  failed: number;
  running: number;
}

export type PullRowReview = 'approved' | 'changes_requested' | 'review_required' | null;

/** "Reads": failed, running and passed as Otterflo counts them (contracts/github.md, Check). */
const RUN_FAILED = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE']);
const RUN_RUNNING = new Set(['QUEUED', 'IN_PROGRESS', 'PENDING', 'WAITING', 'REQUESTED']);
const RUN_PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const STATUS_FAILED = new Set(['FAILURE', 'ERROR']);
const STATUS_RUNNING = new Set(['PENDING', 'EXPECTED']);
const STATUS_PASSED = new Set(['SUCCESS']);

/** The head commit's checks and statuses, counted by state. */
export function checksOf(raw: Pick<RawListPull, 'commits'>): PullRowChecks {
  const contexts = raw.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  const counts = { total: 0, passed: 0, failed: 0, running: 0 };
  for (const { state, count } of contexts?.checkRunCountsByState ?? []) {
    counts.total += count;
    if (RUN_FAILED.has(state)) counts.failed += count;
    else if (RUN_RUNNING.has(state)) counts.running += count;
    else if (RUN_PASSED.has(state)) counts.passed += count;
  }
  for (const { state, count } of contexts?.statusContextCountsByState ?? []) {
    counts.total += count;
    if (STATUS_FAILED.has(state)) counts.failed += count;
    else if (STATUS_RUNNING.has(state)) counts.running += count;
    else if (STATUS_PASSED.has(state)) counts.passed += count;
  }
  const state = counts.failed ? 'failed' : counts.running ? 'running' : counts.passed ? 'passed' : 'none';
  return { state, ...counts };
}

/** GitHub's decision; without one (the repo asks for no review), what the latest reviews and requests say. */
export function reviewOf(raw: Pick<RawListPull, 'reviewDecision' | 'latestOpinionatedReviews' | 'reviewRequests'>): PullRowReview {
  if (raw.reviewDecision === 'APPROVED') return 'approved';
  if (raw.reviewDecision === 'CHANGES_REQUESTED') return 'changes_requested';
  if (raw.reviewDecision === 'REVIEW_REQUIRED') return 'review_required';
  const states = (raw.latestOpinionatedReviews?.nodes ?? []).flatMap((node) => (node ? [node.state] : []));
  if (states.includes('CHANGES_REQUESTED')) return 'changes_requested';
  if (states.includes('APPROVED')) return 'approved';
  return (raw.reviewRequests?.totalCount ?? 0) > 0 ? 'review_required' : null;
}

export interface PullRowAuthor {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  kind: 'person' | 'bot';
}

export interface PullRowView {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  branch: string;
  baseBranch: string;
  author: PullRowAuthor | null;
  openedFor: { userId: string; name: string } | null;
  checks: PullRowChecks;
  review: PullRowReview;
  /** Null when it isn't known (the open list the page falls back to). */
  comments: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** What Otterflo knows of the rows: whom it opened each for, and the members whose logins wrote the others. */
export interface RowLabels {
  /** By pull request number, then by head branch: the branch row's person. */
  openedFor: (number: number, branch: string) => { userId: string; name: string } | null;
  /** Members by their linked login, lower case. */
  members: ReadonlyMap<string, { userId: string; name: string }>;
}

export const isBot = (author: RawListPull['author']): boolean => !!author && (author.__typename === 'Bot' || /\[bot\]$/i.test(author.login));

/** The fields the review lane is read from. */
const REVIEW_FIELDS = new Set(['reviewDecision', 'latestOpinionatedReviews', 'reviewRequests']);

/** Whether a row's review lane must stay empty: GitHub refused one of the fields it is read from. */
export const reviewRefused = (blank: readonly string[] | undefined): boolean => !!blank?.some((field) => REVIEW_FIELDS.has(field));

/** A row whose checks aren't known: the lane stays empty. */
export const UNKNOWN_CHECKS: PullRowChecks = { state: 'none', total: 0, passed: 0, failed: 0, running: 0 };

/**
 * A row of the open list the page falls back to (REST's `GET /repos/{repo}/pulls`, the list the
 * tab's count comes from): the lanes REST doesn't give (checks, review, comments) stay empty.
 */
export function restRowOf(pull: PullDetails, labels: RowLabels): PullRowView {
  const member = pull.author ? (labels.members.get(pull.author.toLowerCase()) ?? null) : null;
  return {
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state: pull.merged ? 'merged' : pull.state,
    draft: pull.draft,
    branch: pull.headRef,
    baseBranch: pull.baseRef,
    author: pull.author ? { login: pull.author, name: member?.name ?? null, avatarUrl: null, kind: isBot({ login: pull.author }) ? 'bot' : 'person' } : null,
    openedFor: labels.openedFor(pull.number, pull.headRef),
    checks: UNKNOWN_CHECKS,
    review: null,
    comments: null,
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
  };
}

export function rowOf(raw: RawListPull, labels: RowLabels): PullRowView {
  const author = raw.author;
  const member = author ? (labels.members.get(author.login.toLowerCase()) ?? null) : null;
  return {
    number: raw.number,
    title: raw.title,
    url: raw.url,
    state: raw.state === 'MERGED' ? 'merged' : raw.state === 'CLOSED' ? 'closed' : 'open',
    draft: raw.isDraft,
    branch: raw.headRefName,
    baseBranch: raw.baseRefName,
    author: author
      ? { login: author.login, name: member?.name ?? author.name ?? null, avatarUrl: author.avatarUrl ?? null, kind: isBot(author) ? 'bot' : 'person' }
      : null,
    openedFor: labels.openedFor(raw.number, raw.headRefName),
    checks: checksOf(raw),
    // A lane GitHub refused a field of stays empty rather than read from what is left.
    review: reviewRefused(raw.blank) ? null : reviewOf(raw),
    comments: raw.blank?.includes('totalCommentsCount') ? null : (raw.totalCommentsCount ?? 0),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// --- Yours: the login's pull requests and Otterflo's for the viewer ----------------------------------------

/** Whether a pull request read by number belongs in the list: as the search would have found it. */
export function matchesAsk(raw: RawListPull, ask: Pick<PullListAsk, 'state' | 'author' | 'checks' | 'q'>): boolean {
  const open = raw.state === 'OPEN';
  if (ask.state === 'open' ? !open : open) return false;
  if (ask.author && raw.author?.login.toLowerCase() !== ask.author.toLowerCase()) return false;
  if (ask.checks) {
    const state = checksOf(raw).state;
    if (ask.checks === 'failing' ? state !== 'failed' : ask.checks === 'running' ? state !== 'running' : state !== 'passed') return false;
  }
  const words = searchWords(ask.q).map((word) => word.slice(1, -1).toLowerCase());
  const text = `${raw.title} ${raw.headRefName}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The order a sort puts rows in, as GitHub's search does. */
export function sortRows<T extends Pick<RawListPull, 'number' | 'createdAt' | 'updatedAt' | 'totalCommentsCount'>>(rows: T[], sort: PullListSort): T[] {
  const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);
  const by: Record<PullListSort, (a: T, b: T) => number> = {
    updated: (a, b) => time(b.updatedAt) - time(a.updatedAt),
    created: (a, b) => time(b.createdAt) - time(a.createdAt),
    oldest: (a, b) => time(a.createdAt) - time(b.createdAt),
    comments: (a, b) => (b.totalCommentsCount ?? 0) - (a.totalCommentsCount ?? 0),
  };
  return [...rows].sort((a, b) => by[sort](a, b) || b.number - a.number);
}

/** Yours: the login's search rows and Otterflo's rows read by number, each once, in the sort's order. */
export function mergeMine(searched: RawListPull[], looked: RawListPull[], ask: Pick<PullListAsk, 'state' | 'author' | 'checks' | 'q' | 'sort'>): RawListPull[] {
  const seen = new Set<number>();
  const all: RawListPull[] = [];
  for (const raw of [...searched, ...looked.filter((each) => matchesAsk(each, ask))]) {
    if (seen.has(raw.number)) continue;
    seen.add(raw.number);
    all.push(raw);
  }
  return sortRows(all, ask.sort);
}
