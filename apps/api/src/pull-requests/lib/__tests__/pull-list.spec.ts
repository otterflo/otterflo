import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import {
  appSlugOf,
  checksOf,
  decodeCursor,
  encodeCursor,
  isFiltered,
  listOrder,
  matchesAsk,
  mergeMine,
  type RawListPull,
  reviewOf,
  restRowOf,
  rowOf,
  searchText,
  searchWords,
  viewQualifier,
} from '../pull-list.js';
import { errorLines, fieldError, lookupVariables, markBlanks, REPO_PULL_REQUEST_COUNTS, REPO_PULL_REQUESTS, rowsMissing, SEARCH_VARIABLES, searchesStayIn } from '../pull-list-operation.js';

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
    for (const bad of ['nope', encodeCursor({ o: 7 }), encodeCursor({ o: -25 }), encodeCursor({ o: 100_000 }), encodeCursor({ o: 25, a: 'x', b: 'y' }), Buffer.from('[1]').toString('base64url')]) {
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

describe('the list with no filters: the repo’s own list, no search', () => {
  const all = { ...ask, view: 'all' as const };

  it('reads the repo’s list for All with no Author, Checks or words, in the sort’s order', () => {
    expect(listOrder(all)).toEqual({ field: 'UPDATED_AT', direction: 'DESC' });
    expect(listOrder({ ...all, sort: 'created' })).toEqual({ field: 'CREATED_AT', direction: 'DESC' });
    expect(listOrder({ ...all, sort: 'oldest' })).toEqual({ field: 'CREATED_AT', direction: 'ASC' });
    // Most commented, a view, a filter or words: a search.
    expect(listOrder({ ...all, sort: 'comments' })).toBeNull();
    expect(listOrder({ ...all, view: 'mine' })).toBeNull();
    expect(listOrder({ ...all, author: 'samtaylor' })).toBeNull();
    expect(listOrder({ ...all, checks: 'failing' })).toBeNull();
    expect(listOrder({ ...all, q: 'retry' })).toBeNull();
    // Spaces and quotes alone aren't words.
    expect(isFiltered({ author: null, checks: null, q: '  "" ' })).toBe(false);
  });

  it('pages the repo’s own list past GitHub’s search limit', () => {
    expect(decodeCursor(encodeCursor({ o: 1500, a: 'Y3Vyc29yOjE1MDA=' }))).toEqual({ o: 1500, a: 'Y3Vyc29yOjE1MDA=' });
    expect(() => decodeCursor(encodeCursor({ o: 100_000 }))).toThrow(AppError);
  });
});

describe('the open list the page falls back to', () => {
  it('fills the lanes REST gives and leaves checks, review and comments empty', () => {
    const labels = { openedFor: (number: number) => (number === 12 ? { userId: 'u-alex', name: 'Alex Morgan' } : null), members: new Map([['danabrooks', { userId: 'u-dana', name: 'Dana Brooks' }]]) };
    const pull = { number: 12, url: 'https://github.com/acme/api/pull/12', title: 'Retry jobs', state: 'open' as const, draft: true, merged: false, mergedAt: null, headRef: 'otterflo/ACME-12-retry', headSha: 'a'.repeat(40), baseRef: 'main', author: 'otterflo[bot]', createdAt: '2026-12-10T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z' };
    expect(restRowOf(pull, labels)).toEqual({
      number: 12,
      title: 'Retry jobs',
      url: 'https://github.com/acme/api/pull/12',
      state: 'open',
      draft: true,
      branch: 'otterflo/ACME-12-retry',
      baseBranch: 'main',
      author: { login: 'otterflo[bot]', name: null, avatarUrl: null, kind: 'bot' },
      openedFor: { userId: 'u-alex', name: 'Alex Morgan' },
      checks: { state: 'none', total: 0, passed: 0, failed: 0, running: 0 },
      review: null,
      comments: null,
      createdAt: '2026-12-10T10:00:00Z',
      updatedAt: '2026-12-18T10:00:00Z',
    });
    expect(restRowOf({ ...pull, number: 13, author: 'DanaBrooks' }, labels).author).toEqual({ login: 'DanaBrooks', name: 'Dana Brooks', avatarUrl: null, kind: 'person' });
  });
});

describe('the repo page’s GitHub calls', () => {
  it('declare themselves under their names, read 20 pull requests by number, and name each search', () => {
    expect(/^\s*query\s+(\w+)/.exec(REPO_PULL_REQUESTS.query)?.[1]).toBe('RepoPullRequests');
    expect(/^\s*query\s+(\w+)/.exec(REPO_PULL_REQUEST_COUNTS.query)?.[1]).toBe('RepoPullRequestCounts');
    for (const operation of [REPO_PULL_REQUESTS, REPO_PULL_REQUEST_COUNTS]) {
      expect(operation.query.match(/: pullRequest\(number: \$p\d+\) @include\(if: \$h\d+\)/g)).toHaveLength(20);
      for (const name of SEARCH_VARIABLES[operation.name]!) expect(operation.query).toContain(`search(query: $${name}, type: ISSUE`);
      expect(operation.query.match(/search\(query:/g)).toHaveLength(SEARCH_VARIABLES[operation.name]!.length);
      expect(operation.personOnly).toBe(false);
      expect(operation.permissions).toEqual({ pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' });
      // An installation that hasn't accepted these yet still lists, without the rows' checks.
      expect(operation.optional).toEqual(['checks', 'statuses']);
    }
    // The list with no filters: the repo's own list and its totals, each left out when the page searches.
    expect(REPO_PULL_REQUESTS.query).toContain('list: pullRequests(states: $states, orderBy: $orderBy, first: $first, after: $after, last: $last, before: $before) @include(if: $listed)');
    expect(REPO_PULL_REQUESTS.query).toContain('openTotal: pullRequests(states: [OPEN]) @skip(if: $counted) { totalCount }');
    expect(REPO_PULL_REQUESTS.query).toContain('closedTotal: pullRequests(states: [CLOSED, MERGED]) @skip(if: $counted) { totalCount }');
  });

  it('keeps every search in the one repo Otterflo Cloud mints the token for', () => {
    const one = searchText('acme/api', { ...ask, qualifier: '' });
    expect(searchesStayIn('RepoPullRequests', { rows: one, open: one, closed: one }, 'Acme/API')).toBe(true);
    expect(searchesStayIn('RepoPullRequestCounts', { review: '', mine: one, agents: one, failing: one }, 'acme/api')).toBe(true);
    expect(searchesStayIn('RepoPullRequests', { rows: one, open: 'repo:acme/other is:pr is:open' }, 'acme/api')).toBe(false);
    expect(searchesStayIn('RepoPullRequestCounts', { failing: 'repo:acme/other is:pr is:open' }, 'acme/api')).toBe(false);
    expect(searchesStayIn('RepoPullRequests', { rows: 'repo:acme/api repo:acme/other is:pr' }, 'acme/api')).toBe(false);
    expect(searchesStayIn('RepoPullRequests', { rows: 'is:pr is:open' }, 'acme/api')).toBe(false);
    expect(searchesStayIn('RepoPullRequests', { rows: 'repo:acme/api is:issue' }, 'acme/api')).toBe(false);
    // A typed word that looks like a qualifier stays quoted, so it never names a repo.
    expect(searchesStayIn('RepoPullRequests', { rows: searchText('acme/api', { ...ask, q: 'repo:acme/other', qualifier: '' }) }, 'acme/api')).toBe(true);
  });

  it('fills the numbers to read, and leaves the rest out', () => {
    const vars = lookupVariables([1482, 1479]);
    expect(vars).toMatchObject({ p0: 1482, h0: true, p1: 1479, h1: true, p2: 0, h2: false, p19: 0, h19: false });
    expect(Object.keys(vars)).toHaveLength(40);
  });

  it('reads only fields an installation token reads: the latest reviews are anyone’s, not writersOnly', () => {
    for (const operation of [REPO_PULL_REQUESTS, REPO_PULL_REQUEST_COUNTS]) {
      expect(operation.query).not.toContain('writersOnly');
      expect(operation.query).toContain('latestOpinionatedReviews(first: 10) { nodes { state } }');
    }
  });
});

describe('GitHub’s errors at fields: the rest of the answer, with those lanes empty', () => {
  const forbidden = (path: Array<string | number>) => ({ type: 'FORBIDDEN', message: 'Resource not accessible by integration', path });

  it('takes any error at a field; one without a path fails the call', () => {
    expect(fieldError(forbidden(['rows', 'nodes', 0, 'latestOpinionatedReviews']))).toBe(true);
    expect(fieldError(forbidden(['open']))).toBe(true);
    expect(fieldError({ type: 'RATE_LIMITED', message: 'API rate limit exceeded' })).toBe(false);
    expect(fieldError({ type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: [] })).toBe(false);
  });

  it('fails only when the rows themselves are missing', () => {
    expect(rowsMissing({ repository: { list: { nodes: [] } } }, { listed: true })).toBeNull();
    expect(rowsMissing({ rows: { nodes: [] }, repository: {} }, { searched: true })).toBeNull();
    expect(rowsMissing({ rows: null, repository: {} }, { searched: true })).toBe('rows');
    expect(rowsMissing({ repository: { list: null } }, { listed: true })).toBe('repository.list');
    expect(rowsMissing({ repository: null }, {})).toBe('repository');
    expect(rowsMissing(null, {})).toBe('repository');
  });

  it('marks each row with the fields refused on it; a refused rollup means the checks can’t be read', () => {
    const data = {
      rows: { nodes: [raw(1), raw(2), raw(3)] },
      repository: { p0: raw(4) },
      open: null,
    };
    const result = markBlanks(data, [
      forbidden(['rows', 'nodes', 0, 'latestOpinionatedReviews']),
      forbidden(['rows', 'nodes', 1, 'author', 'name']),
      forbidden(['repository', 'p0', 'commits', 'nodes', 0, 'commit', 'statusCheckRollup']),
      forbidden(['open']),
    ]);
    expect(result).toEqual({ checksOff: true });
    expect(data.rows.nodes.map((node) => node.blank)).toEqual([['latestOpinionatedReviews'], ['author'], undefined]);
    expect(data.repository.p0.blank).toEqual(['commits']);
    expect(markBlanks({ rows: { nodes: [raw(1)] } }, [forbidden(['rows', 'nodes', 0, 'reviewDecision'])])).toEqual({ checksOff: false });
  });

  it('leaves a row’s review lane empty when one of its fields was refused, and its comments when they were', () => {
    const labels = { openedFor: () => null, members: new Map() };
    expect(rowOf(raw(1, { reviewDecision: 'APPROVED' }), labels).review).toBe('approved');
    expect(rowOf(raw(1, { reviewDecision: null, latestOpinionatedReviews: null, reviewRequests: { totalCount: 1 }, blank: ['latestOpinionatedReviews'] }), labels).review).toBeNull();
    expect(rowOf(raw(1, { reviewDecision: 'APPROVED', blank: ['reviewRequests'] }), labels).review).toBeNull();
    expect(rowOf(raw(1, { totalCommentsCount: null, blank: ['totalCommentsCount'] }), labels).comments).toBeNull();
    expect(rowOf(raw(1, { author: { __typename: 'User', login: 'samtaylor', avatarUrl: null, name: null }, blank: ['author'] }), labels).author).toEqual({ login: 'samtaylor', name: null, avatarUrl: null, kind: 'person' });
  });

  it('says GitHub’s errors a line each, rows alike once', () => {
    expect(
      errorLines([
        forbidden(['rows', 'nodes', 0, 'latestOpinionatedReviews']),
        forbidden(['rows', 'nodes', 1, 'latestOpinionatedReviews']),
        { type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: ['open'] },
        { type: 'RATE_LIMITED', message: 'API rate limit exceeded' },
      ]),
    ).toEqual([
      'FORBIDDEN at rows.nodes.0.latestOpinionatedReviews: Resource not accessible by integration',
      'FORBIDDEN at open: Resource not accessible by integration',
      'RATE_LIMITED: API rate limit exceeded',
    ]);
  });
});
