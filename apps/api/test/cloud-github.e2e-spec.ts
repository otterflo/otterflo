// GitHub through Otterflo Cloud end to end (contracts/cloud-services.md, "GitHub: the `cloud`
// provider"; contracts/github.md, "Providers"), with the fake cloud and its fake GitHub: no request
// leaves the test. GITHUB_PROVIDER is `auto` with no App of the server's own, so the cloud serves.
// The suite plays the browser (GitHub's install page and the cloud's Setup URL), the runner (a
// task run's context and its git upstream) and GitHub (deliveries the cloud queues).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
const ADMIN_EMAIL = serverAdminEmail();
const KEY = 'ofck_test_github_0001abcd';
const INSTALLATION = '9101';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('GitHub through Otterflo Cloud: install, pass-through reads, git tokens, deliveries (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let provider: import('../src/github/services/cloud-github.provider.js').CloudGithubProvider;
  let fake: NonNullable<typeof provider.fake>;
  let alex: Awaited<ReturnType<typeof signUpWith>>;
  let casey: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let slug: string;
  let engineering: Json;
  let mount: Json;

  const internal = (route: string, body: Json) =>
    fetch(`${t.url}/internal/runs${route}`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const status = async () => (await alex.agent.get(`/v1/workspaces/${ws}/plugins/github`).expect(200)).body as Json;
  /** Asks for the install link, then plays GitHub's install page and the cloud's Setup URL; returns where the browser lands next. */
  const install = async (agent = alex.agent, workspaceId = ws, page: Record<string, string> = {}) => {
    const { url } = (await agent.post(`/v1/workspaces/${workspaceId}/plugins/github/install`).expect(200)).body as { url: string };
    const pageUrl = new URL(url);
    pageUrl.searchParams.set('installation_id', INSTALLATION);
    for (const [name, value] of Object.entries(page)) pageUrl.searchParams.set(name, value);
    const fromCloud = await t.browser().get(path(pageUrl.toString())).expect(302);
    return fromCloud.headers.location as string;
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, GITHUB_PROVIDER: 'auto' } });
    cloud = await cloudOf(t);
    await resetCloud(t);
    const { CloudGithubProvider } = await import('../src/github/services/cloud-github.provider.js');
    provider = t.app.get(CloudGithubProvider);
    fake = provider.fake!;
    fake.reset();
    fake.github.addInstallation(INSTALLATION, 'acme');
    fake.github.addRepo(INSTALLATION, 'acme/app', { defaultBranch: 'main', description: 'The app', files: { 'README.md': '# App\n' } });
    fake.github.addRepo(INSTALLATION, 'acme/lib');
    alex = await signUpWith(t, 'Alex Morgan', ADMIN_EMAIL);
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    slug = (await alex.agent.get(`/v1/workspaces/${ws}`).expect(200)).body.slug;
    casey = await t.signUp('Casey Carter');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
  });
  afterAll(async () => {
    await cloud?.events.stop();
    // The runner it pretended to have reports nothing once the suite ends (the hash outlives it).
    await t?.redis.hdel('otterflo:agents:available', 'sandbox:docker|runner-1', 'opencode|runner-1');
    await t?.close();
  });

  it('is off until the server is linked with github on, and says so (W134)', async () => {
    expect(await status()).toEqual({ configured: false, provider: 'cloud', actsAs: 'app', installation: null, reason: 'github_not_set_up' });
    const refused = await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(503);
    expect(refused.body.error.message).toMatch(/link it to Otterflo Cloud/);
    const catalog = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body as Json;
    expect(catalog.entries.find((entry: Json) => entry.provider === 'github')).toMatchObject({ via: 'cloud', available: false, reason: 'github_not_set_up' });

    await linkWithKey(alex, KEY);
    expect(await status()).toEqual({ configured: true, provider: 'cloud', actsAs: 'app', installation: null, reason: null });
    const linked = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body as Json;
    expect(linked.entries.find((entry: Json) => entry.provider === 'github')).toMatchObject({ via: 'cloud', available: true, reason: null });
  });

  it("releases an installation the cloud bound when this server refuses the return (someone else's browser)", async () => {
    const back = await install();
    expect(back).toMatch(/^http:\/\/api\.otterflo\.test\/v1\/github\/setup\?/);
    expect(new URL(back).searchParams.get('cloud_session')).toMatch(/^gis_/);
    expect(fake.bindings.has(INSTALLATION)).toBe(true);
    const wrong = await casey.agent.get(path(back)).expect(302);
    expect(wrong.headers.location).toContain('github=error');
    expect(fake.bindings.has(INSTALLATION)).toBe(false);
    expect((await status()).installation).toBeNull();
  });

  it('installs Otterflo\'s App through an install session, end to end', async () => {
    const back = await install();
    const done = await alex.agent.get(path(back)).expect(302);
    expect(done.headers.location).toBe(`http://localhost:4301/w/${slug}/settings/plugins?github=connected`);
    expect((await status()).installation).toMatchObject({ id: INSTALLATION, account: { login: 'acme', type: 'Organization' }, suspended: false, installedBy: { userId: alex.userId } });
    expect(fake.bindings.get(INSTALLATION)).toMatchObject({ workspaceId: ws });
    // The server never saw GitHub's OAuth code: the cloud proved who installed it.
    expect(cloud.fake.requests.filter((request) => request.path.startsWith('/v1/github/install-sessions')).every((request) => request.workspaceId === ws)).toBe(true);
    // The cloud's confirmation page names who asked: the signed-in person.
    expect([...fake.sessions.values()].at(-1)?.requestedBy).toEqual({ name: 'Alex Morgan' });
    const plugins = (await alex.agent.get(`/v1/workspaces/${ws}/plugins`).expect(200)).body.plugins as Json[];
    expect(plugins.find((plugin) => plugin.kind === 'github')).toMatchObject({ name: 'github.com/acme', via: 'cloud', status: 'connected' });
  });

  it('refuses an installation another workspace has: "acme is linked to another Otterflo workspace"', async () => {
    const dana = await t.signUp('Dana Brooks');
    const other = (await t.createWorkspace(dana.agent, 'Elsewhere')).id;
    const back = await install(dana.agent, other);
    expect(new URL(back).searchParams.get('error')).toBe('installation_in_use');
    const done = await dana.agent.get(path(back)).expect(302);
    const answer = new URL(done.headers.location).searchParams;
    expect(Object.fromEntries(answer)).toEqual({ github: 'error', code: 'installation_in_use', account: 'acme', reason: 'acme is linked to another Otterflo workspace. Remove it there first.' });
    // Still Acme's.
    expect(fake.bindings.get(INSTALLATION)).toMatchObject({ workspaceId: ws });
  });

  it("reads through the cloud's pass-through: the repo picker, a mount, its pull requests", async () => {
    expect((await alex.agent.get(`/v1/workspaces/${ws}/plugins/github/repositories`).expect(200)).body).toEqual([
      { repo: 'acme/app', private: true, defaultBranch: 'main', mounted: false, description: 'The app', language: null, pushedAt: null },
      { repo: 'acme/lib', private: true, defaultBranch: 'main', mounted: false, description: null, language: null, pushedAt: null },
    ]);
    mount = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/app', path: '/Engineering/app' }).expect(201)).body;
    expect(mount).toMatchObject({ repo: 'acme/app', installationId: INSTALLATION, status: 'connected' });
    const refused = await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/secret', path: '/Engineering/secret' }).expect(400);
    expect(refused.body.error.message).toMatch(/can't see acme\/secret/);
    fake.github.pushBranch('acme/app', 'feature/login');
    fake.github.addPull('acme/app', { title: 'Better login', head: 'feature/login', author: 'sam-taylor' });
    const pulls = (await alex.agent.get(`/v1/plugins/repos/${mount.id}/pull-requests`).expect(200)).body as Json[];
    expect(pulls).toEqual([expect.objectContaining({ number: 1, title: 'Better login', branch: 'feature/login', baseBranch: 'main', state: 'open' })]);
    expect(fake.calls).toEqual(expect.arrayContaining(['GET /installation/repositories', 'GET /repos/acme/app', 'GET /repos/acme/app/pulls']));
  });

  it("gives a task run's git proxy the cloud's git proxy and a token for the run's branch, never a GitHub token", async () => {
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Fix the login page' }).expect(201)).body;
    const runId = (await alex.agent.post(`/v1/tasks/${created.id}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body.id as string;
    const ctx = await contextOf(runId);
    expect(ctx.repos).toEqual([expect.objectContaining({ mountId: mount.id, repo: 'acme/app', branch: `otterflo/${created.id}-fix-the-login-page`, gitToken: expect.stringMatching(/^ofg_/) })]);
    const upstream = await internal(`/${runId}/github/upstream`, { mountId: mount.id });
    expect(upstream.status).toBe(200);
    expect(await upstream.json()).toEqual({
      repo: 'acme/app',
      upstreamUrl: `https://git.otterflo.fake.invalid/${INSTALLATION}/acme/app.git`,
      authorization: expect.stringMatching(/^Bearer ofcg_/),
      expiresAt: expect.any(String),
    });
    expect(fake.gitTokens.at(-1)).toMatchObject({ workspaceId: ws, installationId: INSTALLATION, repo: 'acme/app', access: 'write', runId, branch: ctx.repos[0].branch });
  });

  it('handles GitHub deliveries from the events reader, inline and by payloadUrl', async () => {
    expect(fake.deliver({ installationId: INSTALLATION, event: 'installation', payload: { action: 'suspend', installation: { id: Number(INSTALLATION) } }, large: true })).not.toBeNull();
    const read = await cloud.events.pollOnce();
    expect(read).toMatchObject({ status: 'read', handled: 1 });
    expect((await status()).installation.suspended).toBe(true);
    expect(cloud.fake.requests.some((request) => /^\/v1\/github\/deliveries\/[^/]+\/payload$/.test(request.path))).toBe(true);
    fake.deliver({ installationId: INSTALLATION, event: 'installation', payload: { action: 'unsuspend', installation: { id: Number(INSTALLATION) } } });
    await cloud.events.pollOnce();
    expect((await status()).installation.suspended).toBe(false);
  });

  it('keeps the link current at the floor, and lets the installation go when the workspace disconnects', async () => {
    // Another server's floor would see the same: a binding the cloud no longer has is forgotten.
    fake.bindings.delete(INSTALLATION);
    await cloud.events.floor('resync');
    await eventually(async () => ((await status()).installation === null ? true : undefined));
    expect((await alex.agent.get(`/v1/plugins/repos/${mount.id}`).expect(200)).body.status).toBe('disconnected');

    // Install again, then disconnect: the cloud lets it go for another workspace.
    await alex.agent.get(path(await install())).expect(302);
    expect((await status()).installation).toMatchObject({ id: INSTALLATION });
    await alex.agent.delete(`/v1/workspaces/${ws}/plugins/github`).expect(204);
    expect(fake.bindings.has(INSTALLATION)).toBe(false);
  });

  it('forgets the links made through the cloud when the server unlinks', async () => {
    await alex.agent.get(path(await install())).expect(302);
    expect((await status()).installation).not.toBeNull();
    await alex.agent.delete('/v1/server/cloud').set('Origin', 'http://localhost:4301').expect(204);
    expect(await status()).toMatchObject({ configured: false, installation: null, reason: 'github_not_set_up' });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM github_installations WHERE provider = 'cloud'`)).rows[0].n).toBe(0);
  });
});
