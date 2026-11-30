// The operator's limits per workspace (contracts/agent-runs.md, "Sandboxes per workspace"; docs/development.md,
// "Environment variables"): at most WORKSPACE_SANDBOX_LIMIT of a workspace's runs take this server's sandboxes
// at once, the rest waiting, queued, for a place; SANDBOX_EGRESS_WORKSPACES and MACHINES_WORKSPACES name the
// workspaces that get the internet in those sandboxes and cloud machines. The test plays the runner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

// The listed workspace's slug, known before it exists: the lists take ids or slugs.
const NAME = `Listed ${randomUUID().slice(0, 8)}`;
const SLUG = NAME.toLowerCase().replace(' ', '-');

describe("the operator's limits per workspace (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let listed: string;
  let other: string;
  let since = '0-0';
  /** The listed workspace's runs still taking its two places. */
  let working: string[] = [];

  const emit = (runId: string, type: string, data: Record<string, unknown> = {}) =>
    t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const run = async (runId: string): Promise<Json> => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body;
  const finish = async (runId: string) => {
    await emit(runId, 'run.started');
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined));
  };
  /** A run in a chat of its own, so none waits on another in its chat. */
  const chatRun = async (workspaceId: string): Promise<string> => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
    const sent = await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Summarize the week.', agent: { id: 'otterflo' } }).expect(201);
    return sent.body.runId as string;
  };
  /** The runs put on `otterflo:runs` since this suite began. */
  const queued = async (): Promise<string[]> => {
    const entries = (await t.redis.xrange('otterflo:runs', `(${since}`, '+')) as Array<[string, string[]]>;
    return entries.map(([, fields]) => fields[fields.indexOf('runId') + 1]!);
  };
  const held = (workspaceId: string) => t.redis.zrange(`otterflo:runs:held:${workspaceId}`, '0', '-1');
  const context = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;

  beforeAll(async () => {
    t = await startTestApp({ env: { WORKSPACE_SANDBOX_LIMIT: '2', SANDBOX_EGRESS_WORKSPACES: SLUG, MACHINES: 'true', MACHINES_WORKSPACES: SLUG } });
    alex = await t.signUp('Alex Morgan');
    const made = await t.createWorkspace(alex.agent, NAME);
    expect(made.slug).toBe(SLUG);
    listed = made.id;
    other = (await t.createWorkspace(alex.agent, 'Elsewhere')).id;
    for (const ws of [listed, other]) {
      await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
      await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'webfetch', rule: 'allowed' }).expect(200);
    }
    const last = (await t.redis.xrevrange('otterflo:runs', '+', '-', 'COUNT', 1)) as Array<[string, string[]]>;
    since = last[0]?.[0] ?? '0-0';
  });
  afterAll(async () => {
    await t?.close();
  });

  it("holds a workspace's runs past its limit, queued, and queues them as places free up", async () => {
    const one = await chatRun(listed);
    const two = await chatRun(listed);
    const three = await chatRun(listed);
    expect(await queued()).toEqual([one, two]);
    expect(await held(listed)).toEqual([three]);
    expect((await run(three)).status).toBe('queued');
    // Another workspace has places of its own.
    const elsewhere = await chatRun(other);
    expect(await queued()).toEqual([one, two, elsewhere]);

    await finish(one);
    await eventually(async () => ((await queued()).includes(three) ? true : undefined));
    expect(await held(listed)).toEqual([]);
    await finish(elsewhere);
    working = [two, three];
  });

  it('lets a held run be stopped: it leaves the line and never starts', async () => {
    const four = await chatRun(listed);
    expect(await held(listed)).toEqual([four]);
    await alex.agent.post(`/v1/runs/${four}/stop`).expect(202);
    await eventually(async () => ((await run(four)).status === 'stopped' ? true : undefined));
    for (const runId of working) await finish(runId);
    await eventually(async () => ((await held(listed)).length === 0 ? true : undefined));
    expect(await queued()).not.toContain(four);
  });

  it('gives the internet only to the workspaces SANDBOX_EGRESS_WORKSPACES names', async () => {
    const mine = await chatRun(listed);
    const theirs = await chatRun(other);
    expect((await context(mine)).rules.webfetch).toBe('allowed');
    // Its own rule says Allowed; the operator's list says no.
    expect((await context(theirs)).rules.webfetch).toBe('off');
    await finish(mine);
    await finish(theirs);
  });

  it('offers cloud machines only to the workspaces MACHINES_WORKSPACES names', async () => {
    expect((await alex.agent.get(`/v1/workspaces/${listed}/machines/mine`).expect(200)).body).toEqual({ machine: null, offered: true });
    expect((await alex.agent.get(`/v1/workspaces/${other}/machines/mine`).expect(200)).body).toEqual({ machine: null, offered: false });
    expect((await alex.agent.post(`/v1/workspaces/${other}/machines/mine`).expect(400)).body.error.code).toBe('machines_off');
  });
});
