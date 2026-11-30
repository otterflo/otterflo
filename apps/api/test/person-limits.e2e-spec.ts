// The operator's limits per person (contracts/product-api.md, "Workspaces per person"; contracts/agent-runs.md,
// "Sandboxes per workspace"): WORKSPACES_PER_PERSON caps the workspaces one person owns, and PERSON_SANDBOX_LIMIT
// counts one person's runs in this server's sandboxes across all their workspaces, so making more workspaces
// gives no more places. The test plays the runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe("the operator's limits per person (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let first: string;
  let second: string;
  let samWs: string;
  let since = '0-0';

  const emit = (runId: string, type: string, data: Record<string, unknown> = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (who: Person, runId: string): Promise<Json> => (await who.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const finish = async (who: Person, runId: string) => {
    await emit(runId, 'run.started');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await run(who, runId)).finishedAt ? true : undefined));
  };
  const chatRun = async (who: Person, workspaceId: string): Promise<string> => {
    const chatId = (await who.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    const sent = await who.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Summarize the week.', agent: { id: 'otterflo' } }).expect(201);
    return sent.body.runId as string;
  };
  const queued = async (): Promise<string[]> => {
    const entries = (await t.redis.xrange('otterflo:runs', `(${since}`, '+')) as Array<[string, string[]]>;
    return entries.map(([, fields]) => fields[fields.indexOf('runId') + 1]!);
  };
  const held = (workspaceId: string) => t.redis.zrange(`otterflo:runs:held:${workspaceId}`, '0', '-1');
  const withModels = async (who: Person, workspaceId: string) => {
    await who.agent.post(`/v1/workspaces/${workspaceId}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { WORKSPACES_PER_PERSON: '2', PERSON_SANDBOX_LIMIT: '2' } });
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    first = (await t.createWorkspace(alex.agent, 'Acme')).id;
    second = (await t.createWorkspace(alex.agent, 'Acme Labs')).id;
    for (const ws of [first, second]) await withModels(alex, ws);
    const last = (await t.redis.xrevrange('otterflo:runs', '+', '-', 'COUNT', 1)) as Array<[string, string[]]>;
    since = last[0]?.[0] ?? '0-0';
  });
  afterAll(async () => {
    await t?.close();
  });

  it('lets one person own WORKSPACES_PER_PERSON workspaces, then refuses another', async () => {
    const refused = await alex.agent.post('/v1/workspaces').send({ name: 'Acme Three' }).expect(403);
    expect(refused.body.error).toMatchObject({
      code: 'forbidden',
      reason: 'workspace_limit',
      limit: 2,
      message: 'You own 2 workspaces, the most one person can own on this server.',
    });
    // Someone else counts their own.
    samWs = (await t.createWorkspace(sam.agent, 'Acme Studio')).id;
    await withModels(sam, samWs);
  });

  it("holds a person's runs past PERSON_SANDBOX_LIMIT across their workspaces, and queues them as places free up", async () => {
    const one = await chatRun(alex, first);
    const two = await chatRun(alex, first);
    const three = await chatRun(alex, second);
    expect(await queued()).toEqual([one, two]);
    expect(await held(second)).toEqual([three]);
    expect((await run(alex, three)).status).toBe('queued');

    // Another person has places of their own.
    const samsRun = await chatRun(sam, samWs);
    expect(await queued()).toEqual([one, two, samsRun]);

    // One of Alex's runs in the first workspace ends: the held one in the second goes.
    await finish(alex, one);
    await eventually(async () => ((await queued()).includes(three) ? true : undefined));
    expect(await held(second)).toEqual([]);
    for (const runId of [two, three]) await finish(alex, runId);
    await finish(sam, samsRun);
  });
});
