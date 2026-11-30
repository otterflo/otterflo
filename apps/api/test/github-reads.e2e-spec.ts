// The reads of a mounted repo end to end (contracts/github.md, "Reads"), with the fake provider in
// place of GitHub and no runner reading mirrors, so every read takes the REST path. Each route is
// read as an owner, as a member who can read the repo's team folder, and as one who can't.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const WEBHOOK_SECRET = 'e2e-github-reads-webhook-secret';
const INSTALLATION = '9002';
const TASK_BRANCH = 'otterflo/ENG-1-add-csv-export';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

describe('GitHub reads: branches, pull requests, folders and files of a mounted repo (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let casey: Person;
  let sam: Person;
  let ws: string;
  let mount: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  let delivery = 0;
  const webhook = (event: string, payload: Json) => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(INSTALLATION) }, ...payload }));
    delivery += 1;
    return t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `reads-${delivery}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'));
  };
  const read = (person: Person, path: string) => person.agent.get(`/v1/plugins/repos/${mount.id}${path}`);

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    casey = await join(await t.signUp('Dana Brooks'), 'member');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    const engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: casey.userId }).expect(204);

    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/web', {
      description: 'The storefront and checkout',
      language: 'TypeScript',
      pushedAt: '2026-11-27T09:00:00Z',
      files: { 'README.md': '# Web\n', 'package.json': '{}\n', 'src/orders.ts': 'one\ntwo\n', '.github/workflows/test.yml': 'on: pull_request\n' },
    });
    const task = fake.pushBranch('acme/web', TASK_BRANCH, { files: { 'src/export/csv.ts': 'export const csv = 1;\n', 'src/orders.ts': 'one\nTWO\nthree\n' }, ahead: 3 });
    fake.pushBranch('acme/web', 'sam/cart-rounding', { ahead: 1 });
    fake.addPull('acme/web', { title: 'Fix rounding in the cart total', head: 'sam/cart-rounding', author: 'sam-taylor' });
    fake.addPull('acme/web', { title: 'Add CSV export to orders', head: TASK_BRANCH, author: 'otterflo-fake[bot]' });
    fake.setChecks('acme/web', task.sha, [
      { name: 'tests', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/web/runs/1', completedAt: '2026-11-27T10:00:00Z', summary: '1 failed' },
      { name: 'lint', status: 'completed', conclusion: 'success', url: null },
    ]);

    // Connected, and acme/web mounted in Engineering.
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    mount = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/web', path: '/Engineering/web' }).expect(201)).body;

    // A task in Engineering whose branch it is, started by Alex.
    const created = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Add CSV export' }).expect(201)).body;
    expect(created.id).toBe('ENG-1');
    await t.db.query(
      `INSERT INTO github_task_branches (workspace_id, mount_id, task_id, branch, base_branch, started_by, pushed_sha, pushed_at) VALUES ($1, $2, 'ENG-1', $3, 'main', $4, $5, now())`,
      [ws, mount.id, TASK_BRANCH, alex.userId, task.sha],
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  it('lists branches: the default, then the task’s, then the others, with commits ahead and pull requests', async () => {
    const branches = (await read(casey, '/branches').expect(200)).body as Json[];
    expect(branches.map((branch) => branch.name)).toEqual(['main', TASK_BRANCH, 'sam/cart-rounding']);
    expect(branches[0]).toMatchObject({ default: true, ahead: 0, behind: 0, waitingPush: false, task: null });
    expect(branches[1]).toMatchObject({
      default: false,
      sha: expect.stringMatching(/^[0-9a-f]{40}$/),
      ahead: 3,
      task: { id: 'ENG-1', title: 'Add CSV export' },
      by: { name: 'Alex Morgan', agent: null },
      pullRequest: { number: 2, state: 'open', draft: false },
    });
    expect(branches[2]).toMatchObject({ ahead: 1, task: null, by: { name: 'sam-taylor', agent: null }, pullRequest: { number: 1 } });
  });

  it('lists open pull requests with their tasks and checks', async () => {
    const pulls = (await read(casey, '/pull-requests').expect(200)).body as Json[];
    expect(pulls.map((pull) => pull.number)).toEqual([2, 1]);
    expect(pulls[0]).toMatchObject({
      title: 'Add CSV export to orders',
      state: 'open',
      branch: TASK_BRANCH,
      baseBranch: 'main',
      task: { id: 'ENG-1', title: 'Add CSV export' },
      checkSummary: { total: 2, passed: 1, failed: 1, running: 0 },
      checks: [expect.objectContaining({ name: 'tests', conclusion: 'failure', summary: '1 failed' }), expect.objectContaining({ name: 'lint' })],
    });
    expect((await read(casey, '/pull-requests?state=closed').expect(200)).body).toEqual([]);
    await read(casey, '/pull-requests?state=merged-only').expect(400);
  });

  it('lists a folder, folders first, a page at a time, and what a branch changed', async () => {
    const top = (await read(casey, '/tree').expect(200)).body;
    expect(top).toMatchObject({ ref: 'main', path: '', total: 4, nextCursor: null, lastCommit: { message: 'First commit' } });
    expect(top.entries.map((entry: Json) => [entry.name, entry.kind, entry.size])).toEqual([
      ['.github', 'folder', null],
      ['src', 'folder', null],
      ['package.json', 'file', 3],
      ['README.md', 'file', 6],
    ]);
    const first = (await read(casey, `/tree?ref=${encodeURIComponent(TASK_BRANCH)}&path=src&limit=1`).expect(200)).body;
    expect(first).toMatchObject({ ref: TASK_BRANCH, path: 'src', total: 2, nextCursor: '1', entries: [{ name: 'export', kind: 'folder', change: null }] });
    const next = (await read(casey, `/tree?ref=${encodeURIComponent(TASK_BRANCH)}&path=src&cursor=1`).expect(200)).body;
    expect(next.entries).toEqual([expect.objectContaining({ name: 'orders.ts', path: 'src/orders.ts', change: 'modified', size: 14 })]);
  });

  it('reads a file with the lines its branch added', async () => {
    const file = (await read(casey, `/file?ref=${encodeURIComponent(TASK_BRANCH)}&path=src/orders.ts`).expect(200)).body;
    expect(file).toEqual({
      ref: TASK_BRANCH,
      sha: expect.stringMatching(/^[0-9a-f]{40}$/),
      path: 'src/orders.ts',
      size: 14,
      binary: false,
      text: 'one\nTWO\nthree\n',
      truncated: false,
      change: 'modified',
      addedLines: [2, 3],
    });
    expect((await read(alex, '/file?path=README.md').expect(200)).body).toMatchObject({ ref: 'main', text: '# Web\n', change: null, addedLines: [] });
  });

  it("says what isn't there, and refuses names that aren't names", async () => {
    expect((await read(casey, '/tree?ref=nope').expect(404)).body.error.message).toBe('acme/web has no branch, tag or commit nope.');
    expect((await read(casey, '/tree?path=nowhere').expect(404)).body.error.message).toBe("nowhere isn't in acme/web at main.");
    await read(casey, '/file?path=src').expect(404);
    await read(casey, `/tree?ref=${encodeURIComponent('--upload-pack=x')}`).expect(400);
    await read(casey, '/tree?path=../../etc').expect(400);
    await read(casey, '/tree?limit=0').expect(400);
    await read(casey, '/file').expect(400);
  });

  it("gives the repo's open pull requests, its picker details, and a task's branch its checks and commits ahead", async () => {
    expect((await casey.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body).toEqual([expect.objectContaining({ repo: 'acme/web', openPullRequests: 2 })]);
    expect((await casey.agent.get(`/v1/plugins/repos/${mount.id}`).expect(200)).body.openPullRequests).toBe(2);
    expect((await alex.agent.get(`/v1/workspaces/${ws}/plugins/github/repositories`).expect(200)).body).toEqual([
      { repo: 'acme/web', private: true, defaultBranch: 'main', mounted: true, description: 'The storefront and checkout', language: 'TypeScript', pushedAt: '2026-11-27T09:00:00Z' },
    ]);
    const [branch] = (await casey.agent.get(`/v1/tasks/ENG-1/pull-requests?workspaceId=${ws}`).expect(200)).body as Json[];
    expect(branch).toMatchObject({ branch: TASK_BRANCH, commitsAhead: 3, checks: [expect.objectContaining({ name: 'tests', conclusion: 'failure' }), expect.objectContaining({ name: 'lint' })] });
  });

  it("answers 404 to a member who can't read the repo's folder, for every read", async () => {
    for (const path of ['/branches', '/pull-requests', '/tree', '/file?path=README.md']) {
      const res = await read(sam, path).expect(404);
      expect(res.body.error).toEqual({ code: 'not_found', message: 'Repo not found.' });
    }
    expect((await sam.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body).toEqual([]);
    // Someone outside the workspace, and a mount that isn't there.
    const stranger = await t.signUp('Riley Hayes');
    await read(stranger, '/branches').expect(404);
    await casey.agent.get('/v1/plugins/repos/00000000-0000-4000-8000-000000000000/branches').expect(404);
  });

  it('answers 503 while the link is suspended, and reads again once it is back', async () => {
    await webhook('installation', { action: 'suspend' }).expect(200);
    const off = await read(casey, '/tree').expect(503);
    expect(off.body.error.message).toBe("GitHub isn't connected for acme/web right now. An owner or admin installs the App again in Settings › Plugins.");
    expect((await casey.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body[0].openPullRequests).toBeNull();
    await webhook('installation', { action: 'unsuspend' }).expect(200);
    await read(casey, '/tree').expect(200);
  });
});
