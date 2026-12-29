// The agents a run starts, in its repos (contracts/github.md, "Agents a run starts"), end to end with
// the fake GitHub provider and the test playing the runners: a task lead's helpers start from its
// pushed branch and record it as their base, open no pull request of their own, and come back in
// the lead's one pull request, whose merge moves their tasks to Done; a helper that opens its own
// pull request has it in its result; a helper on a team server gets its repos with its scope, which
// the deployment's git proxy holds it to (and gets only when it says it does), and the API checks an
// asking push against; a helper on its person's Mac gets none.
// Helpers are started through SwarmsService with a run's caller, as the MCP tools start them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubSignature } from '../src/github/lib/webhook-signature.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
const WEBHOOK_SECRET = 'e2e-github-webhook-secret';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

// Its own installation: an installation links to one workspace, in the whole e2e database.
const INSTALLATION = String(800_000 + Math.floor(Math.random() * 100_000));
const PUBLIC_PROXY = 'https://git.acme.example';
const LOCAL_MODEL = { provider: 'openai-compatible', id: 'local-model' };
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const REPO_PATH = '/Engineering/Projects/app';
const LEAD_BRANCH = 'otterflo/ENG-1-rebuild-the-pricing-page';

describe('the agents a run starts, in its repos (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let engineering: { id: string; rootId: string };
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;
  let swarms: any;
  let runsService: any;
  let mountId: string;
  let runner: { id: string; token: string };
  let delivery = 0;

  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const internal = (method: string, path: string, body?: unknown) => call(AGENTS_TOKEN, method, path, body);
  const contextOf = async (runId: string) => (await internal('GET', `/internal/runs/${runId}/context`)).body;
  const run = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const task = async (taskId: string) => (await alex.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body as Json;
  const finish = async (runId: string, summary = 'Done.') => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined), 15_000);
  };
  const pushed = async (runId: string, branch: string, after: string) => {
    fake.pushBranch('acme/app', branch);
    const answer = await internal('POST', `/internal/runs/${runId}/github/pushes`, { mountId, branch, before: '0'.repeat(40), after, commits: 1, forced: false });
    expect(answer.status).toBe(204);
  };
  const webhook = (event: string, payload: Json) => {
    const body = Buffer.from(JSON.stringify({ installation: { id: Number(INSTALLATION) }, repository: { full_name: 'acme/app' }, ...payload }));
    delivery += 1;
    return t
      .browser()
      .post('/v1/github/webhooks')
      .set('content-type', 'application/json')
      .set('x-github-event', event)
      .set('x-github-delivery', `swarm-repos-${INSTALLATION}-${delivery}`)
      .set('x-hub-signature-256', githubSignature(WEBHOOK_SECRET, body))
      .send(body.toString('utf8'));
  };
  /** The caller the MCP server builds from a run's token; `answered`: the card it held the call for, allowed by that person. */
  const callerOf = async (runId: string, answered?: { by: string }) => {
    const record = await runsService.byId(runId);
    const actor = {
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      apiKey: { id: `run:${runId}`, name: record.agent.name, workspaceId: ws },
      activeWorkspaceId: ws,
      run: { id: runId, agent: { id: record.agent.id, name: record.agent.name }, expiresAt: new Date(Date.now() + 3_600_000), record },
    };
    return { kind: 'run' as const, actor, run: record, ...(answered ? { answered: { by: answered.by, approvalId: null } } : {}) };
  };
  const pendingCards = async (runId: string) =>
    ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).filter((one) => one.runId === runId && one.tool === 'git_push');

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET, GIT_PROXY_PUBLIC_URL: PUBLIC_PROXY } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/app', { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    mountId = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/app', path: REPO_PATH }).expect(201)).body.id;
    runner = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'build-box' }).expect(201)).body;
    expect(
      (await call(runner.token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: ['opencode'], models: ['openai-compatible'], sandbox: true, sources: [], runs: [] })).status,
    ).toBe(200);
    // A server runner that can run OpenCode, as far as the API can tell.
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
    const { SwarmsService } = await import('../src/swarms/services/swarms.service.js');
    const { RunsService } = await import('../src/runs/services/runs.service.js');
    swarms = t.app.get(SwarmsService);
    runsService = t.app.get(RunsService);
  });
  afterAll(async () => {
    await t?.redis.hdel('otterflo:agents:available', 'sandbox:docker|runner-1', 'opencode|runner-1', 'claude-code|runner-1');
    await t?.close();
  });

  let lead: string;
  let helpers: Json[];

  it("starts a task lead's helpers from its pushed branch, each held to its scope in the repo", async () => {
    const leadTask = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Rebuild the pricing page' }).expect(201)).body.id;
    expect(leadTask).toBe('ENG-1');
    lead = (await alex.agent.post(`/v1/tasks/ENG-1/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body.id;
    const leadContext = await contextOf(lead);
    expect(leadContext.repos).toEqual([expect.objectContaining({ mountId, baseBranch: 'main', branch: LEAD_BRANCH, branchMade: false })]);
    expect(leadContext.repos[0].writePaths).toBeUndefined();
    await emit(lead, 'run.started', {});
    await eventually(async () => ((await run(lead)).status === 'running' ? true : undefined), 15_000);
    await pushed(lead, LEAD_BRANCH, 'b'.repeat(40));

    const started = await swarms.start(await callerOf(lead), {
      helpers: [
        { title: 'Pricing table component', instructions: 'Build the table.', scope: { write: [`${REPO_PATH}/src/pricing`] } },
        { title: 'Plan comparison copy', instructions: 'Write the copy.', scope: { write: ['/Engineering/copy'] } },
        { title: 'Check prices', instructions: 'Check them.', combine: 'pull_requests', scope: { write: [`${REPO_PATH}/src/checks`] } },
        { title: 'Server checks', instructions: 'Run them on the build box.', where: `runner:${runner.id}`, model: LOCAL_MODEL, scope: { write: [`${REPO_PATH}/src/server`] } },
      ],
    });
    helpers = started.started;
    expect(helpers.map((helper) => [helper.helper, helper.combine])).toEqual([
      ['ENG-2', 'lead_branch'],
      ['ENG-3', 'lead_branch'],
      ['ENG-4', 'pull_requests'],
      ['ENG-5', 'lead_branch'],
    ]);

    // On the lead's branch as pushed, with the scope inside the repo; the whole of it for no helper here.
    const table = (await contextOf(helpers[0]!.run.id)).repos[0];
    expect(table).toMatchObject({ mountId, baseBranch: LEAD_BRANCH, branch: 'otterflo/ENG-2-pricing-table-component', branchMade: false, writePaths: ['src/pricing'] });
    // A scope that holds nothing in the repo: it reads the code and changes none.
    expect((await contextOf(helpers[1]!.run.id)).repos[0]).toMatchObject({ baseBranch: LEAD_BRANCH, writePaths: [] });
    // Its own pull request: from the default branch, as any task's.
    expect((await contextOf(helpers[2]!.run.id)).repos[0]).toMatchObject({ baseBranch: 'main', branch: 'otterflo/ENG-4-check-prices', writePaths: ['src/checks'] });

    // The branch made with its first change records the lead's branch as its base.
    const made = await internal('POST', `/internal/runs/${helpers[0]!.run.id}/github/branches`, { mountId, branch: 'otterflo/ENG-2-pricing-table-component' });
    expect(made).toEqual({ status: 200, body: { mountId, branch: 'otterflo/ENG-2-pricing-table-component', baseBranch: LEAD_BRANCH } });
  });

  it('opens no pull request at the end of a helper that combines on the lead’s branch, and gives its lead the branch', async () => {
    const [table, copy] = helpers;
    await pushed(table!.run.id, 'otterflo/ENG-2-pricing-table-component', 'c'.repeat(40));
    await finish(table!.run.id, 'Built the table.');
    await finish(copy!.run.id, 'Wrote the copy.');
    const result = await eventually(async () => {
      const found = await swarms.result(await callerOf(lead), 'ENG-2').catch(() => undefined);
      return found?.status ? found : undefined;
    }, 15_000);
    expect(result.branches).toEqual([{ repo: 'acme/app', path: REPO_PATH, branch: 'otterflo/ENG-2-pricing-table-component', headSha: 'c'.repeat(40), pushed: true }]);
    expect(result.pullRequests).toEqual([]);
    expect(fake.pulls.filter((pull) => pull.headRef === 'otterflo/ENG-2-pricing-table-component')).toEqual([]);
    expect((await task('ENG-2')).status).toBe('in_review');
  });

  it('opens its own pull request at the end of a helper that combines through pull requests, and lists it in its result', async () => {
    const checks = helpers[2]!;
    await pushed(checks.run.id, 'otterflo/ENG-4-check-prices', 'd'.repeat(40));
    // Its lead asks while the pull request is being opened: its answer waits for it.
    const openPull = fake.openPull.bind(fake);
    let opening = false;
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    fake.openPull = async (...input) => {
      opening = true;
      await held;
      return openPull(...input);
    };
    await finish(checks.run.id, 'Checked the prices.');
    await eventually(async () => opening || undefined, 15_000);
    let answered = false;
    const asked = swarms.result(await callerOf(lead), 'ENG-4').finally(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(answered).toBe(false);
    go();
    const result = await asked;
    fake.openPull = openPull;
    const pull = fake.pulls.find((one) => one.headRef === 'otterflo/ENG-4-check-prices');
    expect(pull).toMatchObject({ baseRef: 'main', title: 'ENG-4 Check prices', draft: false });
    expect(result.pullRequests).toEqual([{ repo: 'acme/app', number: pull!.number, url: `https://github.com/acme/app/pull/${pull!.number}`, state: 'open', draft: false }]);
    // Opened once, whichever run-ended listener came first.
    expect(fake.pulls.filter((one) => one.headRef === 'otterflo/ENG-4-check-prices')).toHaveLength(1);
  });

  let serverBranch: string;

  it("gives a helper on a team server its repos with its scope, and its scope to the deployment's git proxy that holds it", async () => {
    const server = helpers[3]!;
    const claimed = await call(runner.token, 'POST', `/v1/runner/runs/${server.run.id}/claim`);
    expect(claimed.status).toBe(200);
    const context = (await call(claimed.body.lease, 'GET', `/v1/runner/runs/${server.run.id}/context`)).body;
    // Through the deployment's git proxy at its public address, never a GitHub credential.
    expect(context.repos).toEqual([
      expect.objectContaining({
        mountId,
        repo: 'acme/app',
        baseBranch: LEAD_BRANCH,
        branch: expect.stringMatching(/^otterflo\/ENG-5-/),
        branchMade: false,
        gitProxyUrl: `${PUBLIC_PROXY}/acme/app.git`,
        gitToken: expect.stringMatching(/^ofg_/),
        writePaths: ['src/server'],
      }),
    ]);
    expect(JSON.stringify(context.repos)).not.toMatch(/ghs_|x-access-token|authorization/i);
    serverBranch = context.repos[0].branch;

    // The proxy that holds a helper to its scope says so, and gets the scope with the repos.
    const remote = await internal('GET', `/internal/runs/${server.run.id}/github/remote?scopes=1`);
    expect(remote.status).toBe(200);
    expect(remote.body).toMatchObject({ runId: server.run.id, runnerId: runner.id, workspaceId: ws, helperScope: { write: [`${REPO_PATH}/src/server`], shared: [] } });
    expect(remote.body.repos).toEqual([expect.objectContaining({ mountId, gitToken: context.repos[0].gitToken, writePaths: ['src/server'] })]);
    // One from before, which wouldn't hold it, never takes a helper's tokens.
    const before = await internal('GET', `/internal/runs/${server.run.id}/github/remote`);
    expect(before.status).toBe(200);
    expect(before.body.repos).toEqual([]);
    // A run that isn't a helper is listed as it always was.
    expect((await internal('GET', `/internal/runs/${lead}/github/remote?scopes=1`)).status).toBe(404);
  });

  it("checks a server helper's asking push by the files the proxy saw in its own commits, refusing outside its scope with no card", async () => {
    const server = helpers[3]!;
    const card = { repo: 'acme/app', branch: serverBranch, baseBranch: LEAD_BRANCH, commitCount: 1, files: ['src/server/checks.ts'], fileCount: 1 };
    const ask = (body: Json) =>
      internal('POST', `/internal/runs/${server.run.id}/github/push-approval`, {
        title: `Push 1 commit to ${serverBranch}`,
        details: `OpenCode wants to push 1 commit to acme/app on GitHub, on the branch ${serverBranch}.`,
        input: card,
        ...body,
      });
    const outside = (files: string) => `it changes files outside this helper's scope: ${files} (it may change only src/server). Say what else needs changing in your summary`;
    // Outside its scope: refused at once, as Otterflo's own refusal in the proxy's words, never a person's no.
    expect(await ask({ pushedFiles: ['src/server/checks.ts', 'src/app.ts'], pushedFileCount: 2 })).toEqual({
      status: 200,
      body: { decision: 'deny', message: outside('src/app.ts'), expired: false, refused: 'scope' },
    });
    // Paths the rule never reads as inside: nothing is resolved or decoded.
    for (const file of ['src/server/../app.ts', 'src%2Fserver/checks.ts', 'src/server/%2e%2e/app.ts', 'src\\server\\checks.ts']) {
      expect((await ask({ pushedFiles: [file] })).body, file).toEqual({ decision: 'deny', message: outside(file), expired: false, refused: 'scope' });
    }
    // Without the proxy's list, or with fewer files than the push changes, it can't be checked: refused.
    expect((await ask({})).body).toMatchObject({ decision: 'deny', refused: 'scope', message: expect.stringContaining("the files it changes weren't sent with it") });
    expect((await ask({ pushedFiles: ['src/server/checks.ts'], pushedFileCount: 20_001 })).body).toMatchObject({
      decision: 'deny',
      refused: 'scope',
      message: expect.stringContaining('it changes 20001 files, more than Otterflo can check'),
    });
    expect(await pendingCards(server.run.id)).toEqual([]);

    // A merge of its base brought README.md into the branch's diff, which its card shows; the push's own
    // commits change only its scope, so its person is asked, as for any server run's push.
    const merged = { ...card, commitCount: 2, files: ['README.md', 'src/server/checks.ts'], fileCount: 2 };
    const asked = ask({ input: merged, pushedFiles: ['./src/Server/checks.ts'], pushedFileCount: 1 });
    const first = await eventually(async () => (await pendingCards(server.run.id))[0]);
    expect(first).toMatchObject({ title: `Push 1 commit to ${serverBranch}`, input: merged });
    // The card keeps the diff for its person, not the proxy's list.
    expect(first.input.pushedFiles).toBeUndefined();
    await alex.agent.post(`/v1/approvals/${first.id}`).send({ decision: 'allow_once' }).expect(200);
    expect(await asked).toEqual({ status: 200, body: { decision: 'allow_once', message: null, expired: false } });

    // A person's own no stays theirs: no `refused`, and their words.
    const again = ask({ pushedFiles: ['src/server/checks.ts'], pushedFileCount: 1 });
    const second = await eventually(async () => (await pendingCards(server.run.id))[0]);
    await alex.agent.post(`/v1/approvals/${second.id}`).send({ decision: 'deny', message: 'Not yet: wait for the copy.' }).expect(200);
    expect(await again).toEqual({ status: 200, body: { decision: 'deny', message: 'Not yet: wait for the copy.', expired: false } });
  });

  it("lists the helpers in the lead's pull request, and its merge moves their tasks in In review to Done", async () => {
    await emit(helpers[3]!.run.id, 'run.finished', { status: 'finished', summary: 'Checked.', usage: ZERO, changedFiles: [] });
    await finish(lead, 'Rebuilt the pricing page with the table merged in.');
    const pull = await eventually(async () => fake.pulls.find((one) => one.headRef === LEAD_BRANCH));
    expect(pull).toMatchObject({ baseRef: 'main', title: 'ENG-1 Rebuild the pricing page' });
    expect(pull.body).toContain(['Subagents OpenCode started for this task:', '- ENG-2 Pricing table component: OpenCode on otterflo/ENG-2-pricing-table-component'].join('\n'));
    // Only the helpers with a branch in its repo: ENG-3 changed nothing there; ENG-4 opened its own.
    expect(pull.body).not.toContain('ENG-3');
    expect(pull.body).not.toContain('ENG-4');
    expect(pull.body).toContain('Opened by Otterflo for Alex Morgan.');

    expect((await task('ENG-3')).status).toBe('in_review');
    await webhook('pull_request', {
      action: 'closed',
      pull_request: {
        number: pull.number,
        html_url: pull.url,
        title: pull.title,
        state: 'closed',
        merged: true,
        merged_at: '2026-12-06T12:00:00Z',
        draft: false,
        head: { ref: LEAD_BRANCH, sha: 'e'.repeat(40) },
        base: { ref: 'main' },
      },
    }).expect(200);
    await eventually(async () => ((await task('ENG-1')).status === 'done' ? true : undefined), 15_000);
    await eventually(async () => ((await task('ENG-2')).status === 'done' ? true : undefined), 15_000);
    // ENG-3 had no branch there, and ENG-4's pull request is its own: they stay as they are.
    expect((await task('ENG-3')).status).toBe('in_review');
    expect((await task('ENG-4')).status).toBe('in_review');
  });

  it("gives a helper on its person's Mac no repos, while its lead there gets them for the person's own git", async () => {
    await t.redis.hset('otterflo:agents:available', 'claude-code|runner-1', String(Date.now() + 600_000));
    const mac = (await alex.agent.post(`/v1/workspaces/${ws}/runners/mine`).send({ name: "Alex's MacBook Pro" }).expect(201)).body as { id: string; token: string };
    // Claude Code signed in on Alex's plan, as the app reports it.
    const heartbeat = await call(mac.token, 'POST', '/v1/runner/heartbeat', {
      version: '0.0.1',
      agents: ['claude-code'],
      models: [],
      sandbox: false,
      sources: [],
      runs: [],
      accounts: { 'claude-code': { version: '2.1.323', plan: 'Max', email: 'alex@acme.example', method: 'claude.ai' } },
    });
    expect(heartbeat.status).toBe(200);
    await alex.agent.put(`/v1/workspaces/${ws}/run-order/mine`).send({ order: [{ where: `mac:${mac.id}` }, { where: 'cloud' }], helpersOnMyPlan: true }).expect(200);
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Tidy the pricing page' }).expect(201)).body.id as string;
    const macLead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'claude-code', where: `mac:${mac.id}` }).expect(201)).body.id as string;
    const started = await swarms.start(await callerOf(macLead, { by: alex.userId }), {
      helpers: [{ title: 'Tidy the table', instructions: 'Tidy it.', scope: { write: [`${REPO_PATH}/src/pricing`] } }],
    });
    const helper = started.started[0];
    expect(helper.where).toMatchObject({ where: `mac:${mac.id}` });

    // The lead works in the person's own clone, with no proxy address or token.
    const leadClaim = await call(mac.token, 'POST', `/v1/runner/runs/${macLead}/claim`);
    expect(leadClaim.status).toBe(200);
    expect((await call(leadClaim.body.lease, 'GET', `/v1/runner/runs/${macLead}/context`)).body.repos).toEqual([
      expect.objectContaining({ mountId, repo: 'acme/app', gitProxyUrl: null, gitToken: null }),
    ]);
    // Its helper gets none: the person's own git can't hold it to its scope.
    const helperClaim = await call(mac.token, 'POST', `/v1/runner/runs/${helper.run.id}/claim`);
    expect(helperClaim.status).toBe(200);
    expect((await call(helperClaim.body.lease, 'GET', `/v1/runner/runs/${helper.run.id}/context`)).body.repos).toEqual([]);
  });
});
