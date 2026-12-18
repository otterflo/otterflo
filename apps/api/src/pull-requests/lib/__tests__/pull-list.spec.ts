import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import {
  appSlugOf,
  checksOf,
  decodeCursor,
  encodeCursor,
  matchesAsk,
  mergeMine,
  type RawListPull,
  reviewOf,
  rowOf,
  searchText,
  searchWords,
  viewQualifier,
} from '../pull-list.js';
import { lookupVariables, REPO_PULL_REQUESTS, SEARCH_VARIABLES, searchesStayIn } from '../pull-list-operation.js';

const raw = (number: number, patch: Partial<RawListPull> = {}): RawListPull => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/acme/api/pull/${number}`,
  state: 'OPEN',
  isDraft: false,
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-18T10:00:00Z',
  headRefName: `otterflo/ACME-${number}-work`,
  baseRefName: 'main',
  totalCommentsCount: 2,
  author: { __typename: 'Bot', login: 'otterflo[bot]', avatarUrl: null },
  reviewDecision: null,
  latestOpinionatedReviews: { nodes: [] },
  reviewRequests: { totalCount: 0 },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { checkRunCountsByState: [{ state: 'SUCCESS', count: 3 }], statusContextCountsByState: [] } } } }] },
  ...patch,
});

const rollup = (runs: Array<[string, number]>, statuses: Array<[string, number]> = []): RawListPull['commits'] => ({
  nodes: [
    {
      commit: {
        statusCheckRollup: {
          state: 'PENDING',
          contexts: { checkRunCountsByState: runs.map(([state, count]) => ({ state, count })), statusContextCountsByState: statuses.map(([state, count]) => ({ state, count })) },
        },
      },
    },
  ],
});

const ask = { state: 'open' as const, author: null, checks: null, q: '', sort: 'updated' as const };

describe('the searches behind the list (contracts/github.md, "The repo page")', () => {
  it('searches the repo’s pull requests in a state, with the filters, a view’s qualifier and the sort', () => {
    expect(searchText('acme/api', { ...ask, qualifier: '' })).toBe('repo:acme/api is:pr is:open sort:updated-desc');
    expect(searchText('acme/api', { state: 'closed', author: 'samtaylor', checks: 'failing', q: 'retry after', sort: 'oldest', qualifier: 'review-requested:alexmorgan' })).toBe(
      'repo:acme/api is:pr is:closed review-requested:alexmorgan author:samtaylor status:failure "retry" "after" sort:created-asc',
    );
    expect(searchText('acme/api', { ...ask, checks: 'passing', sort: 'comments', qualifier: '' })).toContain('status:success sort:comments-desc');
    expect(searchText('acme/api', { ...ask, checks: 'running', sort: 'created', qualifier: '' })).toContain('status:pending sort:created-desc');
  });

  it('keeps typed qualifiers words: each in quotes, quotes dropped, at most 10', () => {
    expect(searchWords('repo:other/secret is:issue')).toEqual(['"repo:other/secret"', '"is:issue"']);
    expect(searchWords('say "hi" \\ there')).toEqual(['"say"', '"hi"', '"there"']);
    expect(searchWords(Array.from({ length: 14 }, (_, index) => `w${index}`).join(' '))).toHaveLength(10);
    expect(searchWords('   ')).toEqual([]);
  });

  it('gives each view its qualifier, or none when it can’t be searched', () => {
    const both = { login: 'alexmorgan', appSlug: 'otterflo' };
    expect(viewQualifier('all', both)).toBe('');
    expect(viewQualifier('review', both)).toBe('review-requested:alexmorgan');
    expect(viewQualifier('mine', both)).toBe('author:alexmorgan');
    expect(viewQualifier('agents', both)).toBe('author:app/otterflo');
    expect(viewQualifier('failing', both)).toBe('status:failure');
    expect(viewQualifier('review', { login: null, appSlug: 'otterflo' })).toBeNull();
    expect(viewQualifier('mine', { login: null, appSlug: 'otterflo' })).toBeNull();
    expect(viewQualifier('agents', { login: 'alexmorgan', appSlug: null })).toBeNull();
  });

  it('knows the App each provider acts as', () => {
    expect(appSlugOf('fake', undefined)).toBe('otterflo-fake');
    expect(appSlugOf('cloud', 'ignored')).toBe('otterflo');
    expect(appSlugOf('direct', 'otterflo-acme')).toBe('otterflo-acme');
    expect(appSlugOf('direct', undefined)).toBeNull();
    expect(appSlugOf('direct', 'Not A Slug')).toBeNull();
  });
});

describe('the list’s cursors', () => {
  it('round-trips an offset and GitHub’s cursor', () => {
    expect(decodeCursor(null)).toEqual({ o: 0 });
    expect(decodeCursor(encodeCursor({ o: 25, a: 'Y3Vyc29yOjI1' }))).toEqual({ o: 25, a: 'Y3Vyc29yOjI1' });
    expect(decodeCursor(encodeCursor({ o: 50, b: 'Y3Vyc29yOjUx' }))).toEqual({ o: 50, b: 'Y3Vyc29yOjUx' });
  });

  it('refuses one it didn’t make', () => {
    for (const bad of ['nope', encodeCursor({ o: 7 }), encodeCursor({ o: -25 }), encodeCursor({ o: 1000 }), encodeCursor({ o: 25, a: 'x', b: 'y' }), Buffer.from('[1]').toString('base64url')]) {
      expect(() => decodeCursor(bad)).toThrow(AppError);
    }
  });
});

describe('a row from GitHub’s fields', () => {
  it('counts checks as Otterflo does: failed, running, passed; canceled is none of them', () => {
    expect(checksOf(raw(1))).toEqual({ state: 'passed', total: 3, passed: 3, failed: 0, running: 0 });
    expect(checksOf({ commits: rollup([['SUCCESS', 2], ['FAILURE', 1]]) })).toMatchObject({ state: 'failed', failed: 1, passed: 2 });
    expect(checksOf({ commits: rollup([['TIMED_OUT', 1], ['STARTUP_FAILURE', 1], ['CANCELLED', 1]]) })).toMatchObject({ state: 'failed', failed: 2, total: 3 }); // spelling: allow (GitHub's wire value)
    expect(checksOf({ commits: rollup([['SUCCESS', 1], ['IN_PROGRESS', 1], ['QUEUED', 1]]) })).toMatchObject({ state: 'running', running: 2 });
    expect(checksOf({ commits: rollup([], [['ERROR', 1]]) })).toMatchObject({ state: 'failed', failed: 1 });
    expect(checksOf({ commits: rollup([], [['PENDING', 1], ['SUCCESS', 1]]) })).toMatchObject({ state: 'running', running: 1, passed: 1 });
    expect(checksOf({ commits: rollup([['NEUTRAL', 1], ['SKIPPED', 1]]) })).toMatchObject({ state: 'passed', passed: 2 });
    expect(checksOf({ commits: rollup([['CANCELLED', 1]]) })).toMatchObject({ state: 'none', total: 1 }); // spelling: allow (GitHub's wire value)
    expect(checksOf({ commits: { nodes: [{ commit: { statusCheckRollup: null } }] } })).toEqual({ state: 'none', total: 0, passed: 0, failed: 0, running: 0 });
  });

  it('takes GitHub’s review decision, else what the latest reviews and requests say', () => {
    expect(reviewOf({ reviewDecision: 'APPROVED', latestOpinionatedReviews: null, reviewRequests: null })).toBe('approved');
    expect(reviewOf({ reviewDecision: 'CHANGES_REQUESTED', latestOpinionatedReviews: null, reviewRequests: null })).toBe('changes_requested');
    expect(reviewOf({ reviewDecision: 'REVIEW_REQUIRED', latestOpinionatedReviews: null, reviewRequests: null })).toBe('review_required');
    expect(reviewOf({ reviewDecision: null, latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }, { state: 'CHANGES_REQUESTED' }] }, reviewRequests: null })).toBe('changes_requested');
    expect(reviewOf({ reviewDecision: null, latestOpinionatedReviews: { nodes: [{ state: 'APPROVED' }] }, reviewRequests: { totalCount: 1 } })).toBe('approved');
    expect(reviewOf({ reviewDecision: null, latestOpinionatedReviews: { nodes: [] }, reviewRequests: { totalCount: 2 } })).toBe('review_required');
    expect(reviewOf({ reviewDecision: null, latestOpinionatedReviews: { nodes: [] }, reviewRequests: { totalCount: 0 } })).toBeNull();
  });

  it('names Otterflo’s rows for their person, and others by the member behind the login', () => {
    const labels = {
      openedFor: (number: number) => (number === 1482 ? { userId: 'u-alex', name: 'Alex Morgan' } : null),
      members: new Map([['danabrooks', { userId: 'u-dana', name: 'Dana Brooks' }]]),
    };
    expect(rowOf(raw(1482), labels)).toMatchObject({ number: 1482, state: 'open', openedFor: { name: 'Alex Morgan' }, author: { login: 'otterflo[bot]', kind: 'bot' } });
    const dana = rowOf(raw(1475, { author: { __typename: 'User', login: 'DanaBrooks', avatarUrl: 'https://avatars.example/d', name: 'D. Brooks' }, state: 'MERGED', isDraft: false }), labels);
    expect(dana).toMatchObject({ openedFor: null, state: 'merged', author: { login: 'DanaBrooks', name: 'Dana Brooks', kind: 'person', avatarUrl: 'https://avatars.example/d' } });
    expect(rowOf(raw(9, { author: null, state: 'CLOSED', totalCommentsCount: null }), labels)).toMatchObject({ author: null, state: 'closed', comments: 0 });
  });
});

describe('Yours: the login’s pull requests and Otterflo’s for the viewer', () => {
  it('keeps a pull request read by number only when the search would have found it', () => {
    expect(matchesAsk(raw(1), ask)).toBe(true);
    expect(matchesAsk(raw(1, { state: 'MERGED' }), ask)).toBe(false);
    expect(matchesAsk(raw(1, { state: 'MERGED' }), { ...ask, state: 'closed' })).toBe(true);
    expect(matchesAsk(raw(1, { title: 'Retry-After on rate limits' }), { ...ask, q: 'retry LIMITS' })).toBe(true);
    expect(matchesAsk(raw(1, { title: 'Cursor pagination' }), { ...ask, q: 'retry' })).toBe(false);
    expect(matchesAsk(raw(1), { ...ask, author: 'samtaylor' })).toBe(false);
    expect(matchesAsk(raw(1), { ...ask, checks: 'passing' })).toBe(true);
    expect(matchesAsk(raw(1), { ...ask, checks: 'failing' })).toBe(false);
  });

  it('merges both, each once, in the sort’s order', () => {
    const searched = [
      raw(10, { createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-18T09:00:00Z', author: { login: 'alexmorgan', avatarUrl: null } }),
      raw(7, { createdAt: '2026-12-05T09:00:00Z', updatedAt: '2026-12-15T09:00:00Z' }),
    ];
    const looked = [raw(12, { createdAt: '2026-12-12T09:00:00Z', updatedAt: '2026-12-18T11:00:00Z' }), raw(7), raw(3, { state: 'CLOSED' })];
    expect(mergeMine(searched, looked, ask).map((each) => each.number)).toEqual([12, 10, 7]);
    expect(mergeMine(searched, looked, { ...ask, sort: 'oldest' }).map((each) => each.number)).toEqual([10, 7, 12]);
    expect(mergeMine(searched, looked, { ...ask, sort: 'created' }).map((each) => each.number)).toEqual([12, 7, 10]);
  });
});

describe('the one GitHub call a page', () => {
  it('declares itself under its name, reads 20 pull requests by number, and names each search', () => {
    expect(/^\s*query\s+(\w+)/.exec(REPO_PULL_REQUESTS.query)?.[1]).toBe('RepoPullRequests');
    expect(REPO_PULL_REQUESTS.query.match(/: pullRequest\(number: \$p\d+\) @include\(if: \$h\d+\)/g)).toHaveLength(20);
    for (const name of SEARCH_VARIABLES) expect(REPO_PULL_REQUESTS.query).toContain(`search(query: $${name}, type: ISSUE`);
    expect(REPO_PULL_REQUESTS.personOnly).toBe(false);
    expect(REPO_PULL_REQUESTS.permissions).toEqual({ pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' });
  });

  it('keeps every search in the one repo Otterflo Cloud mints the token for', () => {
    const one = searchText('acme/api', { ...ask, qualifier: '' });
    expect(searchesStayIn({ rows: one, open: one, closed: one, review: '', failing: one }, 'Acme/API')).toBe(true);
    expect(searchesStayIn({ rows: one, open: 'repo:acme/other is:pr is:open' }, 'acme/api')).toBe(false);
    expect(searchesStayIn({ rows: 'repo:acme/api repo:acme/other is:pr' }, 'acme/api')).toBe(false);
    expect(searchesStayIn({ rows: 'is:pr is:open' }, 'acme/api')).toBe(false);
    expect(searchesStayIn({ rows: 'repo:acme/api is:issue' }, 'acme/api')).toBe(false);
    // A typed word that looks like a qualifier stays quoted, so it never names a repo.
    expect(searchesStayIn({ rows: searchText('acme/api', { ...ask, q: 'repo:acme/other', qualifier: '' }) }, 'acme/api')).toBe(true);
  });

  it('fills the numbers to read, and leaves the rest out', () => {
    const vars = lookupVariables([1482, 1479]);
    expect(vars).toMatchObject({ p0: 1482, h0: true, p1: 1479, h1: true, p2: 0, h2: false, p19: 0, h19: false });
    expect(Object.keys(vars)).toHaveLength(40);
  });
});
