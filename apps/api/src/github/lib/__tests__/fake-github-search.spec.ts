import { describe, expect, it } from 'vitest';
import { type FakeSearchPull, type FakeSearchState, limitAnswer, listSearches, repoPullRequestCounts, repoPullRequests } from '../fake-github-search.js';
import type { CheckInfo } from '../github-provider.js';

const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`;
const pull = (number: number, patch: Partial<FakeSearchPull> = {}): FakeSearchPull => ({
  repo: 'acme/api',
  number,
  url: `https://github.example/acme/api/pull/${number}`,
  title: `Change ${number}`,
  body: '',
  state: 'open',
  draft: false,
  merged: false,
  headRef: `otterflo/ACME-${number}-work`,
  headSha: `sha${number}`,
  baseRef: 'main',
  author: 'otterflo-fake[bot]',
  createdAt: at(number),
  updatedAt: at(number),
  ...patch,
});

const checks: Record<string, CheckInfo[]> = {
  sha1: [{ name: 'tests', status: 'completed', conclusion: 'failure', url: null }],
  sha2: [{ name: 'tests', status: 'in_progress', conclusion: null, url: null }],
  sha3: [
    { name: 'tests', status: 'completed', conclusion: 'success', url: null },
    { name: 'ci/legacy', status: 'completed', conclusion: 'success', url: null, source: 'status' },
  ],
};

const state: FakeSearchState = {
  pulls: [
    pull(1),
    pull(2, { draft: true, author: 'samtaylor', title: 'Retry jobs after a restart' }),
    pull(3, { author: 'alexmorgan' }),
    pull(4, { state: 'closed', merged: true }),
    pull(5, { state: 'closed' }),
    pull(6, { repo: 'acme/other' }),
  ],
  checks: (_repo, sha) => checks[sha] ?? [],
  reviews: (_repo, number) => (number === 3 ? [{ author: 'danabrooks', state: 'APPROVED' }] : []),
  requested: (_repo, number) => (number === 1 ? ['alexmorgan'] : []),
  reviewDecision: (_repo, number) => (number === 1 ? 'REVIEW_REQUIRED' : number === 3 ? 'APPROVED' : null),
  comments: (_repo, number) => number,
};

const base = { owner: 'acme', name: 'api', searched: true, listed: false, counted: false, rows: '', open: '', closed: '' };
const run = (variables: Record<string, unknown>, on: FakeSearchState = state) => repoPullRequests(on, { ...base, ...variables }).body as { data: Record<string, any> | null; errors?: Array<Record<string, any>> };
const numbers = (variables: Record<string, unknown>) => (run(variables).data!.rows.nodes as Array<{ number: number }>).map((node) => node.number);

