import { describe, expect, it } from 'vitest';
import { type FakeSearchPull, type FakeSearchState, repoPullRequests } from '../fake-github-search.js';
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

const base = { owner: 'acme', name: 'api', withRows: true, withReview: false, withMine: false, withAgents: false, open: '', closed: '', review: '', mine: '', agents: '', failing: '' };
const run = (variables: Record<string, unknown>) => repoPullRequests(state, { ...base, ...variables }).body as { data: Record<string, any> | null; errors?: unknown[] };
const numbers = (variables: Record<string, unknown>) => (run(variables).data!.rows.nodes as Array<{ number: number }>).map((node) => node.number);

describe("the fake GitHub's pull request search (RepoPullRequests)", () => {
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

  it('counts each search it is given, and leaves out the ones switched off', () => {
    const { data } = run({ rows: 'repo:acme/api is:pr is:open', first: 1, open: 'repo:acme/api is:pr is:open', closed: 'repo:acme/api is:pr is:closed', failing: 'repo:acme/api is:pr is:open status:failure', withAgents: true, agents: 'repo:acme/api is:pr is:open author:app/otterflo-fake' });
    expect(data).toMatchObject({ open: { issueCount: 3 }, closed: { issueCount: 2 }, failing: { issueCount: 1 }, agents: { issueCount: 1 }, rows: { issueCount: 3 } });
    expect(data).not.toHaveProperty('review');
    expect(data).not.toHaveProperty('mine');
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
    const { data } = run({ withRows: false, p0: 4, h0: true, p1: 2, h1: true, p2: 0, h2: false });
    expect(data!.repository).toEqual({ p0: expect.objectContaining({ number: 4, state: 'MERGED' }), p1: expect.objectContaining({ number: 2 }) });
    expect(data).not.toHaveProperty('rows');
    expect(run({ withRows: false, p0: 6, h0: true }).errors).toEqual([expect.objectContaining({ type: 'NOT_FOUND' })]);
  });
});
