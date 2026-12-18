import type { CheckInfo } from './github-provider.js';

// The fake GitHub's answers to the repo page's `RepoPullRequests` and `RepoPullRequestCounts`
// (contracts/github.md, "The repo page"): GitHub's issue search over the fake's pull requests, with
// the qualifiers Otterflo sends (`repo:`, `is:`, `author:` and `author:app/…`, `review-requested:`,
// `status:`, `sort:`, quoted words), the repo's own list in an order with its totals, GitHub's
// `cursor:<n>` cursors, and pull requests read by number. Modes for tests: row fields GitHub
// refuses the token (`refused`: each `FORBIDDEN` at its path, the rest answered, as for an
// installation without Checks or Commit statuses), and GitHub's limits (`ListLimit`). lib/fake-github-api.ts routes the operations here, for the fake
// provider and the fake cloud alike. Framework-free; never in production.

/** A pull request as the fake keeps it. */
export interface FakeSearchPull {
  repo: string;
  number: number;
  url: string;
  title: string;
  body: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
  headRef: string;
  headSha: string;
  baseRef: string;
  author: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** What the search reads of the fake: its pull requests, and their checks, reviews, requests and comments. */
export interface FakeSearchState {
  pulls: readonly FakeSearchPull[];
  checks(repo: string, sha: string): readonly CheckInfo[];
  /** Each reviewer's latest review that approved or asked for changes. */
  reviews(repo: string, number: number): ReadonlyArray<{ author: string; state: 'APPROVED' | 'CHANGES_REQUESTED' }>;
  requested(repo: string, number: number): readonly string[];
  /** GitHub's `reviewDecision`, as the fake's pull request page has it. */
  reviewDecision(repo: string, number: number): 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  comments(repo: string, number: number): number;
  /**
   * Row fields GitHub refuses the token, as tests set them: `statusCheckRollup` (Checks or Commit
   * statuses not accepted), `latestOpinionatedReviews`, `reviewDecision`, `author.name`. Each is
   * `null` in the data with a `FORBIDDEN` error at its path; the rest is answered.
   */
  refused?: ReadonlySet<string>;
}

/**
 * GitHub's limits on the list's calls, as tests set them: `search` refuses a call that searches
 * (a secondary limit: `403` with `Retry-After`), `graphql` every call (GraphQL's `RATE_LIMITED`, no
 * calls left until `x-ratelimit-reset`).
 */
export interface ListLimit {
  what: 'search' | 'graphql';
  retryAfterSeconds: number;
}

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
type Errors = Array<{ type: string; message: string; path: Array<string | number> }>;

const NOT_ACCESSIBLE = 'Resource not accessible by integration';

/** GitHub's refusal of a call the limit holds, or null. */
export function limitAnswer(limit: ListLimit | null, searches: boolean): Answer | null {
  if (!limit) return null;
  if (limit.what === 'search') {
    if (!searches) return null;
    return {
      status: 403,
      body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', documentation_url: 'https://docs.github.com/graphql' },
      headers: { 'retry-after': String(limit.retryAfterSeconds) },
    };
  }
  return {
    status: 200,
    body: { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for installation.' }] },
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + limit.retryAfterSeconds) },
  };
}

/** Whether `RepoPullRequests` or `RepoPullRequestCounts` searches with these variables. */
export function listSearches(operation: string, variables: Record<string, unknown>): boolean {
  if (operation === 'RepoPullRequests') return !!variables.searched || !!variables.counted;
  return ['withReview', 'withMine', 'withAgents', 'withFailing'].some((name) => !!variables[name]);
}

/** `RepoPullRequests`, as GitHub answers it: `{ data }`, with `errors` beside it for refused rollups, or `{ errors }` for a number the repo hasn't. */
export function repoPullRequests(state: FakeSearchState, variables: Record<string, unknown>): Answer {
  const data: Record<string, unknown> = {};
  const errors: Errors = [];
  if (variables.searched) {
    const found = search(state, String(variables.rows ?? ''));
    data.rows = connection(state, found, variables, ['rows'], errors, 'issueCount');
  }
  if (variables.counted) {
    data.open = { issueCount: search(state, String(variables.open ?? '')).length };
    data.closed = { issueCount: search(state, String(variables.closed ?? '')).length };
  }
  const repo = `${String(variables.owner)}/${String(variables.name)}`.toLowerCase();
  const own = state.pulls.filter((pull) => pull.repo.toLowerCase() === repo);
  const repository: Record<string, unknown> = {};
  if (variables.listed) {
    const states = Array.isArray(variables.states) ? (variables.states as string[]) : ['OPEN'];
    const order = (variables.orderBy ?? { field: 'CREATED_AT', direction: 'ASC' }) as { field: string; direction: string };
    const listed = own.filter((pull) => states.includes(stateOf(pull))).sort(listOrder(order));
    repository.list = connection(state, listed, variables, ['repository', 'list'], errors, 'totalCount');
  }
  if (!variables.counted) {
    repository.openTotal = { totalCount: own.filter((pull) => pull.state === 'open').length };
    repository.closedTotal = { totalCount: own.filter((pull) => pull.state === 'closed').length };
  }
  const looked = lookups(state, own, variables, repository, errors);
  if (looked) return looked;
  data.repository = repository;
  return { status: 200, body: errors.length ? { data, errors } : { data } };
}

