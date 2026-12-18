// The repo page's pull request list through Otterflo Cloud (contracts/github.md, "The repo page",
// "Otterflo Cloud"), as development runs it: the fake cloud and its fake GitHub, so the one GraphQL
// call a page goes through the cloud's pass-through, allowed by its name and hash for the repo
// `Otterflo-Repo` names. No request leaves the test.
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

  it('pages through the cloud’s GraphQL pass-through, with the counts and From agents as the cloud’s App', async () => {
    const before = fake.calls.length;
    const first = (await alex.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list`).expect(200)).body as Json;
    expect(first).toMatchObject({ total: 30, counts: { open: 30, closed: 0 }, views: { all: 30, review: null, agents: 4, failing: 0 } });
    expect(first.items).toHaveLength(25);
    // One GitHub call for the page, through the pass-through (the mount's own reads of the repo may run beside it).
    expect(fake.calls.slice(before).filter((call) => call.includes('graphql') || call.includes('/pulls') || call.includes('/search'))).toEqual(['POST /graphql']);
    const second = (await alex.agent.get(`/v1/plugins/repos/${mount.id}/pull-request-list?cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body as Json;
    expect(second.items.map((row: Json) => row.number)).toEqual([5, 4, 3, 2, 1]);
  });
});
