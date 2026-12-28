// Secrets end to end (contracts/secrets.md), with the test playing the runner: it reads runs'
// contexts, asks for secrets' values over /internal, and sends a chat run's use_secret card.
// Masking happens in the runner (apps/runner/src/secrets.rs): its own tests cover it.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const AVAILABLE = 'otterflo:agents:available';
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const STRIPE_TEST = 'sk_test_51AcmeWorkspaceWide000000';
const STRIPE_WEB = 'sk_live_51AcmeOnlyForTheWebRepo111';
const SENDGRID = 'SG.acme-example-sendgrid-key-2222';
const SLACK = 'https://hooks.acme.example/services/T000/B000/abc123';

describe('secrets (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let dana: Person;
  let ws: string;
  let development: { id: string; rootId: string };
  let marketing: { id: string; rootId: string };
  let webMount: string;

  const path = () => `/v1/workspaces/${ws}/secrets`;
  const emit = (runId: string, type: string, data: Json = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const values = async (runId: string, refs: string[], token = AGENTS_TOKEN) => {
    const res = await fetch(`${t.url}/internal/runs/${runId}/secrets`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs }),
    });
    return { status: res.status, body: (await res.json()) as Json, cache: res.headers.get('cache-control') };
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  };
  const reportOpencode = async () => {
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset(AVAILABLE, field, String(Date.now() + 600_000));
  };
  const add = (body: Json, who: Person = alex) => who.agent.post(path()).send(body);

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    dana = await t.signUp('Dana Brooks');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member'), ($1, $3, 'admin')`, [ws, sam.userId, dana.userId]);
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
    development = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Development', color: 'indigo' }).expect(201)).body;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    // A repo mounted at /Development/web, as the GitHub module would mount it.
    webMount = randomUUID();
    await t.db.query(
      `INSERT INTO repo_mounts (id, workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id)
       VALUES ($1, $2, $3, 'web', 'acme/web', '1001', 'main', '42')`,
      [webMount, ws, development.id],
    );
    await reportOpencode();
  });
  afterAll(async () => {
    // The runner it pretended to have reports nothing once the suite ends (the hash outlives it).
    await t?.redis.hdel(AVAILABLE, 'sandbox:docker|runner-1', 'opencode|runner-1');
    await t?.close();
  });

  let stripeWide: Json;
  let stripeWeb: Json;
  let sendgrid: Json;
  let slack: Json;
  let routineId: string;

  it('adds secrets for owners and admins, and lists them to members without values', async () => {
    const created = await add({ name: 'STRIPE_SECRET_KEY', value: `${STRIPE_TEST}\n`, scope: { kind: 'workspace' }, uses: ['tasks_that_change_it'] }).expect(201);
    stripeWide = created.body;
    expect(stripeWide).toEqual({
      id: expect.any(String),
      workspaceId: ws,
      name: 'STRIPE_SECRET_KEY',
      scope: { kind: 'workspace', path: null },
      uses: ['tasks_that_change_it'],
      routines: null,
      createdBy: { userId: alex.userId, name: 'Alex Morgan' },
      updatedBy: { userId: alex.userId, name: 'Alex Morgan' },
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      lastUsedAt: null,
    });
    stripeWeb = (
      await add({ name: 'STRIPE_SECRET_KEY', value: STRIPE_WEB, scope: { kind: 'repo', mountId: webMount }, uses: ['fixing_failed_checks', 'tasks_that_change_it'] }).expect(201)
    ).body;
    expect(stripeWeb.scope).toEqual({ kind: 'repo', path: '/Development/web', teamId: development.id, mountId: webMount, repo: 'acme/web' });
    expect(stripeWeb.uses).toEqual(['tasks_that_change_it', 'fixing_failed_checks']);
    // An admin adds one too.
    sendgrid = (await add({ name: 'SENDGRID_API_KEY', value: SENDGRID, scope: { kind: 'folder', path: '/development' }, uses: ['tasks_that_change_it', 'chats'] }, dana).expect(201)).body;
    expect(sendgrid.scope).toEqual({ kind: 'folder', path: '/Development', teamId: development.id });
    slack = (await add({ name: 'SLACK_WEBHOOK_URL', value: SLACK, scope: { kind: 'folder', path: '/Marketing' }, uses: ['chats'] }).expect(201)).body;

    // Members list them; nobody ever gets a value back.
    const listed = (await sam.agent.get(path()).expect(200)).body as Json[];
    expect(listed.map((secret) => [secret.name, secret.scope.path])).toEqual([
      ['SENDGRID_API_KEY', '/Development'],
      ['SLACK_WEBHOOK_URL', '/Marketing'],
      ['STRIPE_SECRET_KEY', null],
      ['STRIPE_SECRET_KEY', '/Development/web'],
    ]);
    const sent = JSON.stringify(listed);
    for (const value of [STRIPE_TEST, STRIPE_WEB, SENDGRID, SLACK]) expect(sent).not.toContain(value);
    expect(listed.every((secret) => !('value' in secret) && !('valueSealed' in secret))).toBe(true);
    // At rest the value is sealed.
    const { rows } = await t.db.query(`SELECT value_sealed FROM secrets WHERE workspace_id = $1`, [ws]);
    for (const row of rows) for (const value of [STRIPE_TEST, STRIPE_WEB, SENDGRID, SLACK]) expect(row.value_sealed).not.toContain(value);
  });

  it('refuses members, bad names, values and scopes, and a name set for that scope already', async () => {
    const ok = { name: 'ORDERS_DB_URL', value: 'postgres://orders:pw@db.acme.example/orders', scope: { kind: 'workspace' }, uses: ['routines'] };
    expect((await add(ok, sam).expect(403)).body.error.code).toBe('forbidden');
    await sam.agent.patch(`${path()}/${slack.id}`).send({ uses: ['chats'] }).expect(403);
    await sam.agent.delete(`${path()}/${slack.id}`).expect(403);
    await sam.agent.get(`${path()}/${slack.id}/uses`).expect(403);
    expect((await add({ ...ok, name: 'orders-db' }).expect(400)).body.error.message).toMatch(/environment variable/);
    expect((await add({ ...ok, name: 'OPENAI_API_KEY' }).expect(400)).body.error.message).toMatch(/OPENAI_/);
    expect((await add({ ...ok, value: 'short' }).expect(400)).body.error.message).toMatch(/at least 8/);
    expect((await add({ ...ok, uses: [] }).expect(400)).body.error.code).toBe('invalid');
    expect((await add({ ...ok, uses: ['everything'] }).expect(400)).body.error.code).toBe('invalid');
    expect((await add({ ...ok, scope: { kind: 'folder', path: '/Finance' } }).expect(400)).body.error.message).toBe("Finance isn't a team folder in this workspace.");
    expect((await add({ ...ok, scope: { kind: 'repo', mountId: randomUUID() } }).expect(400)).body.error.message).toMatch(/isn't mounted/);
    expect((await add({ ...ok, routineIds: [randomUUID()] }).expect(400)).body.error.message).toMatch(/routines isn't in this workspace/);
    const taken = await add({ ...ok, name: 'SENDGRID_API_KEY', scope: { kind: 'folder', path: '/Development' } }).expect(409);
    expect(taken.body.error).toMatchObject({ code: 'conflict', message: 'SENDGRID_API_KEY is already set for /Development.' });
    // Another workspace's secrets are not found; someone outside the workspace finds nothing.
    await alex.agent.patch(`${path()}/${randomUUID()}`).send({ uses: ['chats'] }).expect(404);
    const outsider = await t.signUp('Riley Hayes');
    await outsider.agent.get(path()).expect(404);
  });

  it('replaces a value, changes where it works and which runs use it, and deletes', async () => {
    const before = await t.db.query(`SELECT value_sealed FROM secrets WHERE id = $1`, [slack.id]);
    const changed = (await dana.agent.patch(`${path()}/${slack.id}`).send({ value: `${SLACK}/v2` }).expect(200)).body;
    expect(changed.updatedBy).toEqual({ userId: dana.userId, name: 'Dana Brooks' });
    expect(new Date(changed.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(slack.updatedAt).getTime());
    expect((await t.db.query(`SELECT value_sealed FROM secrets WHERE id = $1`, [slack.id])).rows[0].value_sealed).not.toBe(before.rows[0].value_sealed);
    // Change where it works: still Marketing, under a folder; then back.
    const moved = (await alex.agent.patch(`${path()}/${slack.id}`).send({ scope: { kind: 'folder', path: '/Marketing/Launch' } }).expect(200)).body;
    expect(moved.scope).toEqual({ kind: 'folder', path: '/Marketing/Launch', teamId: marketing.id });
    // Scope or uses changes keep who saved the value.
    expect(moved.updatedBy).toEqual({ userId: dana.userId, name: 'Dana Brooks' });
    await alex.agent.patch(`${path()}/${slack.id}`).send({ scope: { kind: 'folder', path: '/Marketing' } }).expect(200);

    // A routine to narrow `routines` to.
    const routine = await t.db.query(
      `INSERT INTO routines (workspace_id, name, team_id, owner_id, agent, mode, budget, instruction, action, triggers, max_runs_per_day)
       VALUES ($1, 'Nightly import', $2, $3, '{"id":"opencode"}', 'ask_before_changes', '{"maxCostCents":100,"maxMinutes":10}', 'Import the orders.', '{"kind":"chat"}', '[]', 10)
       RETURNING id`,
      [ws, development.id, alex.userId],
    );
    routineId = routine.rows[0].id as string;
    const narrowed = (await alex.agent.patch(`${path()}/${slack.id}`).send({ uses: ['routines', 'chats'], routineIds: [routineId] }).expect(200)).body;
    expect(narrowed).toMatchObject({ uses: ['routines', 'chats'], routines: [{ id: routineId, name: 'Nightly import' }] });
    // Every routine again, then no routines: routineIds go with them.
    expect((await alex.agent.patch(`${path()}/${slack.id}`).send({ routineIds: null }).expect(200)).body.routines).toBeNull();
    expect((await alex.agent.patch(`${path()}/${slack.id}`).send({ uses: ['chats'] }).expect(200)).body).toMatchObject({ uses: ['chats'], routines: null });

    // Rename onto a name taken in that scope: 409.
    const spare = (await add({ name: 'SPARE_KEY', value: 'spare-value-0000', scope: { kind: 'folder', path: '/Development' }, uses: ['chats'] }).expect(201)).body;
    await alex.agent.patch(`${path()}/${spare.id}`).send({ name: 'SENDGRID_API_KEY' }).expect(409);
    await alex.agent.delete(`${path()}/${spare.id}`).expect(204);
    await alex.agent.delete(`${path()}/${spare.id}`).expect(404);
    expect((await alex.agent.get(path()).expect(200)).body.some((secret: Json) => secret.id === spare.id)).toBe(false);
  });

  it('gives a task run its secrets by reference, then their values, and records the use', async () => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: development.id, title: 'Add CSV export to orders' }).expect(201)).body.id as string;
    const started = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body;
    const context = await contextOf(started.id);
    // The repo's key beats the workspace's (narrowest scope); the folder's SendGrid key applies; Slack is for chats.
    expect(context.secrets).toEqual([
      { name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, ask: false, scope: '/Development' },
      { name: 'STRIPE_SECRET_KEY', valueRef: stripeWeb.id, ask: false, scope: '/Development/web' },
    ]);
    // The context holds no value.
    const raw = JSON.stringify(context);
    for (const value of [STRIPE_TEST, STRIPE_WEB, SENDGRID, SLACK]) expect(raw).not.toContain(value);

    // Only the runner asks, with the service token.
    expect((await values(started.id, [stripeWeb.id], 'not-the-token')).status).toBe(401);
    const answer = await values(started.id, [sendgrid.id, stripeWeb.id, stripeWide.id, slack.id]);
    expect(answer.status).toBe(200);
    expect(answer.cache).toBe('no-store');
    expect(answer.body).toEqual({
      secrets: [
        { name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, value: SENDGRID },
        { name: 'STRIPE_SECRET_KEY', valueRef: stripeWeb.id, value: STRIPE_WEB },
      ],
      // Refs the context didn't give the run are refused.
      refused: [
        { name: 'STRIPE_SECRET_KEY', valueRef: stripeWide.id, reason: 'not_allowed' },
        { name: 'SLACK_WEBHOOK_URL', valueRef: slack.id, reason: 'not_allowed' },
      ],
    });

    // The audit trail and lastUsedAt.
    const uses = (await alex.agent.get(`${path()}/${stripeWeb.id}/uses`).expect(200)).body;
    expect(uses).toEqual([
      {
        runId: started.id,
        kind: 'task',
        use: 'tasks_that_change_it',
        agent: { id: 'opencode', name: 'OpenCode' },
        startedBy: { userId: alex.userId, name: 'Alex Morgan' },
        chatId: null,
        taskId,
        routineId: null,
        approvalId: null,
        usedAt: expect.any(String),
      },
    ]);
    const listed = (await alex.agent.get(path()).expect(200)).body as Json[];
    expect(listed.find((secret) => secret.id === stripeWeb.id)!.lastUsedAt).toEqual(expect.any(String));
    expect(listed.find((secret) => secret.id === stripeWide.id)!.lastUsedAt).toBeNull();

    // A secret whose uses no longer cover the run is refused, as the context would now say.
    await alex.agent.patch(`${path()}/${sendgrid.id}`).send({ uses: ['chats'] }).expect(200);
    expect((await values(started.id, [sendgrid.id])).body.refused).toEqual([{ name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, reason: 'not_allowed' }]);
    await alex.agent.patch(`${path()}/${sendgrid.id}`).send({ uses: ['tasks_that_change_it', 'chats'] }).expect(200);

    // Once the run ended it gets nothing; unknown runs are not found.
    await finish(started.id);
    expect((await values(started.id, [stripeWeb.id])).status).toBe(409);
    expect((await values(randomUUID(), [stripeWeb.id])).status).toBe(404);
  });

  it('gives the built-in agent none, and a task run in another team folder only the workspace’s', async () => {
    const builtIn = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: development.id, title: 'Summarize the export' }).expect(201)).body.id as string;
    const otterflo = (await alex.agent.post(`/v1/tasks/${builtIn}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body;
    expect((await contextOf(otterflo.id)).secrets).toEqual([]);
    await finish(otterflo.id);

    const launch = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Plan the launch' }).expect(201)).body.id as string;
    const coding = (await alex.agent.post(`/v1/tasks/${launch}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body;
    expect((await contextOf(coding.id)).secrets).toEqual([{ name: 'STRIPE_SECRET_KEY', valueRef: stripeWide.id, ask: false, scope: null }]);
    await finish(coding.id);
  });

  it("asks in a chat: a use_secret card per secret, and the value only once its person allowed it", async () => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const send = async (content: string) =>
      (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'opencode' } }).expect(201)).body.runId as string;
    const runId = await send('Post the launch note to Slack.');
    const context = await contextOf(runId);
    // Alex (the owner) opens Marketing and Development: chats ask for each secret picked for chats.
    expect(context.secrets).toEqual([
      { name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, ask: true, scope: '/Development' },
      { name: 'SLACK_WEBHOOK_URL', valueRef: slack.id, ask: true, scope: '/Marketing' },
    ]);
    // With no rule stored, runs' rules don't list use_secret: nothing in the sandbox reads it.
    expect(context.rules.use_secret).toBeUndefined();
    // Without a card, nothing.
    expect((await values(runId, [slack.id])).body).toEqual({ secrets: [], refused: [{ name: 'SLACK_WEBHOOK_URL', valueRef: slack.id, reason: 'not_approved' }] });

    // The runner's cards: one allowed, one denied.
    await emit(runId, 'run.started', {});
    const card = async (name: string, scope: string) => {
      const id = randomUUID();
      await emit(runId, 'approval.requested', {
        approval: {
          id,
          tool: 'use_secret',
          title: `Use ${name} in this chat?`,
          details: `OpenCode would get ${name} as an environment variable in its sandbox for this run. Nobody sees its value.`,
          input: { name, scope },
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
      });
      await eventually(async () => ((await t.db.query(`SELECT 1 FROM approvals WHERE id = $1`, [id])).rowCount ? true : undefined));
      return id;
    };
    const slackCard = await card('SLACK_WEBHOOK_URL', '/Marketing');
    const pending = (await alex.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200)).body as Json[];
    expect(pending.find((approval) => approval.id === slackCard)).toMatchObject({ tool: 'use_secret', title: 'Use SLACK_WEBHOOK_URL in this chat?', status: 'pending' });
    // Always allow counts as Allow once: no rule is saved, so the next run asks again.
    await alex.agent.post(`/v1/approvals/${slackCard}`).send({ decision: 'always_allow' }).expect(200);
    const sendgridCard = await card('SENDGRID_API_KEY', '/Development');
    await alex.agent.post(`/v1/approvals/${sendgridCard}`).send({ decision: 'deny', message: 'Not in this chat.' }).expect(200);

    const answer = await values(runId, [slack.id, sendgrid.id]);
    expect(answer.body).toEqual({
      secrets: [{ name: 'SLACK_WEBHOOK_URL', valueRef: slack.id, value: SLACK + '/v2' }],
      refused: [{ name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, reason: 'not_approved' }],
    });
    const uses = (await alex.agent.get(`${path()}/${slack.id}/uses`).expect(200)).body as Json[];
    expect(uses[0]).toMatchObject({ runId, kind: 'chat', use: 'chats', chatId, approvalId: slackCard });
    // Another admin sees that a chat run of Alex's got it, and not which chat: only a chat's readers open it.
    const trail = async () => ((await dana.agent.get(`${path()}/${slack.id}/uses`).expect(200)).body as Json[])[0];
    expect(await trail()).toEqual({ ...uses[0], chatId: null });
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: dana.userId, access: 'view' }] }).expect(200);
    expect(await trail()).toEqual(uses[0]);
    await alex.agent.delete(`/v1/chats/${chatId}/members/${dana.userId}`).expect(204);
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body;
    expect(rules.personal.some((rule: Json) => rule.tool === 'use_secret')).toBe(false);
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Posted.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));

    // The next message asks again: the card of the last run doesn't carry over.
    const next = await send('And to the team channel.');
    expect((await contextOf(next)).secrets.map((secret: Json) => secret.ask)).toEqual([true, true]);
    expect((await values(next, [slack.id])).body.refused).toEqual([{ name: 'SLACK_WEBHOOK_URL', valueRef: slack.id, reason: 'not_approved' }]);
    await finish(next);
  });

  it('keeps use_secret at Ask or Off: Off means no secrets and no cards in chats', async () => {
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body;
    expect(rules.tools.find((tool: Json) => tool.tool === 'use_secret')).toMatchObject({
      title: 'Use a secret in a chat',
      group: { id: 'secrets', title: 'Use secrets' },
      default: 'ask',
      takes: ['ask', 'off'],
    });
    expect((await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'use_secret', rule: 'allowed' }).expect(400)).body.error.message).toMatch(/Ask or Off/);
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'use_secret', rule: 'off' }).expect(200);
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Post it.', agent: { id: 'opencode' } }).expect(201)).body.runId as string;
    const context = await contextOf(runId);
    expect(context.secrets).toEqual([]);
    // Runs' rules carry it only as stored: the API applies it to the context's secrets.
    expect(context.rules.use_secret).toBe('off');
    await finish(runId);
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/use_secret`).expect(204);
  });

  it('gives a member’s chat only the secrets of folders they can open', async () => {
    // Sam is a plain member: in no team but General.
    const chatId = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'opencode' } }).expect(201)).body.runId as string;
    expect((await contextOf(runId)).secrets).toEqual([]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    const again = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Again', agent: { id: 'opencode' } }).expect(409));
    expect(again.body.error.code).toBe('conflict');
    await finish(runId);
    const next = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Again', agent: { id: 'opencode' } }).expect(201)).body.runId as string;
    expect((await contextOf(next)).secrets.map((secret: Json) => secret.name)).toEqual(['SLACK_WEBHOOK_URL']);
    await finish(next);
  });

  it("counts a routine's run as a routine's, and a run for a failed check as fixing it", async () => {
    const orders = (await add({ name: 'ORDERS_DB_URL', value: 'postgres://orders:pw@db.acme.example/orders', scope: { kind: 'folder', path: '/Development' }, uses: ['routines'], routineIds: [routineId] }).expect(201)).body;
    /** A task run, made a routine's (and its firing's, when GitHub said a check failed). */
    const routineRun = async (event: string | null) => {
      const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: development.id, title: 'Import the orders' }).expect(201)).body.id as string;
      const started = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body;
      const firing = await t.db.query(
        `INSERT INTO routine_firings (routine_id, workspace_id, trigger_kind, received_at, github) VALUES ($1, $2, $3, now(), $4) RETURNING id`,
        [routineId, ws, event ? 'github' : 'manual', event ? JSON.stringify({ event, repo: 'acme/web', taskId }) : null],
      );
      await t.db.query(`UPDATE runs SET routine_id = $1, firing_id = $2 WHERE id = $3`, [routineId, firing.rows[0].id, started.id]);
      return started.id as string;
    };
    const nightly = await routineRun(null);
    expect((await contextOf(nightly)).secrets.map((secret: Json) => secret.name)).toEqual(['ORDERS_DB_URL']);
    await finish(nightly);
    const fix = await routineRun('check.failed');
    // Fixing a failed check: the repo's Stripe key (Tasks and Fixing a failed check), not the routines' database.
    expect((await contextOf(fix)).secrets).toEqual([{ name: 'STRIPE_SECRET_KEY', valueRef: stripeWeb.id, ask: false, scope: '/Development/web' }]);
    expect((await values(fix, [stripeWeb.id, orders.id])).body.refused).toEqual([{ name: 'ORDERS_DB_URL', valueRef: orders.id, reason: 'not_allowed' }]);
    const uses = (await alex.agent.get(`${path()}/${stripeWeb.id}/uses`).expect(200)).body as Json[];
    expect(uses[0]).toMatchObject({ runId: fix, use: 'fixing_failed_checks', routineId });
    await finish(fix);
    await alex.agent.delete(`${path()}/${orders.id}`).expect(204);
  });

  it('keeps the audit trail when a secret is deleted, and goes with nothing else', async () => {
    await alex.agent.delete(`${path()}/${slack.id}`).expect(204);
    const uses = (await alex.agent.get(`${path()}/${slack.id}/uses`).expect(200)).body as Json[];
    expect(uses.length).toBeGreaterThanOrEqual(1);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM secret_uses WHERE secret_id = $1`, [slack.id])).rows[0].n).toBe(uses.length);
  });

  it('applies a repo’s secret to nothing once the repo is unmounted', async () => {
    await t.db.query(`DELETE FROM repo_mounts WHERE id = $1`, [webMount]);
    const listed = (await alex.agent.get(path()).expect(200)).body as Json[];
    expect(listed.find((secret) => secret.id === stripeWeb.id)!.scope).toEqual({ kind: 'repo', path: null, teamId: development.id, mountId: webMount, repo: 'acme/web' });
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: development.id, title: 'Fix the totals' }).expect(201)).body.id as string;
    const started = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body;
    // The workspace's Stripe key now applies, beside the folder's SendGrid key.
    expect((await contextOf(started.id)).secrets).toEqual([
      { name: 'SENDGRID_API_KEY', valueRef: sendgrid.id, ask: false, scope: '/Development' },
      { name: 'STRIPE_SECRET_KEY', valueRef: stripeWide.id, ask: false, scope: null },
    ]);
    await finish(started.id);
  });
});