describe("the fake GitHub's pull request list (RepoPullRequests, RepoPullRequestCounts)", () => {
  it('searches one repo’s pull requests by state, author, the App, review requests, checks and words', () => {
    expect(numbers({ rows: 'repo:acme/api is:pr is:open sort:updated-desc', first: 25 })).toEqual([3, 2, 1]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:closed sort:created-asc', first: 25 })).toEqual([4, 5]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open author:samtaylor sort:updated-desc', first: 25 })).toEqual([2]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open author:app/otterflo-fake sort:updated-desc', first: 25 })).toEqual([1]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open review-requested:alexmorgan sort:updated-desc', first: 25 })).toEqual([1]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open status:failure sort:updated-desc', first: 25 })).toEqual([1]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open status:pending sort:updated-desc', first: 25 })).toEqual([2]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open status:success sort:updated-desc', first: 25 })).toEqual([3]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open "retry" "RESTART" sort:updated-desc', first: 25 })).toEqual([2]);
    expect(numbers({ rows: 'repo:acme/api is:pr is:open sort:comments-desc', first: 25 })).toEqual([3, 2, 1]);
  });

  it('counts Open and Closed by search with the filters, else the repo’s totals', () => {
    const searched = run({ rows: 'repo:acme/api is:pr is:open', first: 1, counted: true, open: 'repo:acme/api is:pr is:open author:samtaylor', closed: 'repo:acme/api is:pr is:closed' }).data!;
    expect(searched).toMatchObject({ open: { issueCount: 1 }, closed: { issueCount: 2 }, rows: { issueCount: 3 } });
    expect(searched.repository).not.toHaveProperty('openTotal');
    const totals = run({ searched: false, first: 1 }).data!;
    expect(totals).not.toHaveProperty('open');
    expect(totals.repository).toMatchObject({ openTotal: { totalCount: 3 }, closedTotal: { totalCount: 2 } });
  });

  it('lists the repo’s own pull requests in an order, with GitHub’s cursors, and no search', () => {
    const list = (variables: Record<string, unknown>) => run({ searched: false, listed: true, first: 25, ...variables }).data!.repository.list;
    const recent = list({ states: ['OPEN'], orderBy: { field: 'UPDATED_AT', direction: 'DESC' } });
    expect(recent).toMatchObject({ totalCount: 3 });
    expect(recent.nodes.map((node: { number: number }) => node.number)).toEqual([3, 2, 1]);
    expect(list({ states: ['CLOSED', 'MERGED'], orderBy: { field: 'CREATED_AT', direction: 'ASC' } }).nodes.map((node: { number: number }) => node.number)).toEqual([4, 5]);
    const page = list({ states: ['OPEN'], orderBy: { field: 'CREATED_AT', direction: 'DESC' }, first: 2 });
    expect(page.pageInfo).toMatchObject({ hasNextPage: true });
    expect(list({ states: ['OPEN'], orderBy: { field: 'CREATED_AT', direction: 'DESC' }, first: 2, after: page.pageInfo.endCursor }).nodes.map((node: { number: number }) => node.number)).toEqual([1]);
    expect(listSearches('RepoPullRequests', { searched: false, listed: true, counted: false })).toBe(false);
    expect(listSearches('RepoPullRequests', { searched: false, counted: true })).toBe(true);
  });

  it('counts each quick view it is given (RepoPullRequestCounts), and leaves out the ones switched off', () => {
    const { data } = repoPullRequestCounts(state, {
      owner: 'acme',
      name: 'api',
      withFailing: true,
      failing: 'repo:acme/api is:pr is:open status:failure',
      withAgents: true,
      agents: 'repo:acme/api is:pr is:open author:app/otterflo-fake',
      withReview: false,
      withMine: false,
      p0: 3,
      h0: true,
    }).body as { data: Record<string, any> };
    expect(data).toMatchObject({ failing: { issueCount: 1 }, agents: { issueCount: 1 }, repository: { p0: { number: 3 } } });
    expect(data).not.toHaveProperty('review');
    expect(data).not.toHaveProperty('mine');
    expect(listSearches('RepoPullRequestCounts', { withReview: false, withMine: false, withAgents: false, withFailing: false })).toBe(false);
  });

  it('refuses the fields a test names, as GitHub refuses a token: null, with FORBIDDEN at each path', () => {
    const refusing = (fields: string[]) => run({ rows: 'repo:acme/api is:pr is:open sort:updated-desc', first: 25 }, { ...state, refused: new Set(fields) });
    const reviews = refusing(['latestOpinionatedReviews']);
    expect(reviews.data!.rows.nodes.map((node: Record<string, any>) => [node.number, node.latestOpinionatedReviews, node.reviewDecision])).toEqual([
      [3, null, 'APPROVED'],
      [2, null, null],
      [1, null, 'REVIEW_REQUIRED'],
    ]);
    expect(reviews.errors).toEqual([0, 1, 2].map((index) => ({ type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: ['rows', 'nodes', index, 'latestOpinionatedReviews'] })));
    const names = refusing(['author.name']);
    expect(names.data!.rows.nodes[0].author).toEqual({ __typename: 'User', login: 'alexmorgan', avatarUrl: null, name: null });
    // A bot has no name to refuse.
    expect(names.errors!.map((error) => error.path.join('.'))).toEqual(['rows.nodes.0.author.name', 'rows.nodes.1.author.name']);
    const rollups = refusing(['statusCheckRollup']);
    expect(rollups.data!.rows.nodes.every((node: Record<string, any>) => node.commits.nodes[0].commit.statusCheckRollup === null)).toBe(true);
    expect(rollups.errors![0]!.path).toEqual(['rows', 'nodes', 0, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup']);
  });

  it('answers GitHub’s limits: a secondary limit refuses what searches, GraphQL’s refuses everything', () => {
    expect(limitAnswer({ what: 'search', retryAfterSeconds: 90 }, false)).toBeNull();
    expect(limitAnswer({ what: 'search', retryAfterSeconds: 90 }, true)).toMatchObject({ status: 403, headers: { 'retry-after': '90' } });
    expect(limitAnswer({ what: 'graphql', retryAfterSeconds: 60 }, false)).toMatchObject({ status: 200, body: { errors: [{ type: 'RATE_LIMITED' }] }, headers: { 'x-ratelimit-remaining': '0' } });
    expect(limitAnswer(null, true)).toBeNull();
  });

  it('pages with GitHub’s cursors, forward and back', () => {
    const query = 'repo:acme/api is:pr is:open sort:updated-desc';
    const first = run({ rows: query, first: 2 }).data!.rows;
    expect(first.nodes.map((node: { number: number }) => node.number)).toEqual([3, 2]);
    expect(first.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: false, startCursor: Buffer.from('cursor:1').toString('base64') });
    const second = run({ rows: query, first: 2, after: first.pageInfo.endCursor }).data!.rows;
    expect(second.nodes.map((node: { number: number }) => node.number)).toEqual([1]);
    expect(second.pageInfo.hasNextPage).toBe(false);
    const back = run({ rows: query, last: 2, before: second.pageInfo.startCursor }).data!.rows;
    expect(back.nodes.map((node: { number: number }) => node.number)).toEqual([3, 2]);
  });

  it('answers a row’s fields as GitHub does: checks counted by state, the review, comments, the author', () => {
    const nodes = run({ rows: 'repo:acme/api is:pr sort:created-asc', first: 25 }).data!.rows.nodes as Array<Record<string, any>>;
    const [one, two, three, four] = nodes;
    expect(one).toMatchObject({ number: 1, state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED', reviewRequests: { totalCount: 1 }, author: { __typename: 'Bot', login: 'otterflo-fake[bot]' } });
    expect(one!.commits.nodes[0].commit.statusCheckRollup.contexts.checkRunCountsByState).toEqual([{ state: 'FAILURE', count: 1 }]);
    expect(two).toMatchObject({ isDraft: true, reviewDecision: null, author: { __typename: 'User', login: 'samtaylor' } });
    expect(two!.commits.nodes[0].commit.statusCheckRollup.contexts.checkRunCountsByState).toEqual([{ state: 'IN_PROGRESS', count: 1 }]);
    expect(three).toMatchObject({ reviewDecision: 'APPROVED', latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }] }, totalCommentsCount: 3 });
    expect(three!.commits.nodes[0].commit.statusCheckRollup.contexts.statusContextCountsByState).toEqual([{ state: 'SUCCESS', count: 1 }]);
    expect(four).toMatchObject({ state: 'MERGED' });
    expect(four!.commits.nodes[0].commit.statusCheckRollup).toBeNull();
  });

  it('reads pull requests by number, and refuses one the repo hasn’t', () => {
    const { data } = run({ searched: false, counted: true, p0: 4, h0: true, p1: 2, h1: true, p2: 0, h2: false });
    expect(data!.repository).toEqual({ p0: expect.objectContaining({ number: 4, state: 'MERGED' }), p1: expect.objectContaining({ number: 2 }) });
    expect(data).not.toHaveProperty('rows');
    expect(run({ searched: false, p0: 6, h0: true }).errors).toEqual([expect.objectContaining({ type: 'NOT_FOUND' })]);
  });
});
