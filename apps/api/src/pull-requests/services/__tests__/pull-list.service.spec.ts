import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { AppError, notFound } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import type { PersonActor } from '../../../github/lib/github-actor.js';
import { type PersonCredential, ProviderCalls, type RawGithubAnswer, type RawGithubRequest } from '../../../github/lib/github-calls.js';
import type { GithubLink } from '../../../github/lib/github-provider.js';
import { decodeCursor, encodeCursor, type PullListAsk, type RawListPull } from '../../lib/pull-list.js';
import { PullListService } from '../pull-list.service.js';

const actor = { userId: 'u-alex' } as Actor;
const mount = { id: 'm-1', workspaceId: 'ws-1', teamId: 't-1', repo: 'acme/api', defaultBranch: 'main', installationId: '9001' };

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

/** A GitHub that answers RepoPullRequests from `answer`, recording each call's variables. */
class ScriptedCalls extends ProviderCalls {
  readonly asked: Array<Record<string, unknown>> = [];
  constructor(private readonly answer: (variables: Record<string, unknown>) => { status?: number; body: unknown }) {
    super();
  }
  protected async sendAsApp(_link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer> {
    const variables = (request.body as { variables: Record<string, unknown> }).variables;
    this.asked.push(variables);
    const { status = 200, body } = this.answer(variables);
    return { status, headers: { get: () => null }, text: JSON.stringify(body) };
  }
  protected async sendAsPerson(_link: GithubLink, _actor: PersonActor, _credential: PersonCredential): Promise<RawGithubAnswer> {
    throw new Error('The list reads as the App only.');
  }
}

/** GitHub's answer for a page: `rows` for the view's search, the counts, and `looked` for the numbers read. */
function page(input: { rows?: RawListPull[]; total?: number; hasNext?: boolean; looked?: Record<number, RawListPull | null> }) {
  return (variables: Record<string, unknown>) => {
    const repository: Record<string, RawListPull | null> = {};
    for (let index = 0; index < 20; index += 1) {
      if (!variables[`h${index}`]) continue;
      const number = variables[`p${index}`] as number;
      if (input.looked && number in input.looked && input.looked[number] === null) return { body: { data: null, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${number}.` }] } };
      repository[`p${index}`] = input.looked?.[number] ?? null;
    }
    return {
      body: {
        data: {
          ...(variables.withRows
            ? { rows: { issueCount: input.total ?? input.rows?.length ?? 0, pageInfo: { hasNextPage: !!input.hasNext, hasPreviousPage: false, startCursor: 'start', endCursor: 'end' }, nodes: input.rows ?? [] } }
            : {}),
          open: { issueCount: 132 },
          closed: { issueCount: 1204 },
          ...(variables.withReview ? { review: { issueCount: 6 } } : {}),
          ...(variables.withMine ? { mine: { issueCount: 3 } } : {}),
          ...(variables.withAgents ? { agents: { issueCount: 87 } } : {}),
          failing: { issueCount: 4 },
          repository,
        },
      },
    };
  };
}

interface Setup {
  readable?: boolean;
  connected?: boolean;
  login?: string | null;
  status?: 'active' | 'needs_reconnect';
  /** Otterflo's pull requests for the viewer, newest first (`github_task_branches`). */
  mine?: number[];
  provider?: 'fake' | 'direct';
}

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
  const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null };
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
  const provider = { id: setup.provider ?? 'fake', calls };
  const list = new PullListService(dataSource as never, mounts as never, installations as never, accounts as never, provider as never, { GITHUB_APP_SLUG: undefined } as Env);
  return { list, queries };
}

const ask = (patch: Partial<PullListAsk> = {}): PullListAsk => ({ state: 'open', view: 'all', author: null, checks: null, q: '', sort: 'updated', cursor: null, ...patch });

const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof AppError ? { status: error.getStatus(), code: error.code, message: error.message } : error),
  );

describe('the repo page’s pull request list (contracts/github.md, "The repo page")', () => {
  it('reads a page of 25 with the counts and every view’s count in one GitHub call', async () => {
    const rows = Array.from({ length: 25 }, (_, index) => pull(1500 - index));
    const calls = new ScriptedCalls(page({ rows, total: 132, hasNext: true }));
    const result = await service(calls).list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(1);
    const [variables] = calls.asked;
    expect(variables).toMatchObject({
      owner: 'acme',
      name: 'api',
      rows: 'repo:acme/api is:pr is:open sort:updated-desc',
      withRows: true,
      first: 25,
      after: null,
      open: 'repo:acme/api is:pr is:open sort:updated-desc',
      closed: 'repo:acme/api is:pr is:closed sort:updated-desc',
      review: 'repo:acme/api is:pr is:open review-requested:alexmorgan sort:updated-desc',
      withReview: true,
      mine: 'repo:acme/api is:pr is:open author:alexmorgan sort:updated-desc',
      agents: 'repo:acme/api is:pr is:open author:app/otterflo-fake sort:updated-desc',
      failing: 'repo:acme/api is:pr is:open status:failure sort:updated-desc',
      h0: false,
    });
    expect(result).toMatchObject({ total: 132, offset: 0, pageSize: 25, prevCursor: null, counts: { open: 132, closed: 1204 }, views: { all: 132, review: 6, mine: 3, agents: 87, failing: 4 }, viewer: { login: 'alexmorgan', needsReconnect: false } });
    expect(result.items).toHaveLength(25);
    expect(result.items[0]).toMatchObject({ number: 1500, openedFor: { userId: 'u-alex', name: 'Alex Morgan' }, checks: { state: 'failed', failed: 1 }, review: 'review_required', comments: 1 });
    expect(decodeCursor(result.nextCursor)).toEqual({ o: 25, a: 'end' });
  });

  it('pages: Next after GitHub’s end cursor, Previous before its start cursor, and the offset with them', async () => {
    const calls = new ScriptedCalls(page({ rows: [pull(1450)], total: 132, hasNext: true }));
    const second = await service(calls).list.list(actor, mount.id, ask({ cursor: encodeCursor({ o: 25, a: 'end' }) }));
    expect(calls.asked[0]).toMatchObject({ first: 25, after: 'end', last: null, before: null });
    expect(second.offset).toBe(25);
    expect(decodeCursor(second.prevCursor)).toEqual({ o: 0, b: 'start' });
    await service(calls).list.list(actor, mount.id, ask({ cursor: second.prevCursor }));
    expect(calls.asked[1]).toMatchObject({ first: null, after: null, last: 25, before: 'start' });
    // The last page: no Next, whatever GitHub says past 1,000.
    const last = await service(new ScriptedCalls(page({ rows: [pull(1)], total: 132, hasNext: false }))).list.list(actor, mount.id, ask({ cursor: encodeCursor({ o: 125, a: 'x' }) }));
    expect(last.nextCursor).toBeNull();
    const capped = await service(new ScriptedCalls(page({ rows: [pull(1)], total: 5000, hasNext: true }))).list.list(actor, mount.id, ask({ cursor: encodeCursor({ o: 975, a: 'x' }) }));
    expect(capped).toMatchObject({ total: 1000, nextCursor: null });
  });

  it('asks each view’s search, and Closed with the filters', async () => {
    const calls = new ScriptedCalls(page({ rows: [] }));
    const { list } = service(calls);
    await list.list(actor, mount.id, ask({ view: 'review' }));
    await list.list(actor, mount.id, ask({ view: 'agents', state: 'closed' }));
    await list.list(actor, mount.id, ask({ view: 'failing', author: 'samtaylor', q: 'retry', checks: 'running', sort: 'comments' }));
    expect(calls.asked.map((variables) => variables.rows)).toEqual([
      'repo:acme/api is:pr is:open review-requested:alexmorgan sort:updated-desc',
      'repo:acme/api is:pr is:closed author:app/otterflo-fake sort:updated-desc',
      'repo:acme/api is:pr is:open status:failure author:samtaylor status:pending "retry" sort:comments-desc',
    ]);
    expect(calls.asked[2]).toMatchObject({ open: 'repo:acme/api is:pr is:open author:samtaylor status:pending "retry" sort:comments-desc' });
  });

  it('Yours: the login’s pull requests and those Otterflo opened for the viewer, read by number in the same call, merged and paged here', async () => {
    const authored = [pull(1490, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null }, updatedAt: '2026-12-18T09:00:00Z' })];
    const looked = { 1482: pull(1482, { updatedAt: '2026-12-18T11:00:00Z' }), 1470: pull(1470, { state: 'MERGED' }), 1466: pull(1466, { updatedAt: '2026-12-17T11:00:00Z', title: 'Retry jobs' }) };
    const calls = new ScriptedCalls(page({ rows: authored, total: 1, looked }));
    const result = await service(calls, { mine: [1482, 1470, 1466] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked).toHaveLength(1);
    expect(calls.asked[0]).toMatchObject({ rows: 'repo:acme/api is:pr is:open author:alexmorgan sort:updated-desc', first: 100, p0: 1482, h0: true, p1: 1470, h1: true, p2: 1466, h2: true, h3: false });
    // The merged one isn't open: left out of the list and its count.
    expect(result.items.map((row) => row.number)).toEqual([1482, 1490, 1466]);
    expect(result.views.mine).toBe(3 + 2);
    expect(result.items[0]?.openedFor).toEqual({ userId: 'u-alex', name: 'Alex Morgan' });
    // Words in the search box narrow Otterflo's rows as GitHub narrows the login's.
    const words = await service(new ScriptedCalls(page({ rows: [], looked })), { mine: [1482, 1470, 1466] }).list.list(actor, mount.id, ask({ view: 'mine', q: 'retry' }));
    expect(words.items.map((row) => row.number)).toEqual([1466]);
  });

  it('Yours pages in Otterflo, 25 at a time over the merged list', async () => {
    const authored = Array.from({ length: 30 }, (_, index) => pull(1000 + index, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null } }));
    const calls = new ScriptedCalls(page({ rows: authored, total: 30, looked: { 1482: pull(1482) } }));
    const first = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(first).toMatchObject({ total: 31, offset: 0, prevCursor: null });
    expect(first.items).toHaveLength(25);
    expect(decodeCursor(first.nextCursor)).toEqual({ o: 25 });
    const second = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine', cursor: first.nextCursor }));
    expect(second.items).toHaveLength(6);
    expect(second.nextCursor).toBeNull();
    expect(decodeCursor(second.prevCursor)).toEqual({ o: 0 });
  });

  it('without a GitHub account: no review search, Yours from Otterflo alone', async () => {
    const calls = new ScriptedCalls(page({ looked: { 1482: pull(1482) } }));
    const result = await service(calls, { login: null, mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked[0]).toMatchObject({ withReview: false, withMine: false, withRows: false, review: '', mine: '', rows: '' });
    expect(result).toMatchObject({ views: { review: null, mine: 1 }, viewer: { login: null, needsReconnect: false }, total: 1 });
    expect(result.items.map((row) => row.number)).toEqual([1482]);
    const review = await service(new ScriptedCalls(page({})), { login: null }).list.list(actor, mount.id, ask({ view: 'review' }));
    expect(review).toMatchObject({ items: [], total: 0, views: { review: null } });
  });

  it('a sign-in that ended still names the login, and says so', async () => {
    const result = await service(new ScriptedCalls(page({})), { status: 'needs_reconnect' }).list.list(actor, mount.id, ask());
    expect(result.viewer).toEqual({ login: 'alexmorgan', needsReconnect: true });
    expect(result.views.review).toBe(6);
  });

  it('From agents hides on a direct server that doesn’t say which App it is', async () => {
    const calls = new ScriptedCalls(page({}));
    const result = await service(calls, { provider: 'direct' }).list.list(actor, mount.id, ask());
    expect(calls.asked[0]).toMatchObject({ withAgents: false });
    expect(result.views.agents).toBeNull();
  });

  it('names the authors who are members by their Otterflo names', async () => {
    const rows = [pull(12, { author: { __typename: 'User', login: 'danabrooks', avatarUrl: 'https://avatars.example/d', name: 'dana' } }), pull(13, { author: { __typename: 'User', login: 'outsider', avatarUrl: null } })];
    const result = await service(new ScriptedCalls(page({ rows }))).list.list(actor, mount.id, ask());
    expect(result.items.map((row) => [row.author?.name ?? null, row.openedFor])).toEqual([
      ['Dana Brooks', null],
      [null, null],
    ]);
  });

  it('goes on without Yours’ numbers when GitHub no longer has one', async () => {
    const calls = new ScriptedCalls(page({ rows: [pull(1490, { author: { __typename: 'User', login: 'alexmorgan', avatarUrl: null } })], looked: { 1482: null } }));
    const result = await service(calls, { mine: [1482] }).list.list(actor, mount.id, ask({ view: 'mine' }));
    expect(calls.asked).toHaveLength(2);
    expect(calls.asked[1]).toMatchObject({ h0: false });
    expect(result.items.map((row) => row.number)).toEqual([1490]);
  });

  it('answers 404 to someone who can’t read the folder, before anything reaches GitHub', async () => {
    const calls = new ScriptedCalls(page({}));
    expect(await failure(service(calls, { readable: false }).list.list(actor, mount.id, ask()))).toMatchObject({ status: 404 });
    expect(calls.asked).toHaveLength(0);
  });

  it('answers 503 when the link is gone, and when GitHub’s limit is used up', async () => {
    const calls = new ScriptedCalls(page({}));
    expect(await failure(service(calls, { connected: false }).list.list(actor, mount.id, ask()))).toMatchObject({ status: 503, code: 'unavailable' });
    expect(calls.asked).toHaveLength(0);
    const limited = new ScriptedCalls(() => ({ status: 403, body: { message: 'API rate limit exceeded' } }));
    expect(await failure(service(limited).list.list(actor, mount.id, ask()))).toMatchObject({ status: 503, message: "GitHub's search limit is used up for a minute. Try again." });
  });

  it('answers 501 while Otterflo Cloud doesn’t pass the operation through, so the web app lists as before', async () => {
    const refused = new ScriptedCalls(() => ({ status: 501, body: { message: 'Otterflo Cloud doesn’t pass this GitHub call through.' } }));
    expect(await failure(service(refused).list.list(actor, mount.id, ask()))).toMatchObject({ status: 501, code: 'not_built' });
  });

  it('refuses a cursor it didn’t make', async () => {
    expect(await failure(service(new ScriptedCalls(page({}))).list.list(actor, mount.id, ask({ cursor: 'nope' })))).toMatchObject({ status: 400, code: 'invalid' });
  });

  it('keeps an answer 15 seconds', async () => {
    const calls = new ScriptedCalls(page({ rows: [pull(1)] }));
    const { list } = service(calls);
    await list.list(actor, mount.id, ask());
    await list.list(actor, mount.id, ask());
    expect(calls.asked).toHaveLength(1);
  });
});
