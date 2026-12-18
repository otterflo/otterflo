import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { CloudError } from '../../../cloud/lib/cloud-wire.js';
import { AppError, notFound } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import { cloudProviderError } from '../../../github/lib/cloud-github.js';
import type { PersonActor } from '../../../github/lib/github-actor.js';
import { type PersonCredential, ProviderCalls, type RawGithubAnswer, type RawGithubRequest } from '../../../github/lib/github-calls.js';
import { type GithubLink, type PullDetails, ProviderError } from '../../../github/lib/github-provider.js';
import { decodeCursor, encodeCursor, type PullListAsk, type RawListPull } from '../../lib/pull-list.js';
import { PullListService, ROWS_KEEP_MS, VIEWS_KEEP_MS } from '../pull-list.service.js';

const actor = { userId: 'u-alex' } as Actor;
const mount = { id: 'm-1', workspaceId: 'ws-1', teamId: 't-1', repo: 'acme/api', defaultBranch: 'main', installationId: '9001' };
const SETTINGS = 'https://github.com/organizations/acme/settings/installations/9001';

const pull = (number: number, patch: Partial<RawListPull> = {}): RawListPull => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/acme/api/pull/${number}`,
  state: 'OPEN',
  isDraft: false,
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: `2026-12-${String(10 + (number % 9)).padStart(2, '0')}T10:00:00Z`,
  headRefName: `otterflo/ACME-${number}-work`,
  baseRefName: 'main',
  totalCommentsCount: 1,
  author: { __typename: 'Bot', login: 'otterflo-fake[bot]', avatarUrl: null },
  reviewDecision: 'REVIEW_REQUIRED',
  latestOpinionatedReviews: { nodes: [] },
  reviewRequests: { totalCount: 1 },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE', contexts: { checkRunCountsByState: [{ state: 'FAILURE', count: 1 }], statusContextCountsByState: [] } } } }] },
  ...patch,
});

type Scripted = { status?: number; body: unknown; headers?: Record<string, string> };

/** A GitHub that answers the list's calls from `answer`, recording each call's operation and variables. */
class ScriptedCalls extends ProviderCalls {
  readonly asked: Array<Record<string, unknown> & { operation: string }> = [];
  readonly permissions: unknown[] = [];
  constructor(private readonly answer: (variables: Record<string, unknown>, operation: string) => Scripted) {
    super();
  }
  protected async sendAsApp(_link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer> {
    const variables = (request.body as { variables: Record<string, unknown> }).variables;
    this.asked.push({ ...variables, operation: request.graphql ?? '' });
    this.permissions.push({ permissions: request.permissions, optional: request.optional });
    const { status = 200, body, headers = {} } = this.answer(variables, request.graphql ?? '');
    const all = new Headers(headers);
    return { status, headers: { get: (name: string) => all.get(name) }, text: JSON.stringify(body) };
  }
  protected async sendAsPerson(_link: GithubLink, _actor: PersonActor, _credential: PersonCredential): Promise<RawGithubAnswer> {
    throw new Error('The list reads as the App only.');
  }
  /** The calls of one operation. */
  of(operation: string) {
    return this.asked.filter((one) => one.operation === operation);
  }
}

const node = (raw: RawListPull | null | undefined, refuseChecks: boolean) => (raw && refuseChecks ? { ...raw, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } } : raw);

/**
 * GitHub's answers: `rows` for a search or the repo's own list (`list`), the counts, `looked` for
 * the numbers read, and `refuseChecks` for an installation without Checks or Commit statuses.
 */
function github(input: { rows?: RawListPull[]; total?: number; hasNext?: boolean; looked?: Record<number, RawListPull | null>; refuseChecks?: boolean } = {}) {
  return (variables: Record<string, unknown>, operation: string): Scripted => {
    const errors: Array<{ type: string; message: string; path: Array<string | number> }> = [];
    const refuse = (path: Array<string | number>) => {
      if (input.refuseChecks) errors.push({ type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: [...path, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup'] });
    };
    const repository: Record<string, unknown> = {};
    for (let index = 0; index < 20; index += 1) {
      if (!variables[`h${index}`]) continue;
      const number = variables[`p${index}`] as number;
      if (input.looked && number in input.looked && input.looked[number] === null) return { body: { data: null, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${number}.` }] } };
      repository[`p${index}`] = node(input.looked?.[number], !!input.refuseChecks) ?? null;
      if (input.looked?.[number]) refuse(['repository', `p${index}`]);
    }
    const page = (at: string[]) => ({
      pageInfo: { hasNextPage: !!input.hasNext, hasPreviousPage: false, startCursor: 'start', endCursor: 'end' },
      nodes: (input.rows ?? []).map((raw, index) => {
        refuse([...at, 'nodes', String(index)]);
        return node(raw, !!input.refuseChecks);
      }),
    });
    if (operation === 'RepoPullRequestCounts') {
      const data = {
        ...(variables.withReview ? { review: { issueCount: 6 } } : {}),
        ...(variables.withMine ? { mine: { issueCount: 3 } } : {}),
        ...(variables.withAgents ? { agents: { issueCount: 87 } } : {}),
        ...(variables.withFailing ? { failing: { issueCount: 4 } } : {}),
        repository,
      };
      return { body: errors.length ? { data, errors } : { data } };
    }
    const data = {
      ...(variables.searched ? { rows: { issueCount: input.total ?? input.rows?.length ?? 0, ...page(['rows']) } } : {}),
      ...(variables.counted ? { open: { issueCount: 40 }, closed: { issueCount: 400 } } : {}),
      repository: {
        ...(variables.listed ? { list: { totalCount: input.total ?? input.rows?.length ?? 0, ...page(['repository', 'list']) } } : {}),
        ...(variables.counted ? {} : { openTotal: { totalCount: 132 }, closedTotal: { totalCount: 1204 } }),
        ...repository,
      },
    };
    return { body: errors.length ? { data, errors } : { data } };
  };
}

