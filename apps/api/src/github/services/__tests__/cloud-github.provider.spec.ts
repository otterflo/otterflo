import { describe, expect, it } from 'vitest';
import { CloudClient } from '../../../cloud/lib/cloud-client.js';
import { FakeCloud } from '../../../cloud/lib/fake-cloud.js';
import type { CloudService } from '../../../cloud/services/cloud.service.js';
import type { Env } from '../../../config/lib/env.js';
import { GITHUB_UPSTREAM_HEADER } from '../../lib/cloud-github.js';
import { providerProblem } from '../../lib/provider-errors.js';
import { ProviderError } from '../../lib/github-provider.js';
import { CloudGithubProvider } from '../cloud-github.provider.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WS = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
const OTHER_WS = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const API = 'https://otterflo.acme.example';

/** The cloud provider over the fake cloud, through the real CloudClient: what the server sends is what the cloud gets. */
function setup(options: { services?: Array<'plugins' | 'models' | 'github' | 'storage'>; githubOn?: boolean } = {}) {
  const fake = new FakeCloud();
  const { key, instance } = fake.issueKey({ services: options.services ?? ['github'] });
  // As `PUT /v1/instance` registers it: install sessions return only under it.
  instance.apiUrl = API;
  const client = new CloudClient({
    baseUrl: 'https://api.otterflo.example',
    transport: fake.transport,
    version: '2026.12.0',
    credentials: async () => ({ authorization: `Bearer ${key}`, serverId: SERVER }),
    ensureWorkspace: async (workspaceId) => {
      if (!instance.workspaces.has(workspaceId)) await client.request({ method: 'PUT', path: `/v1/instance/workspaces/${workspaceId}`, body: { name: 'Acme', slug: 'acme' } });
    },
  });
  const row = { status: 'linked', services: { github: { on: options.githubOn ?? true, approved: (options.services ?? ['github']).includes('github') } } };
  const cloud = {
    mode: 'self_hosted',
    fake,
    client,
    link: async () => row,
    block: async () => (row.services.github.on && row.services.github.approved ? null : 'service_off'),
    seed: () => ({}),
  } as unknown as CloudService;
  const provider = new CloudGithubProvider(cloud, { API_PUBLIC_URL: API, GITHUB_URL: 'https://github.com' } as Env);
  const github = provider.fake!.github;
  github.addInstallation('9001', 'acme');
  github.addRepo('9001', 'acme/app', { defaultBranch: 'main', files: { 'README.md': '# App\n', 'src/index.ts': 'export {};\n' } });
  github.addRepo('9002', 'other/secret');
  return { fake, provider, github, instance, row, client };
}

/** Plays the browser: the install page, then the server's setup route's query. */
async function install(provider: CloudGithubProvider, workspaceId = WS, installation = '9001') {
  const url = await provider.installUrl({ state: 'signed-state', workspaceId });
  const back = new URL(provider.fake!.install(new URL(url).pathname.split('/').pop()!, { installation }));
  return Object.fromEntries(back.searchParams);
}

