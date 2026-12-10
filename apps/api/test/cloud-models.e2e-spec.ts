// Otterflo Cloud's models end to end (contracts/cloud-services.md, "Models: the model gateway";
// contracts/agent-runs.md, "Model resolution and included models"), with the fake cloud: the
// read-only Otterflo Cloud row, a run's token minted when the runner reads its context and revoked
// when the run ends, and the refusals. The test plays the runner; no model is called.
import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
const ADMIN_EMAIL = serverAdminEmail();
const KEY = 'ofck_test_models_0001abcd';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Browser = request.Agent;

describe("Otterflo Cloud's models: the row, run tokens and refusals (e2e)", () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let models: import('../src/model-providers/services/cloud-models.service.js').CloudModelsService;
  let admin: Awaited<ReturnType<typeof signUpWith>>;
  let ws: string;
  let instanceId: string;

  const contextOf = (runId: string) => fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const chatRun = async (agent: Browser, workspaceId: string, extra: Json = {}) => {
    const chat = (await agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    return agent.post(`/v1/chats/${chat}/messages`).send({ content: 'What did we sell last week?', agent: { id: 'otterflo', ...extra } });
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.started');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Answered.', usage: { inputTokens: 10, outputTokens: 5, costCents: 1 }, changedFiles: [] });
    await eventually(async () => ((await admin.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
  };
  const providers = async () => (await admin.agent.get(`/v1/workspaces/${ws}/model-providers`).expect(200)).body as Json[];

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    cloud = await cloudOf(t);
    await resetCloud(t);
    const { CloudModelsService } = await import('../src/model-providers/services/cloud-models.service.js');
    models = t.app.get(CloudModelsService);
    models.fake!.reset();
    models.forget();
    admin = await signUpWith(t, 'Jordan Bailey', ADMIN_EMAIL);
    ws = (await t.createWorkspace(admin.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await cloud?.events.stop();
    await t?.close();
  });

  it('shows no Otterflo Cloud row before the server is linked', async () => {
    expect((await providers()).some((row) => row.id === 'cloud')).toBe(false);
    expect((await admin.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body.defaultModel).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5' });
  });

  it("shows the cloud's models as one read-only row, the default, once linked with models on (W133)", async () => {
    await linkWithKey(admin, KEY);
    instanceId = cloud.fake.instanceOfKey(KEY)!.id;
    const rows = await providers();
    expect(rows).toEqual([
      {
        id: 'cloud',
        provider: 'anthropic',
        label: 'Otterflo Cloud',
        baseUrl: null,
        models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'gpt-6.2-sol', 'gpt-6-luna'],
        isDefault: true,
        hasKey: true,
        addedBy: null,
        createdAt: null,
        included: true,
        cloud: {
          models: expect.arrayContaining([
            { id: 'claude-sonnet-5-5', provider: 'anthropic', name: 'Claude Sonnet 5.5', fast: false, default: true },
            { id: 'gpt-6-luna', provider: 'openai', name: 'GPT-6 Luna', fast: true, default: false },
          ]),
          fastModel: 'claude-haiku-5-5',
          state: 'ok',
          allowance: { used: 0, limit: 5_000_000 },
        },
      },
    ]);
    await admin.agent.delete(`/v1/workspaces/${ws}/model-providers/cloud`).expect(404);
    const agents = (await admin.agent.get(`/v1/workspaces/${ws}/agents`).expect(200)).body as Json[];
    expect(agents.find((agent) => agent.id === 'otterflo')!.models.map((model: Json) => `${model.provider}/${model.id}`)).toEqual(
      expect.arrayContaining(['anthropic/claude-opus-5-5', 'openai/gpt-6.2-sol']),
    );
  });

  it("gives the run a token from the cloud and the gateway's address, never the server's key; a second read replaces it", async () => {
    const started = await chatRun(admin.agent, ws);
    expect(started.status).toBe(201);
    const runId = started.body.runId as string;
    const res = await contextOf(runId);
    expect(res.status).toBe(200);
    const context = (await res.json()) as Json;
    expect(context.model).toMatchObject({
      provider: 'anthropic',
      id: 'claude-sonnet-5-5',
      apiKey: expect.stringMatching(/^ofcm_[A-Za-z0-9]{40}$/),
      baseUrl: 'https://models.fake.invalid/anthropic',
      providerId: 'cloud',
      keyUnreadable: false,
    });
    expect(context.model.prices).toEqual(expect.arrayContaining([{ model: 'claude-sonnet-5-5', input: 2, output: 10, cachedInput: 0.1 }]));
    expect(context.fastModel).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
    expect(JSON.stringify(context)).not.toContain(KEY);

    const minted = [...models.fake!.tokens.values()].filter((token) => token.runId === runId);
    expect(minted).toEqual([
      expect.objectContaining({ instanceId, workspaceId: ws, models: ['claude-sonnet-5-5', 'claude-haiku-5-5'], maxCostCents: expect.any(Number), revoked: false, token: context.model.apiKey }),
    ]);
    // The token's limit stays out of the context: the runner keeps the run's own.
    expect(context.model).not.toHaveProperty('maxCostCents');
    const lives = Date.parse(minted[0]!.expiresAt) - Date.now();
    expect(lives).toBeGreaterThan(24 * 3_600_000);
    // The run's web rule goes with it: the gateway passes provider web tools only when it allows them.
    expect(minted[0]!.web).toBe(context.rules.webfetch === 'allowed');

    // A context read again (the runner retried): a new token, the earlier one revoked.
    const again = (await (await contextOf(runId)).json()) as Json;
    expect(again.model.apiKey).not.toBe(context.model.apiKey);
    const tokens = [...models.fake!.tokens.values()].filter((token) => token.runId === runId);
    expect(tokens.map((token) => token.revoked)).toEqual([true, false]);
    // Only its id is kept, never the token.
    const stored = (await t.db.query(`SELECT token_id, revoked_at FROM cloud_model_tokens WHERE run_id = $1`, [runId])).rows;
    expect(stored).toEqual([{ token_id: tokens[1]!.id, revoked_at: null }]);
    const anywhere = await t.db.query(`SELECT count(*)::int AS n FROM run_events e WHERE e::text LIKE $1`, [`%${again.model.apiKey}%`]);
    expect(anywhere.rows[0].n).toBe(0);

    // The run ends: its token stops at the cloud.
    await finish(runId);
    await eventually(async () => (tokens[1] && models.fake!.tokens.get(tokens[1].id)!.revoked ? true : undefined));
    expect((await t.db.query(`SELECT revoked_at FROM cloud_model_tokens WHERE run_id = $1`, [runId])).rows[0].revoked_at).not.toBeNull();
  });

  it("names the run's web rule in its token request: Allowed in Full access", async () => {
    const started = await chatRun(admin.agent, ws, {});
    const runId = started.body.runId as string;
    await t.db.query(`UPDATE runs SET mode = 'full_access' WHERE id = $1`, [runId]);
    const context = (await (await contextOf(runId)).json()) as Json;
    const token = [...models.fake!.tokens.values()].find((candidate) => candidate.runId === runId)!;
    expect(token.web).toBe(context.rules.webfetch === 'allowed');
    await finish(runId);
  });

  it("refuses an image the plan has too little left for, in the plan's words, and stops its token (contracts/model-routing.md, \"Images\")", async () => {
    // $0.10 left of the month's allowance: the cloud clamps the image's token to it, short of its worst case.
    const usage = cloud.fake.instances.get(instanceId)!.usage;
    const used = usage.allowanceUsed;
    usage.allowanceUsed = usage.allowanceLimit! - 100_000;
    try {
      const call = { id: randomUUID(), workspaceId: ws, userId: admin.userId };
      const refused = (await models.forImage(call, ['gemini-nano-banana-3', 'gemini-nano-banana-2.1'], 51.67).catch((error: unknown) => error)) as Json;
      expect(refused).toMatchObject({
        code: 'plan_limit',
        message: "There isn't enough left in this plan for an image: one could cost up to $0.52, and $0.10 is left. An owner or admin can add a Google key in Settings › Models.",
      });
      expect(refused.message).not.toMatch(/\brun\b/);
      // Its token stops at once: nothing could use it.
      const minted = [...models.fake!.tokens.values()].filter((token) => token.runId === call.id);
      expect(minted).toHaveLength(1);
      expect(minted[0]!.revoked).toBe(true);
    } finally {
      usage.allowanceUsed = used;
    }
    // With enough left, it gets its token and the gateway's Google address.
    const minted = await models.forImage({ id: randomUUID(), workspaceId: ws, userId: admin.userId }, ['gemini-nano-banana-3'], 51.67);
    expect(minted.apiKey).toMatch(/^ofcm_/);
    await models.revokeToken(minted.tokenId);
  });

  it('refuses at start while the plan’s allowance is used up, and when a token is refused, as the gateway words it', async () => {
    // The cloud said the limit is reached (usage.limit): no run starts on its models.
    const resetsAt = new Date(Date.UTC(2031, 0, 1)).toISOString();
    // Before billing (the alpha's, or no plan said): nothing to buy, so when it resets (contracts/plans-and-billing.md, "The alpha's spend guard").
    cloud.fake.emit(instanceId, 'usage.limit', null, { service: 'models', meter: 'cost_micros', state: 'reached', resetsAt, mode: 'alpha' });
    await cloud.events.pollOnce();
    const alpha = await chatRun(admin.agent, ws);
    expect(alpha.status).toBe(403);
    expect(alpha.body.error).toMatchObject({
      code: 'plan_limit',
      message: "This server's Otterflo account has used this month's included AI. It resets on Jan 1, or add your own model key in Settings › Models.",
    });
    // With billing on, the paid plans' words.
    cloud.fake.emit(instanceId, 'usage.limit', null, { service: 'models', meter: 'cost_micros', state: 'reached', resetsAt, mode: 'billing' });
    await cloud.events.pollOnce();
    const refused = await chatRun(admin.agent, ws);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'plan_limit',
      message: "This server's Otterflo account has used its included AI for this period. A server admin can add AI credit or change the plan on app.otterflo.com, or an owner or admin can add a model provider of the workspace's own.",
    });
    expect((await providers())[0].cloud.state).toBe('plan_limit');
    await t.db.query(`UPDATE cloud_links SET limits = '[]'`);
    cloud.cloud.invalidate();

    // Started before the allowance ran out: the context answers the refusal, and the runner fails the run with it.
    const started = await chatRun(admin.agent, ws);
    expect(started.status).toBe(201);
    models.fake!.setAllowanceUsedUp(instanceId, true);
    const res = await contextOf(started.body.runId);
    expect(res.status).toBe(403);
    expect(((await res.json()) as Json).error).toMatchObject({ code: 'plan_limit', message: expect.stringMatching(/^This server's Otterflo account has used this month's included AI\. It resets on [A-Z][a-z]{2} 1, or add your own model key in Settings › Models\.$/) });
    models.fake!.setAllowanceUsedUp(instanceId, false);
  });

  it("says when the cloud's models can't be reached, at start and at the context", async () => {
    const started = await chatRun(admin.agent, ws);
    expect(started.status).toBe(201);
    cloud.fake.down = true;
    try {
      const res = await contextOf(started.body.runId);
      expect(res.status).toBe(503);
      expect(((await res.json()) as Json).error.message).toBe("Otterflo Cloud's models can't be reached right now. The run stopped; start it again in a few minutes.");
    } finally {
      cloud.fake.down = false;
    }
    await t.db.query(`UPDATE cloud_links SET status = 'unreachable'`);
    cloud.cloud.invalidate();
    const refused = await chatRun(admin.agent, ws);
    expect(refused.status).toBe(503);
    expect(refused.body.error.message).toBe("Otterflo Cloud's models can't be reached right now. Start the run again in a few minutes.");
    await t.db.query(`UPDATE cloud_links SET status = 'linked'`);
    cloud.cloud.invalidate();
  });

  it('refuses a run whose token the cloud refuses because the account took the models away, then falls back as before', async () => {
    const started = await chatRun(admin.agent, ws);
    expect(started.status).toBe(201);
    // The account removed models on app.otterflo.com; this server hasn't heard yet.
    cloud.fake.instances.get(instanceId)!.services.models = { approved: false, state: 'not_approved' };
    try {
      const res = await contextOf(started.body.runId);
      expect(res.status).toBe(403);
      expect(((await res.json()) as Json).error).toMatchObject({ code: 'service_off', message: expect.stringMatching(/^Otterflo Cloud's models are off on this server/) });
      // Then it hears (instance.updated): no Otterflo Cloud row, and runs go as they did before the link.
      cloud.fake.emit(instanceId, 'instance.updated', null, { services: ['plugins', 'github', 'storage'], plan: { name: 'Team' } });
      await cloud.events.pollOnce();
      expect((await providers()).some((row) => row.id === 'cloud')).toBe(false);
      const fallback = await chatRun(admin.agent, ws);
      expect(fallback.status).toBe(201);
      expect(((await (await contextOf(fallback.body.runId)).json()) as Json).model).toMatchObject({ provider: 'anthropic', id: 'claude-sonnet-5-5', providerId: null, apiKey: null });
      // A server admin's switch works the same way.
      cloud.fake.approveServices(instanceId, ['models']);
      await cloud.events.pollOnce();
      expect((await providers()).some((row) => row.id === 'cloud')).toBe(true);
      await admin.agent.patch('/v1/server/cloud').set('Origin', WEB_ORIGIN).send({ services: { models: false } }).expect(200);
      expect((await providers()).some((row) => row.id === 'cloud')).toBe(false);
    } finally {
      cloud.fake.instances.get(instanceId)!.services.models = { approved: true, state: 'ok' };
      await admin.agent.patch('/v1/server/cloud').set('Origin', WEB_ORIGIN).send({ services: { models: true } });
      cloud.cloud.invalidate();
    }
    expect((await providers()).some((row) => row.id === 'cloud')).toBe(true);
  });

  it('is for verified addresses only', async () => {
    const agent = t.browser();
    await agent.post('/api/auth/sign-up/email').send({ name: 'Dana Brooks', email: `dana.${randomUUID().slice(0, 6)}@acme.example`, password: PASSWORD }).expect(200);
    const workspaceId = (await agent.post('/v1/workspaces').send({ name: 'Unverified' }).expect(201)).body.id as string;
    const start = await chatRun(agent, workspaceId);
    expect(start.status).toBe(403);
    expect(start.body.error).toMatchObject({ code: 'email_unverified', message: "Verify your email address to use Otterflo Cloud's models, or add your own model key in Settings." });
  });

  it('stops serving a workspace once it adds a provider of its own', async () => {
    const own = (
      await admin.agent
        .post(`/v1/workspaces/${ws}/model-providers`)
        .send({ provider: 'openai-compatible', label: 'Own', baseUrl: 'http://127.0.0.1:9998/v1', models: ['own-model'], apiKey: 'own-key-0001' })
        .expect(201)
    ).body as Json;
    expect((await providers()).map((row) => row.id)).toEqual([own.id]);
    const started = await chatRun(admin.agent, ws);
    expect(started.status).toBe(201);
    expect(((await (await contextOf(started.body.runId)).json()) as Json).model).toMatchObject({ id: 'own-model', providerId: own.id, apiKey: 'own-key-0001' });
    await admin.agent.delete(`/v1/workspaces/${ws}/model-providers/${own.id}`).expect(204);
  });
});