/** Redis, in memory: values with their expiry, by `Date.now()`. */
class FakeRedis {
  readonly store = new Map<string, { value: string; until: number }>();
  readonly sets: Array<{ key: string; ms: number }> = [];
  down = false;
  readonly client = {
    get: async (key: string) => {
      if (this.down) throw new Error('Redis is down');
      const found = this.store.get(key);
      return found && found.until > Date.now() ? found.value : null;
    },
    set: async (key: string, value: string, _px: 'PX', ms: number) => {
      if (this.down) throw new Error('Redis is down');
      this.sets.push({ key, ms });
      this.store.set(key, { value, until: Date.now() + ms });
      return 'OK';
    },
    del: async (key: string) => (this.store.delete(key) ? 1 : 0),
  };
}

interface Setup {
  readable?: boolean;
  connected?: boolean;
  login?: string | null;
  status?: 'active' | 'needs_reconnect';
  /** Otterflo's pull requests for the viewer, newest first (`github_task_branches`). */
  mine?: number[];
  provider?: 'fake' | 'direct' | 'cloud';
  /** The open list REST answers (the fallback), or a refusal. */
  rest?: PullDetails[] | Error;
  redis?: FakeRedis;
}

const restPull = (number: number, patch: Partial<PullDetails> = {}): PullDetails => ({
  number,
  url: `https://github.com/acme/api/pull/${number}`,
  title: `Change ${number}`,
  state: 'open',
  draft: false,
  merged: false,
  mergedAt: null,
  headRef: `otterflo/ACME-${number}-work`,
  headSha: 'a'.repeat(40),
  baseRef: 'main',
  author: 'otterflo[bot]',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: `2026-12-1${number % 9}T10:00:00Z`,
  ...patch,
});

function service(calls: ScriptedCalls, setup: Setup = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const dataSource = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      if (sql.includes('ORDER BY b."updated_at" DESC')) return (setup.mine ?? []).map((number) => ({ pr_number: number }));
      if (sql.includes('ANY($2::int[])')) {
        const numbers = params[1] as number[];
        return numbers.filter((number) => number >= 1400).map((number) => ({ pr_number: number, branch: `otterflo/ACME-${number}-work`, person_id: 'u-alex', person_name: 'Alex Morgan' }));
      }
      return [];
    },
  };
  const mounts = {
    get: async () => {
      if (setup.readable === false) throw notFound('Repo not found.');
      return mount;
    },
  };
  const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null, accountLogin: 'acme', accountType: 'Organization' };
  const installations = {
    requireConfigured: async () => undefined,
    forWorkspace: async () => (setup.connected === false ? null : installation),
    connected: (found: typeof installation | null) => !!found,
  };
  const login = setup.login === undefined ? 'alexmorgan' : setup.login;
  const accounts = {
    linkOf: async () => (login ? { login, status: setup.status ?? 'active' } : null),
    peopleByLogin: async (_workspace: string, logins: readonly string[]) => new Map(logins.filter((one) => one === 'danabrooks').map((one) => [one, { userId: 'u-dana', name: 'Dana Brooks' }])),
  };
  const restAsked: string[] = [];
  const reads = {
    commitOf: async () => '',
    branches: async () => [],
    listPulls: async (_link: GithubLink, repo: string, state: string, max: number) => {
      restAsked.push(`${repo} ${state} ${max}`);
      if (setup.rest instanceof Error) throw setup.rest;
      return setup.rest ?? [];
    },
    folder: async () => [],
    lastCommit: async () => null,
    file: async () => ({}),
    compare: async () => ({}),
  };
  const provider = { id: setup.provider ?? 'fake', calls, ...reads };
  const redis = setup.redis ?? new FakeRedis();
  const list = new PullListService(dataSource as never, mounts as never, installations as never, accounts as never, provider as never, { GITHUB_APP_SLUG: undefined, GITHUB_URL: 'https://github.com' } as Env, redis as never);
  return { list, queries, restAsked, redis };
}

const ask = (patch: Partial<PullListAsk> = {}): PullListAsk => ({ state: 'open', view: 'all', author: null, checks: null, q: '', sort: 'updated', cursor: null, ...patch });
const filters = { state: 'open' as const, author: null, checks: null, q: '' };

const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof AppError ? { status: error.getStatus(), code: error.code, message: error.message, body: error.getResponse() } : error),
  );

afterEach(() => {
  vi.useRealTimers();
});

