// Repos and secrets on a server (contracts/run-locations.md, "Repos on a server", "Secrets on a
// server"): a team server's task run gets its repos through the deployment's own git proxy at its
// public address, the proxy takes its tokens while a lease holds the run and holds its pushes for the
// same card; the run gets the workspace's secrets as `secretsOnServers` allows, and its events are
// masked again with the values it got. The runner is played over HTTP; GitHub is the fake provider.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '20';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

// Its own installation: an installation links to one workspace, in the whole e2e database.
const INSTALLATION = String(700_000 + Math.floor(Math.random() * 100_000));
const PUBLIC_PROXY = 'https://git.acme.example';
const LOCAL_MODEL = { provider: 'openai-compatible', id: 'local-model' };
const STRIPE = 'rk_live_51AcmeExample0123456789';

describe('repos and secrets on a server (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let engineering: { id: string; rootId: string };
  let runner: { id: string; token: string };

  const call = async (bearer: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const heartbeat = (token: string) =>
    call(token, 'POST', '/v1/runner/heartbeat', { version: '0.4.0', agents: ['opencode'], models: ['openai-compatible'], sandbox: true, sources: [], runs: [] });

  /** A task run in Engineering, sent to the team server, claimed: its id and lease. */
  async function claimedRun(title: string): Promise<{ runId: string; lease: string; taskId: string }> {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
    const runId = (
      await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'opencode', model: LOCAL_MODEL, where: `runner:${runner.id}` }).expect(201)
    ).body.id as string;
    const claimed = await call(runner.token, 'POST', `/v1/runner/runs/${runId}/claim`);
    expect(claimed.status).toBe(200);
    return { runId, lease: claimed.body.lease as string, taskId };
  }

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', GIT_PROXY_PUBLIC_URL: PUBLIC_PROXY } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/app', { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/app', path: '/Engineering/app' }).expect(201);
    await alex.agent.post(`/v1/workspaces/${ws}/secrets`).send({ name: 'STRIPE_SECRET_KEY', value: STRIPE, uses: ['tasks_that_change_it'], scope: { kind: 'workspace' } }).expect(201);
    runner = (await alex.agent.post(`/v1/workspaces/${ws}/runners`).send({ name: 'build-box' }).expect(201)).body;
    expect((await heartbeat(runner.token)).status).toBe(200);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("gives a team server's task run its repos through the deployment's public git proxy, never a GitHub credential", async () => {
    const { runId, lease, taskId } = await claimedRun('Fix the login page');
    const context = await call(lease, 'GET', `/v1/runner/runs/${runId}/context`);
    expect(context.status).toBe(200);
    expect(context.body.repos).toEqual([
      expect.objectContaining({
        repo: 'acme/app',
        path: '/Engineering/app',
        branch: expect.stringMatching(new RegExp(`^otterflo/${taskId}-`)),
        branchMade: false,
        gitProxyUrl: `${PUBLIC_PROXY}/acme/app.git`,
        gitToken: expect.stringMatching(/^ofg_/),
      }),
    ]);
    expect(JSON.stringify(context.body)).not.toMatch(/ghs_|x-access-token|authorization/i);

    // The deployment's git proxy takes the run's tokens while a lease of its runner holds it.
    const remote = await fetch(`${t.url}/internal/runs/${runId}/github/remote`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
    expect(remote.status).toBe(200);
    const taken = (await remote.json()) as Json;
    expect(taken).toMatchObject({ runId, runnerId: runner.id, workspaceId: ws, agent: { name: 'OpenCode' }, person: { userId: alex.userId, name: 'Alex Morgan' }, gitPush: 'allowed', gitForcePush: 'ask' });
    expect(taken.repos[0].gitToken).toBe(context.body.repos[0].gitToken);
    expect((await fetch(`${t.url}/internal/runs/${runId}/github/remote`, { headers: { authorization: `Bearer ${lease}` } })).status).toBe(401);
    expect((await fetch(`${t.url}/internal/runs/${randomUUID()}/github/remote`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).status).toBe(404);
  });

  it("holds a server run's push for the same git_push card, answered by its person", async () => {
    const { runId, taskId } = await claimedRun('Ship the fix');
    const branch = `otterflo/${taskId}-ship-the-fix`;
    const rows = async () => (await t.db.query(`SELECT branch, last_run_id FROM github_task_branches WHERE workspace_id = $1 AND task_id = $2`, [ws, taskId])).rows as Json[];
    expect(await rows()).toEqual([]);
    const ask = (input: Json) =>
      fetch(`${t.url}/internal/runs/${runId}/github/push-approval`, {
        method: 'POST',
        headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          title: `Push 1 commit to ${input.branch}`,
          details: `OpenCode wants to push 1 commit to acme/app on GitHub, on the branch ${input.branch}.`,
          input,
        }),
      });
    // A branch that isn't the task's is refused before any card.
    expect((await ask({ repo: 'acme/app', branch: 'feature/ship', commitCount: 1 })).status).toBe(400);
    const asked = ask({ repo: 'acme/app', branch, commitCount: 1 });
    const card = await eventually(async () =>
      ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === runId && one.tool === 'git_push'),
    );
    expect(card).toMatchObject({ title: `Push 1 commit to ${branch}`, input: { repo: 'acme/app', commitCount: 1 } });
    // The runner never said it made the branch: the push made it the task's.
    expect(await rows()).toEqual([{ branch, last_run_id: runId }]);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'always_allow' }).expect(200);
    const answer = await asked;
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ decision: 'always_allow', message: null, expired: false });
  });

  it('sends secrets to team servers by default, never to any server with none, and masks the run events again', async () => {
    expect((await alex.agent.get(`/v1/workspaces/${ws}/secret-settings`).expect(200)).body).toEqual({ secretsOnServers: 'team' });
    const { runId, lease } = await claimedRun('Charge the card');
    const context = await call(lease, 'GET', `/v1/runner/runs/${runId}/context`);
    const ref = (context.body.secrets as Json[]).find((secret) => secret.name === 'STRIPE_SECRET_KEY')!;
    expect(ref).toMatchObject({ ask: false, scope: null });
    const given = await call(lease, 'POST', `/v1/runner/runs/${runId}/secrets`, { refs: [ref.valueRef] });
    expect(given).toEqual({ status: 200, body: { secrets: [{ name: 'STRIPE_SECRET_KEY', valueRef: ref.valueRef, value: STRIPE }], refused: [] } });
    // The internal route takes no lease, and the lease opens its own run only.
    expect((await call(lease, 'POST', `/internal/runs/${runId}/secrets`, { refs: [ref.valueRef] })).status).toBe(401);

    // A remote runner that leaks the value: the API masks it again.
    const sent = await call(lease, 'POST', `/v1/runner/runs/${runId}/events`, {
      events: [
        { seq: 1, type: 'run.started', data: {} },
        { seq: 2, type: 'message.completed', data: { text: `The key is ${STRIPE}.` } },
      ],
    });
    expect(sent.status).toBe(202);
    const stored = await eventually(async () => {
      const rows = (await t.db.query(`SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'message.completed'`, [runId])).rows;
      return rows.length ? rows : undefined;
    });
    expect(JSON.stringify(stored)).not.toContain(STRIPE);
    expect(stored[0].data.text).toBe('The key is [secret: STRIPE_SECRET_KEY].');

    // Owners only choose; with none, a server's run gets the name and why, never the value.
    const sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`, [ws, sam.userId]);
    await sam.agent.patch(`/v1/workspaces/${ws}/secret-settings`).send({ secretsOnServers: 'all' }).expect(403);
    expect((await alex.agent.patch(`/v1/workspaces/${ws}/secret-settings`).send({ secretsOnServers: 'none' }).expect(200)).body).toEqual({ secretsOnServers: 'none' });
    const next = await claimedRun('Charge again');
    const nextRef = ((await call(next.lease, 'GET', `/v1/runner/runs/${next.runId}/context`)).body.secrets as Json[]).find((secret) => secret.name === 'STRIPE_SECRET_KEY')!;
    const refused = await call(next.lease, 'POST', `/v1/runner/runs/${next.runId}/secrets`, { refs: [nextRef.valueRef] });
    expect(refused.body).toEqual({
      secrets: [],
      refused: [{ name: 'STRIPE_SECRET_KEY', valueRef: nextRef.valueRef, reason: 'not_on_servers', message: "Acme doesn't send secrets to servers" }],
    });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM "secret_uses" WHERE "run_id" = $1`, [next.runId])).rows[0].n).toBe(0);
    await alex.agent.patch(`/v1/workspaces/${ws}/secret-settings`).send({ secretsOnServers: 'team' }).expect(200);
  });

  it("gives each server run a hostname of its own where the public address has {run}", async () => {
    const { GithubRunsService } = await import('../src/github/services/github-runs.service.js');
    const service = t.app.get(GithubRunsService) as unknown as { env: Record<string, unknown> };
    const before = service.env.GIT_PROXY_PUBLIC_URL;
    service.env.GIT_PROXY_PUBLIC_URL = 'https://{run}.git.run.otterflo.example';
    try {
      const { runId, lease } = await claimedRun('One host per run');
      const context = await call(lease, 'GET', `/v1/runner/runs/${runId}/context`);
      expect(context.status).toBe(200);
      expect(context.body.repos[0].gitProxyUrl).toBe(`https://${runId}.git.run.otterflo.example/acme/app.git`);
    } finally {
      service.env.GIT_PROXY_PUBLIC_URL = before;
    }
  });

  it("runs a server's task without its repos when the git proxy has no public address, and says why once", async () => {
    const { GithubRunsService } = await import('../src/github/services/github-runs.service.js');
    const service = t.app.get(GithubRunsService) as unknown as { env: Record<string, unknown> };
    const before = service.env.GIT_PROXY_PUBLIC_URL;
    service.env.GIT_PROXY_PUBLIC_URL = undefined;
    try {
      const { runId, lease } = await claimedRun('No proxy');
      const context = await call(lease, 'GET', `/v1/runner/runs/${runId}/context`);
      expect(context.status).toBe(200);
      expect(context.body.repos).toEqual([]);
      // The agent hears why, so it can tell the person.
      expect(context.body.instruction).toContain("The GitHub repo acme/app isn't checked out in this run: build-box can't reach this Otterflo server's git proxy");
      // The person sees it in the run, once, however often the context is read (contracts/github.md, "When a run gets no repos").
      expect((await call(lease, 'GET', `/v1/runner/runs/${runId}/context`)).status).toBe(200);
      const notices = await eventually(async () => {
        const rows = (await t.db.query(`SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.notice'`, [runId])).rows as Array<{ data: Json }>;
        return rows.length ? rows : undefined;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect((await t.db.query(`SELECT 1 FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.notice'`, [runId])).rows).toHaveLength(1);
      expect(notices[0]!.data).toEqual({
        kind: 'repos',
        reason: 'git_proxy_no_public_address',
        text: "No repo checkouts in this run: build-box can't reach this Otterflo server's git proxy, which has no public address. Its operator sets GIT_PROXY_PUBLIC_URL.",
        link: 'plugins_github',
      });
    } finally {
      service.env.GIT_PROXY_PUBLIC_URL = before;
    }
  });

  it("refuses a stopped server run's push at once: nobody is asked, no card waits", async () => {
    const { runId, taskId } = await claimedRun('Stop before the push');
    await alex.agent.post(`/v1/runs/${runId}/stop`).expect(202);
    await eventually(async () => ((await t.db.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId])).rows[0]?.status === 'stopped' ? true : undefined));
    const branch = `otterflo/${taskId}-stop-before-the-push`;
    const res = await fetch(`${t.url}/internal/runs/${runId}/github/push-approval`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ title: `Push 1 commit to ${branch}`, details: 'OpenCode wants to push 1 commit.', input: { repo: 'acme/app', branch, commitCount: 1 } }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ decision: 'deny', message: 'the run stopped before anyone answered', expired: false, refused: 'stopped' });
    expect((await t.db.query(`SELECT 1 FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'git_push'`, [runId])).rows).toEqual([]);
  });
});