/** `RepoPullRequestCounts`: each quick view's search count, and Yours' pull requests read by number. */
export function repoPullRequestCounts(state: FakeSearchState, variables: Record<string, unknown>): Answer {
  const data: Record<string, unknown> = {};
  const errors: Errors = [];
  for (const [name, gate] of [['review', 'withReview'], ['mine', 'withMine'], ['agents', 'withAgents'], ['failing', 'withFailing']] as const) {
    if (variables[gate]) data[name] = { issueCount: search(state, String(variables[name] ?? '')).length };
  }
  const repo = `${String(variables.owner)}/${String(variables.name)}`.toLowerCase();
  const repository: Record<string, unknown> = {};
  const looked = lookups(state, state.pulls.filter((pull) => pull.repo.toLowerCase() === repo), variables, repository, errors);
  if (looked) return looked;
  data.repository = repository;
  return { status: 200, body: errors.length ? { data, errors } : { data } };
}

/** The pull requests read by number into `repository`; GitHub's `NOT_FOUND` answer for a number the repo hasn't. */
function lookups(state: FakeSearchState, own: FakeSearchPull[], variables: Record<string, unknown>, repository: Record<string, unknown>, errors: Errors): Answer | null {
  for (let index = 0; variables[`p${index}`] !== undefined; index += 1) {
    if (!variables[`h${index}`]) continue;
    const number = Number(variables[`p${index}`]);
    const pull = own.find((one) => one.number === number);
    if (!pull) return { status: 200, body: { data: null, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${number}.` }] } };
    repository[`p${index}`] = node(state, pull, ['repository', `p${index}`], errors);
  }
  return null;
}

/** A page of `found` as a GitHub connection: `issueCount` for a search, `totalCount` for the repo's own list. */
function connection(state: FakeSearchState, found: FakeSearchPull[], variables: Record<string, unknown>, at: string[], errors: Errors, count: 'issueCount' | 'totalCount') {
  const page = slice(found.length, variables);
  return {
    [count]: found.length,
    pageInfo: {
      hasNextPage: page.end < found.length,
      hasPreviousPage: page.start > 0,
      startCursor: page.end > page.start ? cursorOf(page.start) : null,
      endCursor: page.end > page.start ? cursorOf(page.end - 1) : null,
    },
    nodes: found.slice(page.start, page.end).map((pull, index) => node(state, pull, [...at, 'nodes', index], errors)),
  };
}

const stateOf = (pull: FakeSearchPull) => (pull.merged ? 'MERGED' : pull.state === 'closed' ? 'CLOSED' : 'OPEN');

/** The repo's own list's order (`IssueOrder`); ties go by number in the same direction. */
function listOrder(order: { field: string; direction: string }): (a: FakeSearchPull, b: FakeSearchPull) => number {
  const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);
  const key = (pull: FakeSearchPull) => (order.field === 'UPDATED_AT' ? time(pull.updatedAt) : time(pull.createdAt));
  const sign = order.direction === 'DESC' ? -1 : 1;
  return (a, b) => sign * (key(a) - key(b) || a.number - b.number);
}

/** GitHub's search cursors: `cursor:<n>`, 1-based, base64. */
const cursorOf = (index: number) => Buffer.from(`cursor:${index + 1}`).toString('base64');
const indexOf = (cursor: unknown): number | null => {
  const match = /^cursor:(\d+)$/.exec(Buffer.from(String(cursor ?? ''), 'base64').toString('utf8'));
  return match ? Number(match[1]) : null;
};

/** The page `first`/`after` or `last`/`before` asks for, as indexes. */
function slice(total: number, variables: Record<string, unknown>): { start: number; end: number } {
  const last = typeof variables.last === 'number' ? variables.last : null;
  if (last !== null) {
    const before = indexOf(variables.before);
    const end = before === null ? total : Math.max(0, before - 1);
    return { start: Math.max(0, end - last), end };
  }
  const first = typeof variables.first === 'number' ? variables.first : 10;
  const after = indexOf(variables.after);
  const start = after === null ? 0 : after;
  return { start, end: Math.min(total, start + first) };
}

/** The words and qualifiers of a search, quoted words kept together. */
function tokens(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => (match[1] !== undefined ? `"${match[1]}"` : match[2]!));
}

function checksState(checks: readonly CheckInfo[]): 'success' | 'failure' | 'pending' | null {
  if (!checks.length) return null;
  if (checks.some((check) => check.status === 'completed' && ['failure', 'timed_out', 'startup_failure', 'error'].includes(check.conclusion ?? ''))) return 'failure';
  if (checks.some((check) => check.status !== 'completed')) return 'pending';
  return 'success';
}

function search(state: FakeSearchState, text: string): FakeSearchPull[] {
  if (!text) return [];
  let sort = 'created-desc';
  let found = [...state.pulls];
  for (const token of tokens(text)) {
    const [key, ...rest] = token.split(':');
    const value = rest.join(':');
    if (token.startsWith('"')) {
      const word = token.slice(1, -1).toLowerCase();
      found = found.filter((pull) => `${pull.title} ${pull.body}`.toLowerCase().includes(word));
    } else if (key === 'repo') found = found.filter((pull) => pull.repo.toLowerCase() === value.toLowerCase());
    else if (key === 'is' && value === 'open') found = found.filter((pull) => pull.state === 'open');
    else if (key === 'is' && value === 'closed') found = found.filter((pull) => pull.state === 'closed');
    else if (key === 'is' && value === 'merged') found = found.filter((pull) => pull.merged);
    else if (key === 'author') {
      const login = value.startsWith('app/') ? `${value.slice(4)}[bot]` : value;
      found = found.filter((pull) => pull.author?.toLowerCase() === login.toLowerCase());
    } else if (key === 'review-requested') found = found.filter((pull) => state.requested(pull.repo, pull.number).some((one) => one.toLowerCase() === value.toLowerCase()));
    else if (key === 'status') found = found.filter((pull) => checksState(state.checks(pull.repo, pull.headSha)) === value);
    else if (key === 'sort') sort = value;
  }
  const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);
  const order: Record<string, (a: FakeSearchPull, b: FakeSearchPull) => number> = {
    'updated-desc': (a, b) => time(b.updatedAt) - time(a.updatedAt),
    'created-desc': (a, b) => time(b.createdAt) - time(a.createdAt),
    'created-asc': (a, b) => time(a.createdAt) - time(b.createdAt),
    'comments-desc': (a, b) => state.comments(b.repo, b.number) - state.comments(a.repo, a.number),
  };
  // Ties go newest number first, or oldest for an ascending sort.
  const ascending = sort.endsWith('-asc');
  return found.sort((a, b) => (order[sort] ?? order['created-desc']!)(a, b) || (ascending ? a.number - b.number : b.number - a.number));
}

/** GitHub's check run states and status states for the rollup's counts. */
function rollupState(check: CheckInfo): { kind: 'run' | 'status'; state: string } {
  if (check.source === 'status') {
    if (check.status !== 'completed') return { kind: 'status', state: 'PENDING' };
    return { kind: 'status', state: check.conclusion === 'success' ? 'SUCCESS' : check.conclusion === 'error' ? 'ERROR' : 'FAILURE' };
  }
  if (check.status !== 'completed') return { kind: 'run', state: check.status === 'queued' ? 'QUEUED' : 'IN_PROGRESS' };
  return { kind: 'run', state: (check.conclusion ?? 'neutral').toUpperCase() };
}

function node(state: FakeSearchState, pull: FakeSearchPull, at: Array<string | number>, errors: Errors): Record<string, unknown> {
  const checks = state.checks(pull.repo, pull.headSha);
  const runs = new Map<string, number>();
  const statuses = new Map<string, number>();
  for (const check of checks) {
    const { kind, state: name } = rollupState(check);
    const counts = kind === 'run' ? runs : statuses;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const reviews = state.reviews(pull.repo, pull.number);
  const requested = state.requested(pull.repo, pull.number);
  const decision = state.reviewDecision(pull.repo, pull.number);
  const login = pull.author ?? 'ghost';
  const rollupFailed = checksState(checks);
  const refusing = (field: string) => !!state.refused?.has(field);
  const rollup = checks.length
    ? {
        state: rollupFailed === 'failure' ? 'FAILURE' : rollupFailed === 'pending' ? 'PENDING' : 'SUCCESS',
        contexts: {
          checkRunCountsByState: [...runs].map(([name, count]) => ({ state: name, count })),
          statusContextCountsByState: [...statuses].map(([name, count]) => ({ state: name, count })),
        },
      }
    : null;
  return {
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state: pull.merged ? 'MERGED' : pull.state === 'closed' ? 'CLOSED' : 'OPEN',
    isDraft: pull.draft,
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
    headRefName: pull.headRef,
    baseRefName: pull.baseRef,
    totalCommentsCount: state.comments(pull.repo, pull.number),
    author: /\[bot\]$/i.test(login)
      ? { __typename: 'Bot', login, avatarUrl: null }
      : { __typename: 'User', login, avatarUrl: null, name: refusing('author.name') ? refused(errors, [...at, 'author', 'name']) : null },
    reviewDecision: refusing('reviewDecision') ? refused(errors, [...at, 'reviewDecision']) : decision,
    latestOpinionatedReviews: refusing('latestOpinionatedReviews') ? refused(errors, [...at, 'latestOpinionatedReviews']) : { nodes: reviews.map((review) => ({ state: review.state })) },
    reviewRequests: { totalCount: requested.length },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: refusing('statusCheckRollup') ? refused(errors, [...at, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup']) : rollup,
          },
        },
      ],
    },
  };
}

/** A field GitHub refuses the token: null in the data, `FORBIDDEN` at its path in `errors`. */
function refused(errors: Errors, path: Array<string | number>): null {
  errors.push({ type: 'FORBIDDEN', message: NOT_ACCESSIBLE, path });
  return null;
}