describe('the repo page’s pull request list (contracts/github.md, "The repo page")', () => {
  it('reads the list with no filters as the repo’s own list and its totals: one call, no search', async () => {
    const rows = Array.from({ length: 25 }, (_, index) => pull(1500 - index));
    const calls = new ScriptedCalls(github({ rows, total: 132, hasNext: true }));
    const result = await service(calls).list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(1);
    const [variables] = calls.asked;
    expect(variables).toMatchObject({
      operation: 'RepoPullRequests',
      owner: 'acme',
      name: 'api',
      searched: false,
      rows: '',
      listed: true,
      states: ['OPEN'],
      orderBy: { field: 'UPDATED_AT', direction: 'DESC' },
      first: 25,
      after: null,
      counted: false,
      open: '',
      closed: '',
      h0: false,
    });
    // Checks and Commit statuses are asked for while the installation has them.
    expect(calls.permissions[0]).toEqual({ permissions: { pull_requests: 'read', metadata: 'read' }, optional: { checks: 'read', statuses: 'read' } });
    expect(result).toMatchObject({ total: 132, offset: 0, pageSize: 25, prevCursor: null, counts: { open: 132, closed: 1204 }, views: { all: 132 }, viewer: { login: 'alexmorgan', needsReconnect: false }, fallback: null, checksUnavailable: null });
    expect(result.items).toHaveLength(25);
    expect(result.items[0]).toMatchObject({ number: 1500, openedFor: { userId: 'u-alex', name: 'Alex Morgan' }, checks: { state: 'failed', failed: 1 }, review: 'review_required', comments: 1 });
    expect(decodeCursor(result.nextCursor)).toEqual({ o: 25, a: 'end' });
  });

  it('reads Closed, Newest and Oldest from the repo’s own list too, and pages it past 1,000', async () => {
    const calls = new ScriptedCalls(github({ rows: [pull(1)], total: 5000, hasNext: true }));
    const { list } = service(calls);
    await list.list(actor, mount.id, ask({ state: 'closed' }));
    await list.list(actor, mount.id, ask({ sort: 'created' }));
    await list.list(actor, mount.id, ask({ sort: 'oldest' }));
    expect(calls.asked.map((one) => [one.states, one.orderBy, one.searched])).toEqual([
      [['CLOSED', 'MERGED'], { field: 'UPDATED_AT', direction: 'DESC' }, false],
      [['OPEN'], { field: 'CREATED_AT', direction: 'DESC' }, false],
      [['OPEN'], { field: 'CREATED_AT', direction: 'ASC' }, false],
    ]);
    const far = await list.list(actor, mount.id, ask({ cursor: encodeCursor({ o: 1000, a: 'x' }) }));
    expect(far).toMatchObject({ total: 5000, offset: 1000 });
    expect(decodeCursor(far.nextCursor)).toEqual({ o: 1025, a: 'end' });
  });

  it('pages: Next after GitHub’s end cursor, Previous before its start cursor, and the offset with them', async () => {
    const calls = new ScriptedCalls(github({ rows: [pull(1450)], total: 132, hasNext: true }));
    const second = await service(calls).list.list(actor, mount.id, ask({ cursor: encodeCursor({ o: 25, a: 'end' }) }));
    expect(calls.asked[0]).toMatchObject({ first: 25, after: 'end', last: null, before: null });
    expect(second.offset).toBe(25);
    expect(decodeCursor(second.prevCursor)).toEqual({ o: 0, b: 'start' });
    await service(calls).list.list(actor, mount.id, ask({ cursor: second.prevCursor }));
    expect(calls.asked[1]).toMatchObject({ first: null, after: null, last: 25, before: 'start' });
    // A search's last page: no Next, whatever GitHub says past 1,000.
    const capped = await service(new ScriptedCalls(github({ rows: [pull(1)], total: 5000, hasNext: true }))).list.list(actor, mount.id, ask({ q: 'retry', cursor: encodeCursor({ o: 975, a: 'x' }) }));
    expect(capped).toMatchObject({ total: 1000, nextCursor: null });
  });

  it('searches for a view, a filter, words or Most commented, and counts Open and Closed with the filters', async () => {
    const calls = new ScriptedCalls(github({ rows: [] }));
    const { list } = service(calls);
    await list.list(actor, mount.id, ask({ view: 'review' }));
    await list.list(actor, mount.id, ask({ view: 'agents', state: 'closed' }));
    await list.list(actor, mount.id, ask({ view: 'failing', author: 'samtaylor', q: 'retry', checks: 'running', sort: 'comments' }));
    await list.list(actor, mount.id, ask({ sort: 'comments' }));
    expect(calls.asked.map((variables) => [variables.rows, variables.searched, variables.listed, variables.counted])).toEqual([
      ['repo:acme/api is:pr is:open review-requested:alexmorgan sort:updated-desc', true, false, false],
      ['repo:acme/api is:pr is:closed author:app/otterflo-fake sort:updated-desc', true, false, false],
      ['repo:acme/api is:pr is:open status:failure author:samtaylor status:pending "retry" sort:comments-desc', true, false, true],
      ['repo:acme/api is:pr is:open sort:comments-desc', true, false, false],
    ]);
    expect(calls.asked[2]).toMatchObject({ open: 'repo:acme/api is:pr is:open author:samtaylor status:pending "retry" sort:comments-desc', closed: 'repo:acme/api is:pr is:closed author:samtaylor status:pending "retry" sort:comments-desc' });
    const filtered = await service(new ScriptedCalls(github({ rows: [pull(3)] }))).list.list(actor, mount.id, ask({ author: 'samtaylor' }));
    expect(filtered.counts).toEqual({ open: 40, closed: 400 });
  });

  it('Yours: the login’s pull requests and those Otterflo opened for the viewer, read by number in the same call, merged and paged here', async () => {
    const authored = [pull(1490, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null }, updatedAt: '2026-12-18T09:00:00Z' })];
    const looked = { 1482: pull(1482, { updatedAt: '2026-12-18T11:00:00Z' }), 1470: pull(1470, { state: 'MERGED' }), 1466: pull(1466, { updatedAt: '2026-12-17T11:00:00Z', title: 'Retry jobs' }) };
    const calls = new ScriptedCalls(github({ rows: authored, total: 1, looked }));
    const result = await service(calls, { mine: [1482, 1470, 1466] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked).toHaveLength(1);
    expect(calls.asked[0]).toMatchObject({ rows: 'repo:acme/api is:pr is:open author:alexmorgan sort:updated-desc', first: 100, p0: 1482, h0: true, p1: 1470, h1: true, p2: 1466, h2: true, h3: false });
    // The merged one isn't open: left out of the list and its count.
    expect(result.items.map((row) => row.number)).toEqual([1482, 1490, 1466]);
    expect(result.total).toBe(1 + 2);
    expect(result.items[0]?.openedFor).toEqual({ userId: 'u-alex', name: 'Alex Morgan' });
    // Words in the search box narrow Otterflo's rows as GitHub narrows the login's.
    const words = await service(new ScriptedCalls(github({ rows: [], looked })), { mine: [1482, 1470, 1466] }).list.list(actor, mount.id, ask({ view: 'mine', q: 'retry' }));
    expect(words.items.map((row) => row.number)).toEqual([1466]);
  });

  it('Yours pages in Otterflo, 25 at a time over the merged list', async () => {
    const authored = Array.from({ length: 30 }, (_, index) => pull(1000 + index, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null } }));
    const calls = new ScriptedCalls(github({ rows: authored, total: 30, looked: { 1482: pull(1482) } }));
    const first = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(first).toMatchObject({ total: 31, offset: 0, prevCursor: null });
    expect(first.items).toHaveLength(25);
    expect(decodeCursor(first.nextCursor)).toEqual({ o: 25 });
    const second = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine', cursor: first.nextCursor }));
    expect(second.items).toHaveLength(6);
    expect(second.nextCursor).toBeNull();
    expect(decodeCursor(second.prevCursor)).toEqual({ o: 0 });
  });

  it('without a GitHub account: Yours from Otterflo alone, and Needs your review empty, with no search', async () => {
    const calls = new ScriptedCalls(github({ looked: { 1482: pull(1482) } }));
    const result = await service(calls, { login: null, mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked[0]).toMatchObject({ searched: false, listed: false, rows: '' });
    expect(result).toMatchObject({ viewer: { login: null, needsReconnect: false }, total: 1 });
    expect(result.items.map((row) => row.number)).toEqual([1482]);
    const review = await service(new ScriptedCalls(github({})), { login: null }).list.list(actor, mount.id, ask({ view: 'review' }));
    expect(review).toMatchObject({ items: [], total: 0 });
  });

  it('a sign-in that ended still names the login, and says so', async () => {
    const result = await service(new ScriptedCalls(github({})), { status: 'needs_reconnect' }).list.list(actor, mount.id, ask());
    expect(result.viewer).toEqual({ login: 'alexmorgan', needsReconnect: true });
  });

  it('names the authors who are members by their Otterflo names', async () => {
    const rows = [pull(12, { author: { __typename: 'User', login: 'danabrooks', avatarUrl: 'https://avatars.example/d', name: 'dana' } }), pull(13, { author: { __typename: 'User', login: 'outsider', avatarUrl: null } })];
    const result = await service(new ScriptedCalls(github({ rows }))).list.list(actor, mount.id, ask());
    expect(result.items.map((row) => [row.author?.name ?? null, row.openedFor])).toEqual([
      ['Dana Brooks', null],
      [null, null],
    ]);
  });

  it('goes on without Yours’ numbers when GitHub no longer has one', async () => {
    const calls = new ScriptedCalls(github({ rows: [pull(1490, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null } })], looked: { 1482: null } }));
    const result = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked).toHaveLength(2);
    expect(calls.asked[1]).toMatchObject({ h0: false });
    expect(result.items.map((row) => row.number)).toEqual([1490]);
  });

  it('answers 404 to someone who can’t read the folder, and 503 when the link is gone, before anything reaches GitHub', async () => {
    const calls = new ScriptedCalls(github({}));
    expect(await failure(service(calls, { readable: false }).list.list(actor, mount.id, ask()))).toMatchObject({ status: 404 });
    expect(await failure(service(calls, { connected: false }).list.list(actor, mount.id, ask()))).toMatchObject({ status: 503, code: 'unavailable' });
    expect(await failure(service(calls, { readable: false }).list.views(actor, mount.id, filters))).toMatchObject({ status: 404 });
    expect(calls.asked).toHaveLength(0);
  });

  it('answers 501 while Otterflo Cloud doesn’t pass the operation through, so the web app lists as before', async () => {
    const refused = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(404, 'not_found', 'Otterflo Cloud doesn’t pass this GitHub call through.', { reason: 'not_allowlisted' }));
    });
    const { list, restAsked } = service(refused, { provider: 'cloud', rest: [restPull(1)] });
    expect(await failure(list.list(actor, mount.id, ask()))).toMatchObject({ status: 501, code: 'not_built' });
    expect(restAsked).toEqual([]);
  });

  it('refuses a cursor it didn’t make', async () => {
    expect(await failure(service(new ScriptedCalls(github({}))).list.list(actor, mount.id, ask({ cursor: 'nope' })))).toMatchObject({ status: 400, code: 'invalid' });
  });
});

