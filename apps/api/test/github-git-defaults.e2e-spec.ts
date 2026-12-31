// The path that exists, every time (contracts/github.md): the built-in agent gets its repos, a run
// that would have had repos says why it got none, a failed run's work opens a draft pull request,
// commit statuses count as checks, a failing Actions job's log reaches the agent, a push to the base
// finds conflicts, repos taken from the App are marked, and events Otterflo doesn't handle are
// ignored. The fake provider stands in for GitHub; the test plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
const WEBHOOK_SECRET = 'e2e-github-webhook-secret';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;

const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const INSTALLATION = String(800_000 + Math.floor(Math.random() * 100_000));
const later = () => new Date(Date.now() + 3 * 60 * 1000);

describe('GitHub: the path that exists works every time (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let engineering: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;
  let watch: import('../src/github/services/github-watch.service.js').GithubWatchService;
  let app: Json;
  let web: Json;
  let delivery = 0;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = (path: string, body: Json) =>
    fetch(`${t.url}/internal/runs${path}`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const finish = async (runId: string, status = 'finished') => {
    await emit(runId, 'run.finished', { status, summary: 'Worked on it.', usage: ZERO_USAGE, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
  };
  const fail = async (runId: string) => {
    await emit(runId, 'run.failed', { error: 'The model gave up.', summary: 'Half done.', usage: ZERO_USAGE, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
  };
  const notices = async (runId: string) => ((await t.db.query(`SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.notice' ORDER BY "seq"`, [runId])).rows as Array<{ data: Json }>).map((row) => row.data);
  const webhook = (event: string, payload: Json, repo = 'acme/app') => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(INSTALLATION) }, ...(repo ? { repository: { full_name: repo } } : {}), ...payload }));
    delivery += 1;
    return t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `defaults-${delivery}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'));
  };
  const task = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  const startRun = async (taskId: string, agent = 'opencode', body: Json = {}) =>
    (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent, ...body }).expect(201)).body.id as string;
  /** The run pushed its task's branch in acme/app, as the runner's proxy reports it. */
  const pushed = async (runId: string, branch: string) => {
    const made = fake.pushBranch('acme/app', branch);
    expect((await internal(`/${runId}/github/pushes`, { mountId: app.id, branch, before: '0'.repeat(40), after: made.sha, commits: 1, forced: false })).status).toBe(204);
    return made.sha;
  };
  const branchRow = async (branch: string) => (await t.db.query(`SELECT * FROM github_task_branches WHERE mount_id = $1 AND branch = $2`, [app.id, branch])).rows[0] as Json;

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    const { GithubWatchService } = await import('../src/github/services/github-watch.service.js');
    watch = t.app.get(GithubWatchService);
    const { GithubConflictsService } = await import('../src/github/services/github-conflicts.service.js');
    // Conflicts are read again after 5 seconds and more in production: here, at once.
    t.app.get(GithubConflictsService).delays = [20, 50, 100, 200];
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/app', { defaultBranch: 'main' });
    fake.addRepo(INSTALLATION, 'acme/web', { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    app = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/app', path: '/Engineering/app' }).expect(201)).body;
    web = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/web', path: '/Engineering/web' }).expect(201)).body;
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1', 'otterflo|runner-1']) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
  });
  afterAll(async () => {
    await t?.redis.hdel('otterflo:agents:available', 'sandbox:docker|runner-1', 'opencode|runner-1', 'otterflo|runner-1');
    await t?.close();
  });

  it("gives the built-in agent its task's repos, as any coding agent gets them", async () => {
    const taskId = await task('Tidy the readme');
    const runId = await startRun(taskId, 'otterflo');
    const ctx = await contextOf(runId);
    expect(ctx.repos.map((repo: Json) => repo.repo)).toEqual(['acme/app', 'acme/web']);
    expect(ctx.repos[0]).toMatchObject({
      mountId: app.id,
      path: '/Engineering/app',
      baseBranch: 'main',
      branch: expect.stringMatching(new RegExp(`^otterflo/${taskId}-tidy-the-readme$`)),
      branchMade: false,
      gitProxyUrl: 'http://models.otterflo.internal:4311/acme/app.git',
      gitToken: expect.stringMatching(/^ofg_/),
      commitMessage: `${taskId} Tidy the readme`,
    });
    // Its "Your access" lists its own tools' rules, pushes included: it has a sandbox.
    const agentsMd = (ctx.agentFiles?.files ?? []).find((file: Json) => file.path === 'AGENTS.md')?.content ?? '';
    expect(agentsMd).toContain('Pushes go through Otterflo (git_push');
    expect(agentsMd).toContain('shell commands');
    // The built-in agent reads no AGENTS.md: its guide carries the same section, first.
    expect(ctx.guide).toMatch(/^## Your access\n/);
    expect(ctx.guide).toContain('Pushes go through Otterflo (git_push');
    expect(ctx.guide).toContain('shell commands');
    // Nothing to say: it got every repo.
    expect(await notices(runId)).toEqual([]);
    await finish(runId);
  });

  it('opens a draft pull request for a failed run that pushed what it left', async () => {
    const taskId = await task('Half a feature');
    const runId = await startRun(taskId);
    const branch = (await contextOf(runId)).repos[0].branch as string;
    await pushed(runId, branch);
    await fail(runId);
    const pull = await eventually(async () => fake.pulls.find((one) => one.headRef === branch));
    expect(pull).toMatchObject({ draft: true, title: `${taskId} Half a feature`, body: expect.stringContaining('The run failed, so this is a draft.') });
  });

  it('opens a draft for a stopped run too', async () => {
    const taskId = await task('Stopped midway');
    const runId = await startRun(taskId);
    const branch = (await contextOf(runId)).repos[0].branch as string;
    await pushed(runId, branch);
    await finish(runId, 'stopped');
    const pull = await eventually(async () => fake.pulls.find((one) => one.headRef === branch));
    expect(pull).toMatchObject({ draft: true, body: expect.stringContaining('The run was stopped, so this is a draft.') });
  });

  it("counts a failed commit status as a failed check: the watched pull request wakes, with the failing job's log", async () => {
    const taskId = await task('Status checks');
    const runId = await startRun(taskId);
    const branch = (await contextOf(runId)).repos[0].branch as string;
    const sha = await pushed(runId, branch);
    await finish(runId);
    await eventually(async () => ((await branchRow(branch))?.pr_number ? true : undefined));
    expect((await branchRow(branch)).watch).toBe(true);

    // A pending status changes nothing for the watch; an error wakes it.
    expect((await webhook('status', { sha, context: 'ci/jenkins', state: 'pending', target_url: 'https://ci.acme.example/1', branches: [{ name: branch }] })).body).toEqual({ status: 'handled' });
    expect((await branchRow(branch)).watch_pending).toBeNull();
    expect((await webhook('status', { sha, context: 'ci/jenkins', state: 'error', target_url: 'https://ci.acme.example/1', branches: [{ name: branch }] })).body).toEqual({ status: 'handled' });
    expect((await branchRow(branch)).watch_pending).toEqual([
      expect.objectContaining({ kind: 'check_failed', name: 'ci/jenkins', conclusion: 'failure', url: 'https://ci.acme.example/1', headSha: sha }),
    ]);
    // A status on another commit is about nothing Otterflo knows.
    expect((await webhook('status', { sha: '9'.repeat(40), context: 'ci/jenkins', state: 'failure', branches: [] })).body).toEqual({ status: 'ignored' });

    // An Actions job failed on the same commit: the wake's instruction has the end of its log.
    fake.setChecks('acme/app', sha, [
      { name: 'ci/jenkins', status: 'completed', conclusion: 'failure', url: 'https://ci.acme.example/1', source: 'status' },
      { name: 'unit tests', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/app/actions/runs/1/job/31415926535', jobId: '31415926535' },
    ]);
    fake.setJobLog('acme/app', '31415926535', '2026-12-17T10:04:05.1234567Z FAIL src/export.test.ts\n2026-12-17T10:04:05.2Z   Expected 3, got 2\n');
    await webhook('check_run', {
      action: 'completed',
      check_run: { id: 31415926535, name: 'unit tests', conclusion: 'failure', head_sha: sha, app: { slug: 'github-actions' }, pull_requests: [{ number: (await branchRow(branch)).pr_number, head: { ref: branch } }] },
    }).expect(200);
    const [woke] = await watch.sweep(later());
    expect(woke).toBeDefined();
    const ctx = await contextOf(woke!);
    expect(ctx.instruction).toContain('"name": "ci/jenkins"');
    expect(ctx.instruction).toContain('The end of the log of "unit tests" (GitHub Actions job 31415926535).');
    expect(ctx.instruction).toMatch(/BEGIN DATA [0-9a-f]{12} -----\nFAIL src\/export\.test\.ts\n {2}Expected 3, got 2\n----- END DATA/);
    await finish(woke!);
  });

  it('puts the failing job\'s log in "Fix the failing check", never on the run', async () => {
    const taskId = await task('Fix by hand');
    const runId = await startRun(taskId);
    const branch = (await contextOf(runId)).repos[0].branch as string;
    const sha = await pushed(runId, branch);
    await finish(runId);
    const number = await eventually(async () => (await branchRow(branch))?.pr_number ?? undefined);
    await alex.agent.put(`/v1/tasks/${taskId}/branches/${app.id}/watch?workspaceId=${ws}`).send({ on: false }).expect(200);
    fake.setChecks('acme/app', sha, [{ name: 'build', status: 'completed', conclusion: 'startup_failure', url: null, jobId: '27182818284' }]);
    fake.setJobLog('acme/app', '27182818284', 'Invalid workflow file: .github/workflows/ci.yml#L12\n');
    const fix = await startRun(taskId, 'opencode', { fixesCheck: { pullRequest: number, check: 'build' } });
    const ctx = await contextOf(fix);
    expect(ctx.instruction).toContain('A person pressed "Fix the failing check"');
    expect(ctx.instruction).toContain('Invalid workflow file: .github/workflows/ci.yml#L12');
    const stored = (await t.db.query(`SELECT fixes_check FROM runs WHERE id = $1`, [fix])).rows[0].fixes_check as Json;
    expect(stored).toEqual({ mountId: app.id, repo: 'acme/app', branch, pullRequest: number, headSha: sha, check: { name: 'build', conclusion: 'startup_failure', url: null } });
    await finish(fix);
  });

  it('reads watched pull requests again after a push to their base, and wakes the one GitHub says conflicts', async () => {
    const taskId = await task('Conflicting change');
    const runId = await startRun(taskId);
    const branch = (await contextOf(runId)).repos[0].branch as string;
    await pushed(runId, branch);
    await finish(runId);
    const number = await eventually(async () => (await branchRow(branch))?.pr_number ?? undefined);
    // GitHub works it out lazily: unknown first, then dirty.
    fake.mergeableStates.set(`acme/app#${number}`, 'unknown');
    expect((await webhook('push', { ref: 'refs/heads/main', after: 'a1'.repeat(20) })).body).toEqual({ status: 'handled' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    fake.mergeableStates.set(`acme/app#${number}`, 'dirty');
    const pending = await eventually(async () => {
      const row = await branchRow(branch);
      return row.watch_pending?.some((event: Json) => event.kind === 'conflict') ? row.watch_pending : undefined;
    }, 5_000);
    expect(pending).toEqual([expect.objectContaining({ kind: 'conflict', baseBranch: 'main' })]);
    // The same head and base wake it once.
    await webhook('push', { ref: 'refs/heads/main', after: 'a1'.repeat(20) }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await branchRow(branch)).watch_pending).toHaveLength(1);
    const [woke] = await watch.sweep(later());
    const ctx = await contextOf(woke!);
    expect(ctx.instruction).toContain('git fetch origin main and git merge origin/main');
    expect(ctx.instruction).toContain('Merge, not rebase');
    await finish(woke!);
  });

  it('marks a repo taken from the App as not shared: runs leave it out and say so, until it is shared again', async () => {
    expect((await webhook('installation_repositories', { action: 'removed', repositories_removed: [{ full_name: 'acme/web' }], repositories_added: [] }, '')).body).toEqual({ status: 'handled' });
    const mounts = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body as Json[];
    expect(mounts.find((mount) => mount.repo === 'acme/web')).toMatchObject({ status: 'disconnected', statusReason: 'removed_from_app' });
    expect(mounts.find((mount) => mount.repo === 'acme/app')).toMatchObject({ status: 'connected', statusReason: null });

    const runId = await startRun(await task('Both repos'));
    const ctx = await contextOf(runId);
    expect(ctx.repos.map((repo: Json) => repo.repo)).toEqual(['acme/app']);
    expect(ctx.instruction).toContain("The GitHub repo acme/web isn't checked out in this run: it isn't shared with the GitHub app any more.");
    expect(await eventually(async () => ((await notices(runId)).length ? notices(runId) : undefined))).toEqual([
      {
        kind: 'repos',
        reason: 'repos_removed',
        text: "No checkout of acme/web in this run: it isn't shared with the GitHub app any more. An owner or admin can share it again on GitHub.",
        link: 'plugins_github',
      },
    ]);
    await finish(runId);

    expect((await webhook('installation_repositories', { action: 'added', repositories_added: [{ full_name: 'acme/web' }], repositories_removed: [] }, '')).body).toEqual({ status: 'handled' });
    const again = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body as Json[];
    expect(again.find((mount) => mount.repo === 'acme/web')).toMatchObject({ status: 'connected', statusReason: null });
  });

  it('runs without repos and says why while the App is suspended', async () => {
    await webhook('installation', { action: 'suspend' }, '').expect(200);
    try {
      const runId = await startRun(await task('While suspended'));
      expect((await contextOf(runId)).repos).toEqual([]);
      const [notice] = await eventually(async () => ((await notices(runId)).length ? notices(runId) : undefined));
      expect(notice).toEqual({
        kind: 'repos',
        reason: 'github_suspended',
        text: 'No repo checkouts in this run: the GitHub app is suspended on acme. An owner of that account can unsuspend it on GitHub.',
        link: 'plugins_github',
      });
      // Read again, the context says nothing more.
      await contextOf(runId);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await notices(runId)).toHaveLength(1);
      await finish(runId);
    } finally {
      await webhook('installation', { action: 'unsuspend' }, '').expect(200);
    }
  });

  describe('without GitHub', () => {
    const line = "GitHub isn't connected to this workspace. An owner or admin installs the GitHub app in Plugins › GitHub.";
    const mounted = async () => (await alex.agent.get(`/v1/workspaces/${ws}/plugins/repos`).expect(200)).body as Json[];
    const connect = async () => {
      const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
      const state = new URL(url).searchParams.get('state')!;
      await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    };
    const chat = async () => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    /** A message to a chat: what its agent is told, and what its person is. */
    const ask = async (chatId: string, content: string) => {
      const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'opencode' } }).expect(201)).body.runId as string;
      const { repos, instruction } = await contextOf(runId);
      await finish(runId);
      return { repos, instruction: instruction as string, notices: await notices(runId) };
    };
    const folderOf = (mount: Json) => [...t.storage.nodes.values()].find((node) => node.workspaceId === ws && !node.deleted && t.storage.pathOf(node) === mount.path);

    it('tells a chat of its missing repos only when the chat is about them; its agent always knows', async () => {
      // Uninstalled on GitHub: nobody was asked about the repos, so they stay until someone takes them out.
      await webhook('installation', { action: 'deleted' }, '').expect(200);
      expect((await mounted()).map((mount) => [mount.repo, mount.status, mount.statusReason])).toEqual([
        ['acme/app', 'disconnected', 'not_connected'],
        ['acme/web', 'disconnected', 'not_connected'],
      ]);
      const other = await ask(await chat(), 'Write the welcome email');
      expect(other).toMatchObject({ repos: [], notices: [] });
      expect(other.instruction).toContain(`The GitHub repos acme/app and acme/web aren't checked out in this run: ${line}`);

      const named = await chat();
      expect((await ask(named, 'Fix the header in acme/web')).notices).toEqual([{ kind: 'repos', reason: 'github_not_connected', text: `No repo checkouts in this run: ${line}`, link: 'plugins_github', roots: [engineering.rootId] }]);
      // The chat worked in one before: it is about it, whatever its next message says.
      await t.db.query(
        `INSERT INTO github_task_branches (workspace_id, mount_id, chat_id, branch, base_branch, started_by) VALUES ($1, $2, $3, $4, 'main', $5)`,
        [ws, app.id, named, `otterflo/chat-${named.slice(0, 8)}-header`, alex.userId],
      );
      expect((await ask(named, 'And now?')).notices).toHaveLength(1);
      // A task's folder says which repos it is about.
      const runId = await startRun(await task('While disconnected'));
      await contextOf(runId);
      expect(await notices(runId)).toHaveLength(1);
      await finish(runId);
    });

    it('takes a repo out while disconnected, and leaves a folder that holds something', async () => {
      const [kept, gone] = [folderOf(web)!, folderOf(app)!];
      // Something got there past storage's lock.
      const { token } = (await alex.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200)).body;
      t.storage.repoFolders.delete(kept.id);
      expect((await fetch(`${process.env.STORAGE_INTERNAL_URL}/v1/files?parentId=${kept.id}&name=notes.md`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'Mine.' })).status).toBe(201);
      for (const mount of [app, web]) await alex.agent.delete(`/v1/plugins/repos/${mount.id}`).expect(204);
      expect([kept.deleted, gone.deleted]).toEqual([false, true]);
      expect(await mounted()).toEqual([]);
      // Nothing is missing anymore, so nobody is told of it.
      const after = await ask(await chat(), 'Fix the header in acme/web');
      expect(after.notices).toEqual([]);
      expect(after.instruction).not.toContain("GitHub isn't connected");
    });

    it('takes every repo out of Files when it is disconnected; its secrets work again once it is back', async () => {
      await connect();
      const added = [];
      for (const repo of ['app', 'web']) added.push((await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: `acme/${repo}`, path: `/Engineering/code/${repo}` }).expect(201)).body as Json);
      const folders = added.map((mount) => folderOf(mount)!);
      const casey = await t.signUp('Casey Reed');
      await casey.agent.delete(`/v1/workspaces/${ws}/plugins/github`).expect((res) => expect([403, 404]).toContain(res.status));
      expect(await mounted()).toHaveLength(2);
      const secret = { name: 'NPM_TOKEN', value: 'npm-token-0123456789', scope: { kind: 'repo', mountId: added[1]!.id }, uses: ['tasks_that_change_it'] };
      await alex.agent.post(`/v1/workspaces/${ws}/secrets`).send(secret).expect(201);
      await alex.agent.delete(`/v1/workspaces/${ws}/plugins/github`).expect(204);
      expect((await alex.agent.get(`/v1/workspaces/${ws}/plugins/github`).expect(200)).body.installation).toBeNull();
      expect(await mounted()).toEqual([]);
      expect(folders.map((folder) => folder.deleted)).toEqual([true, true]);
      expect((await ask(await chat(), 'Fix the header in acme/web')).notices).toEqual([]);

      const pathOfSecret = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/secrets`).expect(200)).body as Json[]).find((each) => each.name === 'NPM_TOKEN')!.scope.path as string | null;
      expect(await pathOfSecret()).toBeNull();
      await connect();
      const back = async (path: string) => (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/web', path }).expect(201)).body as Json;
      // Another team folder's people never had it.
      const elsewhere = await back('/General/web');
      expect(await pathOfSecret()).toBeNull();
      await alex.agent.delete(`/v1/plugins/repos/${elsewhere.id}`).expect(204);
      await back('/Engineering/website');
      expect(await pathOfSecret()).toBe('/Engineering/website');
    });
  });

  it("ignores events Otterflo doesn't handle, without remembering them", async () => {
    const res = await webhook('workflow_job', { action: 'completed', workflow_job: { id: 1, conclusion: 'failure' } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ignored' });
    expect(await t.redis.exists(`otterflo:github:delivery:defaults-${delivery}`)).toBe(0);
  });
});
