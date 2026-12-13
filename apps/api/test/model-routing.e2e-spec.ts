// Effort and Auto (contracts/model-routing.md): where a run's effort comes from, Auto in the agents
// list, the routing table a run on Auto starts with and its context's credentials, Auto as the
// workspace's default, and the runner's `model.routed` events. The test plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;
const AUTO = { provider: 'auto', id: 'auto' };
const ANTHROPIC_KEY = 'sk-ant-test-routing-0001';
const OPENAI_KEY = 'sk-openai-test-routing-0001';

describe('effort and Auto (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;
  let marketing: { id: string };

  const settingsPath = () => `/v1/workspaces/${ws}/agent-settings`;
  const newTask = async () =>
    (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: `Routing ${randomUUID().slice(0, 6)}` }).expect(201)).body.id as string;
  const startTask = async (body: Json) => alex.agent.post(`/v1/tasks/${await newTask()}/runs?workspaceId=${ws}`).send(body);
  const internal = (path: string) => fetch(`${t.url}/internal/runs${path}`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } });
  const contextOf = async (runId: string): Promise<Json> => (await (await internal(`/${runId}/context`)).json()) as Json;
  const stop = (runId: string) => t.db.query(`UPDATE runs SET status = 'stopped', finished_at = now() WHERE id = $1`, [runId]);
  const newChat = async () => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
  const send = async (chatId: string, agent: Json) => {
    const sent = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Draft the launch email for Sam Taylor', agent: { id: 'otterflo', ...agent } }).expect(201);
    const runId = sent.body.runId as string;
    const run = (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
    await stop(runId);
    return run;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: ANTHROPIC_KEY }).expect(201);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('offers Auto first for the built-in agent only, once there is a choice', async () => {
    const agents = (await alex.agent.get(`/v1/workspaces/${ws}/agents`).expect(200)).body as Json[];
    expect(agents.find((agent) => agent.id === 'otterflo')!.models[0]).toEqual({ id: 'auto', name: 'Auto', provider: 'auto', price: null });
    expect(agents.find((agent) => agent.id === 'claude-code')!.models.some((model: Json) => model.provider === 'auto')).toBe(false);
  });

  it('starts a run on Auto with a routing table at its effort, and gives the runner each provider’s key', async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai', apiKey: OPENAI_KEY }).expect(201);
    const started = (await startTask({ agent: 'otterflo', model: AUTO, effort: 'high' })).body as Json;
    expect(started).toMatchObject({ effort: 'high', auto: true, model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } });
    const context = await contextOf(started.id);
    expect(context.effort).toBe('high');
    expect(context.model).toMatchObject({ provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: ANTHROPIC_KEY });
    const routing = context.routing as Json;
    expect(routing.classes).toEqual(['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision']);
    expect(routing.default).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5', thinking: 'high', images: true });
    // The run's effort only, the best three across both providers (no Gemini here, so Sonnet comes third).
    expect(Object.keys(routing.table.analysis)).toEqual(['high']);
    expect(routing.table.analysis.high.map((model: Json) => `${model.provider}/${model.id}`)).toEqual([
      'anthropic/claude-opus-5-5',
      'openai/gpt-6.2-sol',
      'anthropic/claude-sonnet-5-5',
    ]);
    expect(routing.table.analysis.high[0]).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5', thinking: 'high', images: true });
    const keys = Object.fromEntries((routing.credentials as Json[]).map((credential) => [credential.provider, credential.apiKey]));
    expect(keys).toEqual({ anthropic: ANTHROPIC_KEY, openai: OPENAI_KEY });
    // No decision model in this deployment: the agent uses its heuristic.
    expect(routing.classifier).toBeNull();
    // The run stores its table without a key.
    const stored = (await t.db.query(`SELECT routing, effort FROM runs WHERE id = $1`, [started.id])).rows[0] as Json;
    expect(stored.effort).toBe('high');
    expect(JSON.stringify(stored.routing)).not.toContain(ANTHROPIC_KEY);
    expect(stored.routing.default.id).toBe('claude-sonnet-5-5');
    await stop(started.id);
  });

  it('keeps a run on one model without a table, at medium by default', async () => {
    const started = (await startTask({ agent: 'otterflo', model: { provider: 'anthropic', id: 'claude-opus-5-5' } })).body as Json;
    expect(started).toMatchObject({ effort: 'medium', auto: false });
    const context = await contextOf(started.id);
    expect(context.effort).toBe('medium');
    expect(context.routing).toBeNull();
    await stop(started.id);
  });

  it('refuses Auto for another agent', async () => {
    const refused = await alex.agent.post(`/v1/chats/${await newChat()}/messages`).send({ content: 'Fix the build', agent: { id: 'claude-code', model: AUTO } }).expect(400);
    expect(refused.body.error.message).toBe("Auto picks the model for Otterflo's built-in agent only, so Claude Code can't run on it. Pick a model.");
  });

  it('refuses Auto when the default model has no price, with or without a monthly budget', async () => {
    const local = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/model-providers`)
        .send({ provider: 'openai-compatible', label: 'Local', baseUrl: 'http://127.0.0.1:9/v1', models: ['local-model'] })
        .expect(201)
    ).body as Json;
    await alex.agent.patch(settingsPath()).send({ defaultModel: { provider: 'openai-compatible', id: 'local-model' } }).expect(200);
    // No budget charges these runs: before Auto, only a priced model's calls were held.
    const refused = await startTask({ agent: 'otterflo', model: AUTO });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatchObject({ code: 'model_unpriced', provider: 'openai-compatible', model: 'local-model' });
    expect(refused.body.error.message).toContain('Auto needs a price for local-model');
    await alex.agent.patch(settingsPath()).send({ defaultModel: null }).expect(200);
    await alex.agent.delete(`/v1/workspaces/${ws}/model-providers/${local.id}`).expect(204);
  });

  it('takes the effort from the message, then the chat, then the person, then the workspace', async () => {
    const chatId = await newChat();
    expect((await send(chatId, { model: AUTO, effort: 'ultra' })).effort).toBe('ultra');
    expect((await alex.agent.get(`/v1/chats/${chatId}`).expect(200)).body.effort).toBe('ultra');
    // The chat keeps it for the next message.
    expect((await send(chatId, { model: AUTO })).effort).toBe('ultra');
    // A new chat: the person's default, else the workspace's.
    await alex.agent.patch(settingsPath()).send({ defaultEffort: 'xhigh' }).expect(200);
    expect((await alex.agent.get(settingsPath()).expect(200)).body.defaultEffort).toBe('xhigh');
    expect((await send(await newChat(), {})).effort).toBe('xhigh');
    expect((await alex.agent.patch('/v1/me/settings').send({ defaultEffort: 'low' }).expect(200)).body).toMatchObject({ defaultEffort: 'low' });
    expect((await send(await newChat(), {})).effort).toBe('low');
    await alex.agent.patch('/v1/me/settings').send({ defaultEffort: 'extreme' }).expect(400);
    await alex.agent.patch('/v1/me/settings').send({ defaultEffort: null }).expect(200);
    await alex.agent.patch(settingsPath()).send({ defaultEffort: null }).expect(200);
    expect((await send(await newChat(), {})).effort).toBe('medium');
    await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo', effort: 'turbo' } }).expect(400);
  });

  it('runs the built-in agent on Auto when an owner makes it the default; other agents keep a model', async () => {
    expect((await alex.agent.patch(settingsPath()).send({ defaultModel: AUTO }).expect(200)).body.defaultModel).toEqual(AUTO);
    await alex.agent.patch(settingsPath()).send({ fastModel: AUTO }).expect(400);
    const started = (await startTask({ agent: 'otterflo' })).body as Json;
    expect(started).toMatchObject({ auto: true, model: { provider: 'anthropic', id: 'claude-sonnet-5-5' } });
    await stop(started.id);
    await alex.agent.patch(settingsPath()).send({ defaultModel: null }).expect(200);
    const plain = (await startTask({ agent: 'otterflo' })).body as Json;
    expect(plain.auto).toBe(false);
    await stop(plain.id);
  });

  it("stores the runner's model.routed events for a run on Auto only", async () => {
    const auto = (await startTask({ agent: 'otterflo', model: AUTO })).body as Json;
    const plain = (await startTask({ agent: 'otterflo', model: { provider: 'anthropic', id: 'claude-haiku-5-5' } })).body as Json;
    for (const runId of [auto.id, plain.id]) {
      await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'model.routed', 'data', JSON.stringify({ model: { provider: 'openai', id: 'gpt-6.2-sol' }, thinking: 'medium' }));
    }
    const routed = async (runId: string) => (await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'model.routed'`, [runId])).rows as Json[];
    await eventually(async () => ((await routed(auto.id)).length ? true : undefined));
    expect((await routed(auto.id))[0]!.data).toEqual({ model: { provider: 'openai', id: 'gpt-6.2-sol' }, thinking: 'medium' });
    expect(await routed(plain.id)).toEqual([]);
    await stop(auto.id);
    await stop(plain.id);
  });
});