describe('the quick views’ counts: their own call, kept a minute', () => {
  it('counts Needs your review, Yours (with Otterflo’s), From agents and Checks failing in one call', async () => {
    const calls = new ScriptedCalls(github({ looked: { 1482: pull(1482), 1470: pull(1470, { state: 'MERGED' }), 1477: pull(1477, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null } }) } }));
    const counts = await service(calls, { mine: [1482, 1470, 1477] }).list.views(actor, mount.id, filters);
    expect(calls.asked).toHaveLength(1);
    expect(calls.asked[0]).toMatchObject({
      operation: 'RepoPullRequestCounts',
      review: 'repo:acme/api is:pr is:open review-requested:alexmorgan sort:updated-desc',
      withReview: true,
      mine: 'repo:acme/api is:pr is:open author:alexmorgan sort:updated-desc',
      withMine: true,
      agents: 'repo:acme/api is:pr is:open author:app/otterflo-fake sort:updated-desc',
      withAgents: true,
      failing: 'repo:acme/api is:pr is:open status:failure sort:updated-desc',
      withFailing: true,
      p0: 1482,
      h0: true,
    });
    // Otterflo's open one that the login didn't author joins the login's 3; the merged one and the login's own don't.
    expect(counts).toEqual({ review: 6, mine: 3 + 1, agents: 87, failing: 4 });
  });

  it('with the filters, whatever the sort; without a login, no review or Yours search; without a slug, no From agents', async () => {
    const calls = new ScriptedCalls(github({}));
    await service(calls).list.views(actor, mount.id, { state: 'closed', author: 'samtaylor', checks: null, q: 'retry' });
    expect(calls.asked[0]).toMatchObject({ review: 'repo:acme/api is:pr is:closed review-requested:alexmorgan author:samtaylor "retry" sort:updated-desc' });
    const none = await service(calls, { login: null }).list.views(actor, mount.id, filters);
    expect(calls.asked[1]).toMatchObject({ withReview: false, withMine: false, review: '', mine: '' });
    expect(none).toMatchObject({ review: null, mine: 0 });
    const direct = await service(calls, { provider: 'direct' }).list.views(actor, mount.id, filters);
    expect(calls.asked[2]).toMatchObject({ withAgents: false });
    expect(direct.agents).toBeNull();
  });

  it('keeps the counts 60 seconds per repo, viewer and filters', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-18T12:00:00Z'));
    const calls = new ScriptedCalls(github({}));
    const redis = new FakeRedis();
    const { list } = service(calls, { redis });
    await list.views(actor, mount.id, filters);
    await list.views(actor, mount.id, filters);
    expect(calls.asked).toHaveLength(1);
    expect(redis.sets.find((one) => one.key.includes(':views:'))?.ms).toBe(VIEWS_KEEP_MS);
    // Another viewer, or other filters: asked.
    await list.views({ userId: 'u-sam' } as Actor, mount.id, filters);
    await list.views(actor, mount.id, { ...filters, q: 'retry' });
    expect(calls.asked).toHaveLength(3);
    vi.setSystemTime(Date.parse('2026-12-18T12:01:01Z'));
    await list.views(actor, mount.id, filters);
    expect(calls.asked).toHaveLength(4);
  });

  it('says why when GitHub refuses them, and the rows are read apart', async () => {
    const limited = new ScriptedCalls((_variables, operation) =>
      operation === 'RepoPullRequestCounts'
        ? { status: 403, body: { message: 'You have exceeded a secondary rate limit.' }, headers: { 'retry-after': '60' } }
        : github({ rows: [pull(1)] })(_variables, operation),
    );
    const { list } = service(limited);
    expect(await failure(list.views(actor, mount.id, filters))).toMatchObject({ status: 503, code: 'unavailable', body: { error: { reason: 'rate_limited' } } });
    expect((await failure(list.views(actor, mount.id, filters)) as { message: string }).message).toMatch(/^GitHub's search limit is used up until \d\d:\d\d UTC\. Try again then\.$/);
    // Held: GitHub isn't asked again for the counts meanwhile; the rows don't search and aren't held.
    expect(limited.of('RepoPullRequestCounts')).toHaveLength(1);
    const rows = await list.list(actor, mount.id, ask());
    expect(rows).toMatchObject({ fallback: null, items: [{ number: 1 }] });
  });
});

