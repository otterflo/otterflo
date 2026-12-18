// The repo page's pull request list end to end (contracts/github.md, "The repo page"), with the
// fake provider in place of GitHub: 40 pull requests, a page of 25 at a time, the Open and Closed
// counts and each quick view's, Yours from the login and from Otterflo's own records, and who
// may read it. Then GitHub refusing: fields it won't read for the token, Checks not accepted,
// Pull requests not accepted, and its limits; the page always has rows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

const INSTALLATION = '9014';
const APP = 'otterflo-fake[bot]';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('The repo page’s pull request list (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let casey: Person;
  let ws: string;
  let mount: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const list = (person: Person, query = '') => person.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list${query}`);
  const views = (person: Person, query = '') => person.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list/views${query}`);
  /** Forgets the list's answers kept in Redis, so a mode a test sets is asked of GitHub. */
  const forget = async () => {
    const { RedisService } = await import('../src/redis/services/redis.service.js');
    const redis = t.app.get(RedisService).client;
    const keys = await redis.keys(`otterflo:pull-list:*:${INSTALLATION}:*`);
    if (keys.length) await redis.del(...keys);
  };
  const modes = async (input: Parameters<typeof import('../src/github/lib/fake-github-api.js').setListModes>[1]) => {
    const { setListModes } = await import('../src/github/lib/fake-github-api.js');
    setListModes(fake, input);
    await forget();
  };
  /** A person's own GitHub account, as stream A's sign-in leaves it. */
  const connect = (person: Person, login: string, githubUserId: string) =>
    t.db.query(`INSERT INTO github_person_links (user_id, provider, github_user_id, login, name, status) VALUES ($1, 'fake', $2, $3, $4, 'active')`, [person.userId, githubUserId, login, login]);

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'member');
    casey = await join(await t.signUp('Casey Example'), 'member');
    const engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    for (const person of [sam, dana]) await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: person.userId }).expect(204);

    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const { seedPulls } = await import('../src/github/lib/fake-github-api.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/api', { files: { 'README.md': '# API\n' } });
    // 40 pull requests: 1–12 opened by Otterflo (the App), 13–15 by alexmorgan, the rest by samtaylor; 31–40 closed.
    for (let number = 1; number <= 40; number += 1) {
      const head = number <= 12 ? `otterflo/ENG-${number}-work` : `people/change-${number}`;
      const branch = fake.pushBranch('acme/api', head, { ahead: 1 });
      const author = number <= 12 ? APP : number <= 15 ? 'alexmorgan' : 'samtaylor';
      fake.addPull('acme/api', { title: number === 7 ? 'Retry-After on rate-limited pricing calls' : `Change ${number}`, head, author, draft: number === 9 });
      if (number === 5 || number === 6) fake.setChecks('acme/api', branch.sha, [{ name: 'tests', status: 'completed', conclusion: 'failure', url: null }]);
      if (number === 8) fake.setChecks('acme/api', branch.sha, [{ name: 'tests', status: 'in_progress', conclusion: null, url: null }]);
      if (number === 10) fake.setChecks('acme/api', branch.sha, [{ name: 'tests', status: 'completed', conclusion: 'success', url: null }]);
    }
    for (const pull of fake.pulls) if (pull.number > 30) Object.assign(pull, { state: 'closed', merged: pull.number % 2 === 0 });
    seedPulls({ fake, repo: 'acme/api', pulls: [{ number: 20, requested: ['alexmorgan'] }, { number: 21, requested: ['alexmorgan'] }, { number: 10, reviews: [{ author: 'danabrooks', state: 'APPROVED' }] }] });

    // Connected, and acme/api mounted in Engineering.
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    mount = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/api', path: '/Engineering/api' }).expect(201)).body;

    // Otterflo opened 1, 2 and 3 for Alex's tasks and 4 for Sam's: their branch rows.
    for (const [number, person] of [[1, alex], [2, alex], [3, alex], [4, sam]] as const) {
      await t.db.query(
        `INSERT INTO github_task_branches (workspace_id, mount_id, task_id, branch, base_branch, started_by, pr_number, pr_url, pr_title, pr_state)
         VALUES ($1, $2, $3, $4, 'main', $5, $6, $7, $8, 'open')`,
        [ws, mount.id, `ENG-${number}`, `otterflo/ENG-${number}-work`, person.userId, number, `https://github.com/acme/api/pull/${number}`, `Change ${number}`],
      );
    }
    await connect(alex, 'alexmorgan', '501');
    await connect(sam, 'samtaylor', '502');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('pages 25 at a time, with the Open and Closed counts, and every quick view’s apart', async () => {
    const first = (await list(alex).expect(200)).body as Json;
    expect(first).toMatchObject({
      total: 30,
      offset: 0,
      pageSize: 25,
      prevCursor: null,
      counts: { open: 30, closed: 10 },
      views: { all: 30 },
      viewer: { login: 'alexmorgan', needsReconnect: false },
      fallback: null,
      checksUnavailable: null,
    });
    expect((await views(alex).expect(200)).body).toEqual({ review: 2, mine: 3 + 3, agents: 12, failing: 2 });
    expect(first.items).toHaveLength(25);
    expect(first.items[0].number).toBe(30);
    const second = (await list(alex, `?cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body as Json;
    expect(second).toMatchObject({ offset: 25, nextCursor: null });
    expect(second.items.map((row: Json) => row.number)).toEqual([5, 4, 3, 2, 1]);
    const back = (await list(alex, `?cursor=${encodeURIComponent(second.prevCursor)}`).expect(200)).body as Json;
    expect(back.offset).toBe(0);
    expect(back.items.map((row: Json) => row.number)).toEqual(first.items.map((row: Json) => row.number));
  });

  it('gives each row its lanes: checks, review, comments, and whom Otterflo opened it for', async () => {
    const rows = new Map(((await list(alex, '?view=agents').expect(200)).body.items as Json[]).map((row) => [row.number, row]));
    expect(rows.size).toBe(12);
    expect(rows.get(1)).toMatchObject({ openedFor: { userId: alex.userId, name: 'Alex Morgan' }, author: { login: APP, kind: 'bot' } });
    expect(rows.get(4)).toMatchObject({ openedFor: { name: 'Sam Taylor' } });
    expect(rows.get(5)).toMatchObject({ checks: { state: 'failed', failed: 1 } });
    expect(rows.get(8)).toMatchObject({ checks: { state: 'running', running: 1 } });
    expect(rows.get(9)).toMatchObject({ draft: true });
    expect(rows.get(10)).toMatchObject({ checks: { state: 'passed' }, review: 'approved', openedFor: null });
    const sams = ((await list(alex, '?author=samtaylor').expect(200)).body.items as Json[])[0];
    expect(sams).toMatchObject({ author: { login: 'samtaylor', name: 'Sam Taylor', kind: 'person' }, openedFor: null });
  });

  it('Yours: what the login opened, and what Otterflo opened for them', async () => {
    const mine = (await list(alex, '?view=mine').expect(200)).body as Json;
    expect(mine.items.map((row: Json) => row.number).sort((a: number, b: number) => a - b)).toEqual([1, 2, 3, 13, 14, 15]);
    expect(mine.total).toBe(6);
    const sams = (await list(sam, '?view=mine').expect(200)).body as Json;
    expect(sams.items.map((row: Json) => row.number)).toContain(4);
  });

  it('Needs your review, Checks failing, the words and Closed', async () => {
    expect(((await list(alex, '?view=review').expect(200)).body.items as Json[]).map((row) => row.number)).toEqual([21, 20]);
    expect(((await list(alex, '?view=failing').expect(200)).body.items as Json[]).map((row) => row.number)).toEqual([6, 5]);
    expect(((await list(alex, '?q=retry-after').expect(200)).body.items as Json[]).map((row) => row.number)).toEqual([7]);
    const closed = (await list(alex, '?state=closed&sort=oldest').expect(200)).body as Json;
    expect(closed.items.map((row: Json) => [row.number, row.state])).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40].map((number) => [number, number % 2 === 0 ? 'merged' : 'closed']));
    expect(closed.views.all).toBe(10);
  });

  it('without a GitHub account: no review count, and Yours from Otterflo alone', async () => {
    const body = (await list(dana).expect(200)).body as Json;
    expect(body).toMatchObject({ viewer: { login: null } });
    expect((await views(dana).expect(200)).body).toMatchObject({ review: null, mine: 0, agents: 12 });
    expect((await list(dana, '?view=review').expect(200)).body).toMatchObject({ items: [], total: 0 });
  });

  it('counts the quick views with the filters', async () => {
    expect((await views(alex, '?author=samtaylor').expect(200)).body).toMatchObject({ review: 2, mine: 0, agents: 0 });
    expect((await views(alex, '?state=closed').expect(200)).body).toMatchObject({ review: 0, agents: 0 });
    await views(alex, '?state=everything').expect(400);
  });

  it('answers 404 to someone who can’t read the folder, and 400 to a bad ask', async () => {
    await list(casey).expect(404);
    await views(casey).expect(404);
    await list(alex, '?view=everything').expect(400);
    await list(alex, '?cursor=nope').expect(400);
    await list(alex, '?author=not%20a%20login').expect(400);
  });

  it('fields GitHub won’t read for the token (the latest reviews, an author’s name): the rows still show, those lanes empty', async () => {
    await modes({ refusedFields: ['latestOpinionatedReviews', 'author.name'] });
    try {
      const body = (await list(alex, '?author=samtaylor').expect(200)).body as Json;
      expect(body).toMatchObject({ fallback: null, checksUnavailable: null, total: 15 });
      expect(body.items[0]).toMatchObject({ author: { login: 'samtaylor', name: 'Sam Taylor' }, review: null });
      const ten = ((await list(alex, '?view=agents').expect(200)).body.items as Json[]).find((row) => row.number === 10);
      // Its approval came from the latest reviews GitHub refused: the lane stays empty, its checks stand.
      expect(ten).toMatchObject({ review: null, checks: { state: 'passed' } });
    } finally {
      await modes({ refusedFields: [] });
    }
  });

  it('Checks and Commit statuses not accepted: rows without checks, a note linking the installation, no Checks failing', async () => {
    await modes({ notAccepted: ['checks', 'statuses'] });
    try {
      const body = (await list(alex).expect(200)).body as Json;
      expect(body).toMatchObject({ fallback: null, total: 30, counts: { open: 30, closed: 10 } });
      expect(body.items.every((row: Json) => row.checks.state === 'none')).toBe(true);
      expect(body.checksUnavailable).toMatchObject({
        message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
        url: `https://github.com/organizations/acme/settings/installations/${INSTALLATION}`,
      });
      expect(body.checksUnavailable.detail).toContain('FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration');
      expect((await views(alex).expect(200)).body).toMatchObject({ failing: null, agents: 12 });
    } finally {
      await modes({ notAccepted: [] });
    }
  });

  it('Pull requests not accepted: says so, links the installation, and lists the open pull requests as before', async () => {
    await modes({ notAccepted: ['pull_requests'] });
    try {
      const body = (await list(alex, '?view=mine&q=change').expect(200)).body as Json;
      expect(body).toMatchObject({
        total: 30,
        nextCursor: null,
        counts: { open: 30, closed: null },
        fallback: {
          reason: 'permissions',
          message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
          url: `https://github.com/organizations/acme/settings/installations/${INSTALLATION}`,
          retryAt: null,
          detail: 'GitHub answered 422: The permissions requested are not granted to this installation.',
        },
      });
      expect(body.items[0]).toMatchObject({ checks: { state: 'none' }, review: null, comments: null });
      expect(body.items.find((row: Json) => row.number === 1)).toMatchObject({ openedFor: { name: 'Alex Morgan' } });
      const counts = await views(alex).expect(503);
      expect(counts.body.error).toMatchObject({ code: 'unavailable', reason: 'permissions' });
    } finally {
      await modes({ notAccepted: [] });
    }
  });

  it('GitHub’s search limit: the list with no filters still reads (it doesn’t search); a search falls back with the time; the counts wait', async () => {
    await modes({ limit: { what: 'search', retryAfterSeconds: 120 } });
    try {
      expect((await list(alex).expect(200)).body).toMatchObject({ fallback: null, total: 30 });
      const searched = (await list(alex, '?q=retry').expect(200)).body as Json;
      expect(searched.fallback).toMatchObject({ reason: 'rate_limited', url: null });
      expect(searched.fallback.message).toMatch(/^GitHub's search limit is used up until \d\d:\d\d UTC\. Try again then\.$/);
      expect(Date.parse(searched.fallback.retryAt) - Date.now()).toBeGreaterThan(100_000);
      expect((await views(alex).expect(503)).body.error).toMatchObject({ reason: 'rate_limited' });
    } finally {
      await modes({ limit: null });
    }
  });

  it('GitHub’s GraphQL limit: every list falls back, with when it resets', async () => {
    await modes({ limit: { what: 'graphql', retryAfterSeconds: 300 } });
    try {
      const body = (await list(alex).expect(200)).body as Json;
      expect(body.fallback).toMatchObject({ reason: 'rate_limited', detail: 'RATE_LIMITED: API rate limit exceeded for installation.' });
      expect(body.fallback.message).toMatch(/^GitHub's rate limit for acme\/api is used up until \d\d:\d\d UTC\. Try again then\.$/);
      expect(body.items).toHaveLength(30);
    } finally {
      await modes({ limit: null });
    }
  });
});