describe('the cloud GitHub provider (contracts/cloud-services.md, "GitHub: the `cloud` provider")', () => {
  it('is on while the server is linked with github on, and acts as the App', async () => {
    const { provider, row } = setup();
    expect(provider.id).toBe('cloud');
    expect(provider.actsAs).toBe('app');
    expect(await provider.isConfigured()).toBe(true);
    expect(await provider.reason()).toBeNull();
    row.services.github.on = false;
    expect(await provider.isConfigured()).toBe(false);
    expect(await provider.reason()).toBe('service_off');
    row.status = 'revoked';
    expect(await provider.reason()).toBe('github_not_set_up');
  });

  it('links through an install session: the cloud binds the installation, then confirmLink reads the session', async () => {
    const { provider, fake } = setup();
    const url = await provider.installUrl({ state: 'signed-state', workspaceId: WS });
    expect(url).toMatch(new RegExp(`^${API}/v1/github/cloud/fake/install/gis_`));
    const sent = fake.requests.find((request) => request.path === '/v1/github/install-sessions')!;
    expect(sent).toMatchObject({ method: 'POST', workspaceId: WS, server: SERVER });
    const back = await install(provider);
    expect(back).toMatchObject({ installation_id: '9001', setup_action: 'install', state: 'signed-state', cloud_session: expect.stringMatching(/^gis_/) });
    await expect(provider.confirmLink({ installationId: '9001', workspaceId: WS, cloudSession: back.cloud_session })).resolves.toEqual({
      installationId: '9001',
      account: { login: 'acme', type: 'Organization' },
      repositorySelection: 'selected',
      suspended: false,
      verifiedPerson: true,
    });
    // Another installation id than the session's, or no session: refused.
    await expect(provider.confirmLink({ installationId: '9002', workspaceId: WS, cloudSession: back.cloud_session })).rejects.toThrow(/don't match/);
    await expect(provider.confirmLink({ installationId: '9001', workspaceId: WS })).rejects.toBeInstanceOf(ProviderError);
    expect(await provider.installations()).toEqual([expect.objectContaining({ installationId: '9001', workspaceId: WS, account: { login: 'acme', type: 'Organization' } })]);
  });

  it('refuses an installation bound to another workspace, and frees it when forgotten', async () => {
    const { provider } = setup();
    await install(provider, WS);
    const taken = await install(provider, OTHER_WS);
    expect(taken).toMatchObject({ error: 'installation_in_use', state: 'signed-state' });
    const session = await provider.session(OTHER_WS, taken.cloud_session!);
    expect(session).toMatchObject({ status: 'failed', error: 'installation_in_use', installation: { account: { login: 'acme' } } });
    await provider.forget({ installationId: '9001', workspaceId: WS });
    // Forgetting twice is fine.
    await provider.forget({ installationId: '9001', workspaceId: WS });
    expect(await install(provider, OTHER_WS)).toMatchObject({ installation_id: '9001' });
  });

  it("makes the direct provider's REST calls through the pass-through, and reads GitHub's answers as they are", async () => {
    const { provider, fake } = setup();
    await install(provider);
    const link = { installationId: '9001', workspaceId: WS };
    expect((await provider.repositories(link, 100)).map((repo) => repo.repo)).toEqual(['acme/app']);
    expect(await provider.repository(link, 'acme/app')).toMatchObject({ repo: 'acme/app', defaultBranch: 'main', private: true });
    expect(await provider.branchExists(link, 'acme/app', 'main')).toBe(true);
    expect(await provider.branchExists(link, 'acme/app', 'otterflo/DEV-1-x')).toBe(false);
    provider.fake!.github.pushBranch('acme/app', 'otterflo/DEV-1-x', { files: { 'src/index.ts': 'export const x = 1;\n' } });
    expect(await provider.openPullFrom(link, 'acme/app', 'otterflo/DEV-1-x')).toBeNull();
    const pull = await provider.openPull(link, 'acme/app', { title: 'DEV-1 X', head: 'otterflo/DEV-1-x', base: 'main', body: 'Done.', draft: true });
    expect(pull).toMatchObject({ number: 1, state: 'open', draft: true, headRef: 'otterflo/DEV-1-x', baseRef: 'main' });
    expect(await provider.openPullFrom(link, 'acme/app', 'otterflo/DEV-1-x')).toMatchObject({ number: 1 });
    await provider.comment(link, 'acme/app', 1, 'Looks good.', { userId: 'u1' });
    expect(provider.fake!.github.comments).toEqual([expect.objectContaining({ repo: 'acme/app', number: 1, body: 'Looks good.' })]);

    // Reads: the tree, a file, a compare; a sha read is kept by its ETag.
    const sha = await provider.commitOf(link, 'acme/app', 'otterflo/DEV-1-x');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect((await provider.folder(link, 'acme/app', sha, '')).map((entry) => `${entry.kind}:${entry.path}`).sort()).toEqual(['file:README.md', 'folder:src']);
    expect((await provider.file(link, 'acme/app', sha, 'src/index.ts', 1024)).bytes.toString()).toBe('export const x = 1;\n');
    expect(await provider.compare(link, 'acme/app', 'main', 'otterflo/DEV-1-x')).toMatchObject({ aheadBy: 1, files: [{ path: 'src/index.ts', status: 'modified' }] });
    const before = fake.requests.length;
    await provider.folder(link, 'acme/app', sha, '');
    expect(fake.requests.length).toBe(before);
    // Each went to the installation's pass-through, as a workspace route.
    expect(fake.requests.filter((request) => request.path.startsWith('/v1/github/installations/9001/api/')).every((request) => request.workspaceId === WS)).toBe(true);
  });

  it("reads and merges a merge card's pull request through the pass-through, with the body the cloud takes", async () => {
    const { provider, github, client } = setup();
    await install(provider);
    const link = { installationId: '9001', workspaceId: WS };
    const message = 'Merged by Otterflo for Alex Morgan.';
    const open = async (branch: string) => {
      const { sha } = github.pushBranch('acme/app', branch, { files: { 'src/index.ts': `export const branch = '${branch}';\n` } });
      const { number } = await provider.openPull(link, 'acme/app', { title: branch, head: branch, base: 'main', body: 'Done.', draft: false });
      return { number, headSha: sha };
    };
    const first = await open('otterflo/DEV-1-x');
    github.sizes.set('acme/app#1', { additions: 3, deletions: 1, changedFiles: 1 });
    expect(await provider.pull(link, 'acme/app', first.number)).toMatchObject({ number: 1, state: 'open', headSha: first.headSha, mergeableState: 'clean', additions: 3, deletions: 1, changedFiles: 1 });

    // acme/app takes squash merges only: the first merge finds that, the next ones go straight to it.
    github.mergeMethods.set('acme/app', ['squash']);
    provider.fake!.calls.length = 0;
    expect(await provider.merge(link, 'acme/app', 1, { sha: first.headSha, message }, { userId: 'u1' })).toMatchObject({ merged: true });
    const second = await open('otterflo/DEV-2-y');
    expect(await provider.merge(link, 'acme/app', 2, { sha: 'f'.repeat(40), message }, { userId: 'u1' })).toEqual({
      merged: false,
      sha: null,
      message: 'GitHub answered 409: Head branch was modified. Review and try the merge again.',
    });
    expect(await provider.merge(link, 'acme/app', 2, { sha: second.headSha, message }, { userId: 'u1' })).toMatchObject({ merged: true });
    expect(provider.fake!.calls.filter((call) => call.startsWith('PUT'))).toEqual([
      'PUT /repos/acme/app/pulls/1/merge',
      'PUT /repos/acme/app/pulls/1/merge',
      'PUT /repos/acme/app/pulls/2/merge',
      'PUT /repos/acme/app/pulls/2/merge',
    ]);
    expect(github.merges.map((merge) => [merge.number, merge.method, merge.message])).toEqual([
      [1, 'squash', message],
      [2, 'squash', message],
    ]);

    // As the cloud: any other field, a body without sha, or a query is refused before GitHub.
    const through = (method: 'GET' | 'PUT', path: string, extra: { body?: unknown; query?: Record<string, string> } = {}) =>
      client
        .passThrough({ method, path: `/v1/github/installations/9001/api/repos/acme/app/pulls/${path}`, workspaceId: WS, upstreamHeader: GITHUB_UPSTREAM_HEADER, ...(method === 'PUT' ? { idempotencyKey: `k-${path}` } : {}), ...extra })
        .catch((error: unknown) => error);
    const third = await open('otterflo/DEV-3-z');
    for (const body of [{ sha: third.headSha, commit_title: 'Merge' }, { merge_method: 'squash' }, { sha: third.headSha.toUpperCase() }, { sha: third.headSha, merge_method: 'fast-forward' }]) {
      expect(await through('PUT', '3/merge', { body })).toMatchObject({ status: 400, code: 'invalid', message: 'Send the GitHub call’s body as a JSON object with sha, and optionally merge_method and commit_message: nothing else.' });
    }
    expect(await through('GET', '3', { query: { per_page: '1' } })).toMatchObject({ status: 404, details: { reason: 'not_allowlisted' } });
    expect(await through('GET', '03')).toMatchObject({ status: 404, details: { reason: 'not_allowlisted' } });
    // sha alone reaches GitHub, whose default method acme/app doesn't take: GitHub's 405 comes back as it is.
    expect(await through('PUT', '3/merge', { body: { sha: third.headSha } })).toMatchObject({ status: 405, text: expect.stringContaining('Merge commits are not allowed') });
    expect(github.merges).toHaveLength(2);
  });

  it("tells GitHub's 404 from the cloud's: a repo it can't see is GitHub's, a link that is gone is the cloud's", async () => {
    const { provider } = setup();
    await install(provider);
    const link = { installationId: '9001', workspaceId: WS };
    const unseen = await provider.repository(link, 'other/secret').catch((error: unknown) => error);
    expect(unseen).toMatchObject({ status: 404, problem: null });
    expect(providerProblem(unseen, "The GitHub App can't see other/secret.").message).toBe("The GitHub App can't see other/secret.");

    await provider.forget(link);
    const gone = await provider.branchExists(link, 'acme/app', 'main').catch((error: unknown) => error);
    expect(gone).toBeInstanceOf(ProviderError);
    expect(providerProblem(gone, 'unused')).toMatchObject({ code: 'unavailable', message: expect.stringMatching(/isn't connected for this workspace through Otterflo Cloud/) });
  });

  it('asks for install sessions only once the server registered its address, and returns under it', async () => {
    const { provider, instance } = setup();
    instance.apiUrl = null;
    await expect(provider.installUrl({ state: 's', workspaceId: WS })).rejects.toMatchObject({ status: 409 });
    instance.apiUrl = 'https://other.acme.example';
    await expect(provider.installUrl({ state: 's', workspaceId: WS })).rejects.toBeInstanceOf(ProviderError);
    instance.apiUrl = API;
    expect(await provider.installUrl({ state: 's', workspaceId: WS })).toMatch(/\/v1\/github\/cloud\/fake\/install\/gis_/);
  });

  it("answers the cloud's refusals with its reasons: github off for the key", async () => {
    const { provider } = setup({ services: ['plugins'] });
    const error = await provider.installUrl({ state: 's', workspaceId: WS }).catch((caught: unknown) => caught);
    expect(providerProblem(error, 'unused')).toMatchObject({ code: 'service_off' });
  });

  it("mints git tokens: a write names the run and its branch, a mirror's read neither", async () => {
    const { provider } = setup();
    await install(provider);
    const link = { installationId: '9001', workspaceId: WS };
    const write = await provider.gitUpstream(link, 'acme/app', 'write', { userId: 'u1' }, { runId: 'run-1', branch: 'otterflo/DEV-1-x' });
    expect(write).toMatchObject({ url: 'https://git.otterflo.fake.invalid/9001/acme/app.git', authorization: expect.stringMatching(/^Bearer ofcg_/) });
    expect(Date.parse(write.expiresAt)).toBeGreaterThan(Date.now());
    const read = await provider.gitUpstream(link, 'acme/app', 'read', { userId: 'u1' });
    expect(read.authorization).toMatch(/^Bearer ofcg_/);
    expect(provider.fake!.gitTokens.map((token) => [token.access, token.runId, token.branch])).toEqual([
      ['write', 'run-1', 'otterflo/DEV-1-x'],
      ['read', null, null],
    ]);
    await expect(provider.gitUpstream(link, 'acme/app', 'write', { userId: 'u1' })).rejects.toThrow(/names its run and branch/);
    await expect(provider.gitUpstream(link, 'acme/app', 'write', { userId: 'u1' }, { runId: 'run-1', branch: 'main' })).rejects.toBeInstanceOf(ProviderError);
  });

  it('reads no webhooks of its own: deliveries come from the events reader', () => {
    const { provider } = setup();
    expect(provider.readWebhook()).toBeNull();
  });
});