describe('when the list can’t be read: the reason, and the open pull requests', () => {
  const missing = () =>
    new ScriptedCalls(() => {
      throw cloudProviderError(
        new CloudError(403, 'missing_capability', 'Otterflo’s GitHub App hasn’t been granted what this call needs on this account yet.', { reason: 'permission_not_granted' }),
      );
    });

  it('an installation that hasn’t accepted new permissions: says so, links its page, and lists the open pull requests from REST', async () => {
    const rest = [restPull(1401, { updatedAt: '2026-12-11T10:00:00Z' }), restPull(1402, { updatedAt: '2026-12-18T10:00:00Z', author: 'danabrooks' })];
    const { list, restAsked } = service(missing(), { provider: 'cloud', rest });
    const result = await list.list(actor, mount.id, ask({ view: 'mine', author: 'samtaylor' }));
    expect(restAsked).toEqual(['acme/api open 100']);
    expect(result).toMatchObject({
      total: 2,
      offset: 0,
      prevCursor: null,
      nextCursor: null,
      counts: { open: 2, closed: null },
      fallback: {
        reason: 'permissions',
        message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
        url: SETTINGS,
        retryAt: null,
      },
      checksUnavailable: null,
    });
    // Recently updated first; the lanes REST doesn't give are empty.
    expect(result.items.map((row) => row.number)).toEqual([1402, 1401]);
    expect(result.items[0]).toMatchObject({ author: { login: 'danabrooks', name: 'Dana Brooks' }, checks: { state: 'none' }, review: null, comments: null });
    expect(result.items[1]).toMatchObject({ openedFor: { userId: 'u-alex', name: 'Alex Morgan' } });
  });

  it('GitHub’s 403 “not accessible by integration” and its 422 to the token are the same, on a direct server', async () => {
    for (const refusal of [
      { status: 403, body: { message: 'Resource not accessible by integration' } },
      { status: 422, body: { message: 'The permissions requested are not granted to this installation.' } },
    ]) {
      const { list } = service(new ScriptedCalls(() => refusal), { provider: 'direct', rest: [restPull(1)] });
      expect((await list.list(actor, mount.id, ask())).fallback).toMatchObject({ reason: 'permissions', url: SETTINGS });
    }
  });

  it('a secondary rate limit: the search limit with its time; GitHub’s rate limit when the page didn’t search', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-18T14:00:00Z'));
    const limited = () => new ScriptedCalls(() => ({ status: 403, body: { message: 'You have exceeded a secondary rate limit.' }, headers: { 'retry-after': '120' } }));
    const searched = await service(limited(), { rest: [restPull(1)] }).list.list(actor, mount.id, ask({ q: 'retry' }));
    expect(searched.fallback).toEqual({
      reason: 'rate_limited',
      message: "GitHub's search limit is used up until 14:02 UTC. Try again then.",
      url: null,
      retryAt: '2026-12-18T14:02:00.000Z',
      detail: 'GitHub answered 403: You have exceeded a secondary rate limit.',
    });
    const plain = await service(limited(), { rest: [restPull(1)] }).list.list(actor, mount.id, ask());
    expect(plain.fallback?.message).toBe("GitHub's rate limit for acme/api is used up until 14:02 UTC. Try again then.");
    // GraphQL's own limit, and the cloud's 429 without a time.
    const graphql = new ScriptedCalls(() => ({ body: { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-12-18T14:05:00Z') / 1000) } }));
    expect((await service(graphql, { rest: [restPull(1)] }).list.list(actor, mount.id, ask({ q: 'x' }))).fallback?.message).toBe("GitHub's search limit is used up until 14:05 UTC. Try again then.");
    const cloudLimit = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(429, 'rate_limited', 'GitHub’s rate limit for Otterflo’s App is used up. Try again in a minute.', { reason: 'github_rate_limited' }));
    });
    expect((await service(cloudLimit, { provider: 'cloud', rest: [restPull(1)] }).list.list(actor, mount.id, ask({ q: 'x' }))).fallback?.message).toBe("GitHub's search limit is used up for a minute. Try again.");
  });

  it('GitHub refusing the App: suspended or forbidden, in its words, with the installation’s page', async () => {
    const suspended = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(503, 'unavailable', 'The GitHub App is suspended on acme.', { reason: 'installation_suspended' }));
    });
    // REST is refused too: the reason alone.
    const failed = await failure(service(suspended, { provider: 'cloud', rest: new ProviderError(403, 'GitHub answered 403: Forbidden') }).list.list(actor, mount.id, ask()));
    expect(failed).toMatchObject({ status: 503, message: 'The GitHub App is suspended on acme. An owner of acme can unsuspend it on GitHub.', body: { error: { reason: 'forbidden', url: SETTINGS } } });
    const forbidden = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(503, 'unavailable', 'GitHub refused Otterflo’s App here (suspended, or a permission not approved).', { reason: 'installation_forbidden' }));
    });
    expect((await service(forbidden, { provider: 'cloud', rest: [restPull(1)] }).list.list(actor, mount.id, ask())).fallback).toMatchObject({
      reason: 'forbidden',
      message: "GitHub refused Otterflo's App on acme (suspended, or a permission not approved).",
      url: SETTINGS,
    });
  });

  it('GitHub out of reach, or another refusal: falls back as well', async () => {
    const down = new ScriptedCalls(() => ({ status: 502, body: { message: 'Bad Gateway' } }));
    expect((await service(down, { rest: [restPull(1)] }).list.list(actor, mount.id, ask())).fallback).toMatchObject({ reason: 'unreachable', message: "GitHub can't be reached right now. Try again shortly." });
    const odd = new ScriptedCalls(() => ({ body: { data: null, errors: [{ type: 'UNPROCESSABLE', message: 'Something is off' }] } }));
    expect((await service(odd, { rest: [restPull(1)] }).list.list(actor, mount.id, ask())).fallback).toMatchObject({ reason: 'failed', message: "GitHub couldn't list the pull requests of acme/api right now." });
  });

  it('passes on the cloud’s own words for a link that is gone, a plan or a sign-in that ended, without falling back', async () => {
    const gone = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(404, 'not_found', 'This GitHub installation isn’t linked to this workspace.'));
    });
    const { list, restAsked } = service(gone, { provider: 'cloud', rest: [restPull(1)] });
    expect(await failure(list.list(actor, mount.id, ask()))).toMatchObject({ status: 503, message: "GitHub isn't connected for this workspace through Otterflo Cloud any more. An owner or admin installs the App again in Plugins." });
    const revoked = new ScriptedCalls(() => {
      throw cloudProviderError(new CloudError(403, 'person_revoked', 'Revoked.', { reason: 'revoked' }));
    });
    expect(await failure(service(revoked, { provider: 'cloud' }).list.list(actor, mount.id, ask()))).toMatchObject({ status: 401, code: 'github_reconnect' });
    expect(restAsked).toEqual([]);
  });

  it('holds a refusal: the next page within the minute doesn’t ask GitHub again', async () => {
    const calls = missing();
    const { list, redis } = service(calls, { provider: 'cloud', rest: [restPull(1)] });
    await list.list(actor, mount.id, ask());
    const again = await list.list(actor, mount.id, ask());
    expect(again.fallback?.reason).toBe('permissions');
    expect(calls.asked).toHaveLength(1);
    expect(redis.sets.find((one) => one.key.includes(':rows:'))?.ms).toBe(60_000);
  });
});

