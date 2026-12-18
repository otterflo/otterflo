// The repo page's pull request list through Otterflo Cloud (contracts/github.md, "The repo page",
// "Otterflo Cloud"), as development runs it: the fake cloud and its fake GitHub, so the one GraphQL
// call a page goes through the cloud's pass-through, allowed by its name and hash for the repo
// `Otterflo-Repo` names. An installation that hasn't accepted Checks or Commit statuses lists
// without them; one that hasn't accepted another permission gets the cloud's `403
// missing_capability`, which the page says, with the open list beside it. No request leaves the test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const ADMIN_EMAIL = serverAdminEmail();
const KEY = 'ofck_test_pulllist_0001abcd';
const INSTALLATION = '9115';

type Json = Record<string, any>;

describe('The repo page’s pull request list through Otterflo Cloud (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let fake: NonNullable<import('../src/github/services/cloud-github.provider.js').CloudGithubProvider['fake']>;
  let alex: Awaited<ReturnType<typeof signUpWith>>;
  let ws: string;
  let mount: Json;

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, GITHUB_PROVIDER: 'auto' } });
    cloud = await cloudOf(t);
    await resetCloud(t);
    const { CloudGithubProvider } = await import('../src/github/services/cloud-github.provider.js');
    fake = t.app.get(CloudGithubProvider).fake!;
    fake.reset();
    fake.github.addInstallation(INSTALLATION, 'acme');
    fake.github.addRepo(INSTALLATION, 'acme/api', { defaultBranch: 'main', files: { 'README.md': '# API\n' } });
    for (let number = 1; number <= 30; number += 1) {
      const head = `people/change-${number}`;
      fake.github.pushBranch('acme/api', head, { ahead: 1 });
      fake.github.addPull('acme/api', { title: `Change ${number}`, head, author: number <= 4 ? 'otterflo[bot]' : 'samtaylor' });
    }
    alex = await signUpWith(t, 'Alex Morgan', ADMIN_EMAIL);
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201);
    await linkWithKey(alex, KEY);
    // Install through the fake install page and the cloud's Setup URL, then mount the repo.
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body as { url: string };
    const page = new URL(url);
    page.searchParams.set('installation_id', INSTALLATION);
    const back = (await t.browser().get(`${page.pathname}${page.search}`).expect(302)).headers.location as string;
    const backUrl = new URL(back);
    await alex.agent.get(`${backUrl.pathname}${backUrl.search}`).expect(302);
    mount = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/api', path: '/Engineering/api' }).expect(201)).body;
  });
  afterAll(async () => {
    await cloud?.events.stop();
    await t?.close();
  });

  const list = (query = '') => alex.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list${query}`);
  const views = (query = '') => alex.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list/views${query}`);
  const SETTINGS = `https://github.com/organizations/acme/settings/installations/${INSTALLATION}`;
  /** Sets the fake GitHub's modes and forgets the list's answers kept in Redis. */
  const modes = async (input: Parameters<typeof import('../src/github/lib/fake-github-api.js').setListModes>[1]) => {
    const { setListModes } = await import('../src/github/lib/fake-github-api.js');
    setListModes(fake.github, input);
    const { RedisService } = await import('../src/redis/services/redis.service.js');
    const redis = t.app.get(RedisService).client;
    const keys = await redis.keys(`otterflo:pull-list:*:${INSTALLATION}:*`);
    if (keys.length) await redis.del(...keys);
  };

  it('pages through the cloud’s GraphQL pass-through, with the counts, and the quick views’ counts in a call of their own', async () => {
    const before = fake.calls.length;
    const first = (await list().expect(200)).body as Json;
    expect(first).toMatchObject({ total: 30, counts: { open: 30, closed: 0 }, views: { all: 30 }, fallback: null, checksUnavailable: null });
    expect(first.items).toHaveLength(25);
    // One GitHub call for the page, through the pass-through (the mount's own reads of the repo may run beside it).
    const listed = () => fake.calls.slice(before).filter((call) => call.includes('graphql') || call.includes('/pulls') || call.includes('/search'));
    expect(listed()).toEqual(['POST /graphql']);
    expect((await views().expect(200)).body).toEqual({ review: null, mine: 0, agents: 4, failing: 0 });
    expect(listed()).toEqual(['POST /graphql', 'POST /graphql']);
    // Kept: the same page and counts again don't reach the cloud.
    await list().expect(200);
    await views().expect(200);
    expect(listed()).toHaveLength(2);
    const second = (await list(`?cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body as Json;
    expect(second.items.map((row: Json) => row.number)).toEqual([5, 4, 3, 2, 1]);
  });

  it('Checks and Commit statuses not accepted: the cloud mints the token without them, and the rows come without checks', async () => {
    await modes({ notAccepted: ['checks', 'statuses'] });
    try {
      const body = (await list().expect(200)).body as Json;
      expect(body).toMatchObject({ fallback: null, total: 30, checksUnavailable: { url: SETTINGS } });
      expect(body.items.every((row: Json) => row.checks.state === 'none')).toBe(true);
      expect((await views().expect(200)).body).toMatchObject({ failing: null, agents: 4 });
    } finally {
      await modes({ notAccepted: [] });
    }
  });

  it('a permission the cloud can’t mint without: its 403 missing_capability said as such, never a search limit, with the open list', async () => {
    await modes({ notAccepted: ['pull_requests'] });
    try {
      const body = (await list('?q=change').expect(200)).body as Json;
      expect(body.fallback).toEqual({
        reason: 'permissions',
        message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
        url: SETTINGS,
        retryAt: null,
        detail: 'Otterflo’s GitHub App hasn’t been granted what this call needs on this account yet. An owner of the account accepts the App’s new permissions on GitHub.',
      });
      // The open list, through the REST pass-through as the tab's count reads it.
      expect(body.items).toHaveLength(30);
      expect(body.counts).toEqual({ open: 30, closed: null });
    } finally {
      await modes({ notAccepted: [] });
    }
  });

  it('GitHub’s search limit through the pass-through: the list with no filters reads; a search falls back with the time GitHub gave', async () => {
    await modes({ limit: { what: 'search', retryAfterSeconds: 120 } });
    try {
      expect((await list().expect(200)).body).toMatchObject({ fallback: null });
      const searched = (await list('?author=samtaylor').expect(200)).body as Json;
      expect(searched.fallback).toMatchObject({ reason: 'rate_limited', detail: 'GitHub answered 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' });
      expect(searched.fallback.message).toMatch(/^GitHub's search limit is used up until \d\d:\d\d UTC\. Try again then\.$/);
      expect((await views().expect(503)).body.error).toMatchObject({ reason: 'rate_limited' });
    } finally {
      await modes({ limit: null });
    }
  });

  it('fields GitHub won’t read for the token: the rows still show', async () => {
    await modes({ refusedFields: ['latestOpinionatedReviews', 'reviewDecision', 'author.name'] });
    try {
      const body = (await list().expect(200)).body as Json;
      expect(body).toMatchObject({ fallback: null, total: 30 });
      expect(body.items[0]).toMatchObject({ review: null, author: { login: 'samtaylor', name: null } });
    } finally {
      await modes({ refusedFields: [] });
    }
  });
});