describe('an installation without Checks or Commit statuses: the rows without their checks', () => {
  it('accepts GitHub’s partial answer: rows with the checks lane empty, and a note with the installation’s page', async () => {
    const calls = new ScriptedCalls(github({ rows: [pull(1500), pull(1499)], refuseChecks: true }));
    const { list, redis } = service(calls, { provider: 'cloud' });
    const result = await list.list(actor, mount.id, ask());
    expect(result.items.map((row) => [row.number, row.checks.state])).toEqual([
      [1500, 'none'],
      [1499, 'none'],
    ]);
    expect(result).toMatchObject({
      fallback: null,
      checksUnavailable: { message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.", url: SETTINGS },
    });
    // The counts then leave Checks failing out, and don't search it.
    const counts = await list.views(actor, mount.id, filters);
    expect(calls.of('RepoPullRequestCounts')[0]).toMatchObject({ withFailing: false, failing: '' });
    expect(counts.failing).toBeNull();
    // Accepted later: a page that reads the checks clears it.
    const accepted = new ScriptedCalls(github({ rows: [pull(1500)] }));
    const later = service(accepted, { provider: 'cloud', redis });
    const page = await later.list.list(actor, mount.id, ask({ sort: 'created' }));
    expect(page.checksUnavailable).toBeNull();
    await later.list.views(actor, mount.id, { ...filters, q: 'new' });
    expect(accepted.of('RepoPullRequestCounts')[0]).toMatchObject({ withFailing: true });
  });

  it('counts Yours’ rows read by number without their checks, and Checks failing as unknown', async () => {
    const calls = new ScriptedCalls(github({ looked: { 1482: pull(1482) }, refuseChecks: true }));
    const counts = await service(calls, { mine: [1482] }).list.views(actor, mount.id, filters);
    expect(counts).toMatchObject({ mine: 3 + 1, failing: null });
  });

  it('falls back only when the rows themselves are refused', async () => {
    const calls = new ScriptedCalls(() => ({
      body: {
        data: { repository: {} },
        errors: [
          { type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: ['repository', 'list', 'nodes', 0, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup'] },
          { type: 'FORBIDDEN', message: 'Resource not accessible by integration', path: ['repository', 'list'] },
        ],
      },
    }));
    const result = await service(calls, { rest: [restPull(1)] }).list.list(actor, mount.id, ask());
    expect(result.fallback).toMatchObject({ reason: 'permissions', url: SETTINGS });
    // GitHub's own words, for the notice's Details.
    expect(result.fallback?.detail).toBe(
      'FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration\nFORBIDDEN at repository.list: Resource not accessible by integration',
    );
  });
});

describe('answers kept in Redis', () => {
  it('keeps a page’s rows 20 seconds by its exact variables', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-18T12:00:00Z'));
    const calls = new ScriptedCalls(github({ rows: [pull(1)] }));
    const redis = new FakeRedis();
    const { list } = service(calls, { redis });
    await list.list(actor, mount.id, ask());
    await list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(1);
    expect(redis.sets.find((one) => one.key.includes(':rows:'))?.ms).toBe(ROWS_KEEP_MS);
    await list.list(actor, mount.id, ask({ state: 'closed' }));
    expect(calls.asked).toHaveLength(2);
    vi.setSystemTime(Date.parse('2026-12-18T12:00:21Z'));
    await list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(3);
  });

  it('asks GitHub every time while Redis is down', async () => {
    const calls = new ScriptedCalls(github({ rows: [pull(1)] }));
    const redis = new FakeRedis();
    redis.down = true;
    const { list } = service(calls, { redis });
    await list.list(actor, mount.id, ask());
    const again = await list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(2);
    expect(again.items).toHaveLength(1);
  });
});

describe('GitHub’s errors at fields (data with FORBIDDEN beside it): the rows still show', () => {
  const forbidden = (path: Array<string | number>) => ({ type: 'FORBIDDEN', message: 'Resource not accessible by integration', path });
  /** GitHub's answer with `field` refused on every row: null in the data, an error at each. */
  const refusing = (rows: RawListPull[], field: 'latestOpinionatedReviews' | 'statusCheckRollup' | 'author.name' | 'open') =>
    new ScriptedCalls((variables) => {
      const errors: Array<ReturnType<typeof forbidden>> = [];
      const nodes = rows.map((raw, index) => {
        const at = ['repository', 'list', 'nodes', index];
        if (field === 'latestOpinionatedReviews') {
          errors.push(forbidden([...at, 'latestOpinionatedReviews']));
          return { ...raw, latestOpinionatedReviews: null };
        }
        if (field === 'statusCheckRollup') {
          errors.push(forbidden([...at, 'commits', 'nodes', 0, 'commit', 'statusCheckRollup']));
          return { ...raw, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } };
        }
        if (field === 'author.name') {
          errors.push(forbidden([...at, 'author', 'name']));
          return { ...raw, author: raw.author ? { ...raw.author, name: null } : null };
        }
        return raw;
      });
      if (field === 'open') errors.push(forbidden(['repository', 'openTotal']));
      const data = {
        repository: {
          ...(variables.listed ? { list: { totalCount: rows.length, pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: 'start', endCursor: 'end' }, nodes } } : {}),
          openTotal: field === 'open' ? null : { totalCount: rows.length },
          closedTotal: { totalCount: 7 },
        },
      };
      return { body: { data, errors } };
    });

  it('latestOpinionatedReviews refused: the rows, with the review lane empty and the rest as GitHub said', async () => {
    const rows = [pull(1500, { reviewDecision: null }), pull(1499, { reviewDecision: null })];
    const { list } = service(refusing(rows, 'latestOpinionatedReviews'));
    const result = await list.list(actor, mount.id, ask());
    expect(result).toMatchObject({ fallback: null, checksUnavailable: null, total: 2 });
    expect(result.items.map((row) => [row.number, row.review, row.checks.state, row.comments])).toEqual([
      [1500, null, 'failed', 1],
      [1499, null, 'failed', 1],
    ]);
  });

  it('statusCheckRollup refused: the rows, the checks lane empty, and the note with GitHub’s words', async () => {
    const result = await service(refusing([pull(1500)], 'statusCheckRollup')).list.list(actor, mount.id, ask());
    expect(result.items.map((row) => [row.number, row.checks.state, row.review])).toEqual([[1500, 'none', 'review_required']]);
    expect(result.checksUnavailable).toMatchObject({ url: SETTINGS, detail: 'FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration' });
  });

  it('author.name refused: the rows, with the login and no GitHub name', async () => {
    const rows = [pull(1500, { author: { __typename: 'User', login: 'samtaylor', avatarUrl: 'https://avatars.example/s', name: 'Sam' } }), pull(1499, { author: { __typename: 'User', login: 'danabrooks', avatarUrl: null } })];
    const result = await service(refusing(rows, 'author.name')).list.list(actor, mount.id, ask());
    expect(result.fallback).toBeNull();
    expect(result.items.map((row) => row.author)).toEqual([
      { login: 'samtaylor', name: null, avatarUrl: 'https://avatars.example/s', kind: 'person' },
      // A member's name is Otterflo's own.
      { login: 'danabrooks', name: 'Dana Brooks', avatarUrl: null, kind: 'person' },
    ]);
    expect(result.items[0]).toMatchObject({ review: 'review_required', checks: { state: 'failed' } });
  });

  it('a count refused: that count unknown, the rows shown', async () => {
    const result = await service(refusing([pull(1500)], 'open')).list.list(actor, mount.id, ask());
    expect(result).toMatchObject({ counts: { open: null, closed: 7 }, total: 1, fallback: null });
  });

  it('the quick views’ counts GitHub refused are unknown; the others stand', async () => {
    const calls = new ScriptedCalls(() => ({ body: { data: { review: null, mine: { issueCount: 3 }, agents: { issueCount: 87 }, failing: { issueCount: 4 }, repository: {} }, errors: [forbidden(['review'])] } }));
    expect(await service(calls).list.views(actor, mount.id, filters)).toEqual({ review: null, mine: 3, agents: 87, failing: 4 });
  });

  it('logs GitHub’s errors once per repo in ten minutes: types, paths and GitHub’s words, never a variable’s value', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-18T12:00:00Z'));
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { list } = service(refusing([pull(1500), pull(1499)], 'latestOpinionatedReviews'));
      await list.list(actor, mount.id, ask());
      await list.list(actor, mount.id, ask({ sort: 'created' }));
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        "acme/api: GitHub's RepoPullRequests answer had errors at fields; the rest of it is used (2 errors): FORBIDDEN at repository.list.nodes.0.latestOpinionatedReviews: Resource not accessible by integration",
      ]);
      vi.setSystemTime(Date.parse('2026-12-18T12:10:01Z'));
      await list.list(actor, mount.id, ask({ sort: 'oldest' }));
      expect(warn).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('UPDATED_AT');
    } finally {
      warn.mockRestore();
    }
  });
});
