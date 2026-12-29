// A yes to a write that was turned off while its card waited (contracts/plugins.md, "Waiting
// actions"). Off holds over a yes from before it: nothing goes out, whether the agent still waits
// for the answer or moved on long ago. The card says so, and an agent that still waits hears it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually } from './setup/test-app.js';
import { type Answer, type Json, WriteCards, type WritingRun } from './setup/write-cards.js';

// A write card holds its call for 50 seconds here (5 minutes by default): long enough to turn something off first.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '50';

const NOT_SENT = "It didn't go out: by then, the account or its rule no longer let it.";
const TOLD = "It didn't run: by the time it was approved, the account or its rule no longer let it. Carry on without it.";

describe('a yes to a write that was turned off while its card waited (e2e)', () => {
  let c: WriteCards;

  /** A write whose agent waits for the answer: its call, and its card. */
  const held = async (call: Promise<Answer>, runId: string | null, except: string[] = []) => {
    call.catch(() => undefined);
    return { call, card: await c.waitingCard(runId, except) };
  };
  /** The agent stops waiting for a card of its run's, which waits on without it. */
  const moveOn = async (run: WritingRun, { call, card }: { call: Promise<Answer>; card: Json }) => {
    await c.alex.agent.post(`/v1/runs/${run.id}/messages`).send({ content: 'Hold on', delivery: 'steer', about: { kind: 'approval', id: card.id } }).expect(201);
    expect((await call).body).toMatchObject({ status: 'waiting' });
  };
  const yes = (id: string) => c.answer(id, { decision: 'allow_once' }).expect(200);
  const callOf = async (id: string) => (await c.t.db.query(`SELECT outcome, error_code FROM plugin_calls WHERE approval_id = $1`, [id])).rows[0] as Json;
  /** The card and the account's actions say that it never went out. */
  const neverWent = async (id: string) => {
    expect(await c.outcome(id, 'canceled')).toMatchObject({ reason: NOT_SENT });
    expect(await callOf(id)).toEqual({ outcome: 'canceled', error_code: 'no_longer_allowed' });
  };

  const rules = (send: string | null) => c.alex.agent.patch(`/v1/plugins/accounts/${c.mailbox}`).send({ rules: { send } }).expect(200);
  const policy = (body: Json) => c.alex.agent.put(`/v1/workspaces/${c.ws}/plugin-policy/apps/imap`).send(body).expect(200);
  const toolRule = (rule: string | null, personal: boolean) =>
    rule
      ? c.alex.agent.put(`/v1/workspaces/${c.ws}/tool-rules`).send({ tool: 'run_plugin_api', rule, personal }).expect(200)
      : c.alex.agent.delete(`/v1/workspaces/${c.ws}/tool-rules/run_plugin_api${personal ? '?personal=true' : ''}`).expect(204);
  const WAYS: Array<[string, { off: () => Promise<unknown>; on: () => Promise<unknown> }]> = [
    ["the account's rule", { off: () => rules('off'), on: () => rules(null) }],
    ["the person's own rule for plugin calls", { off: () => toolRule('off', true), on: () => toolRule(null, true) }],
    ["the workspace's rule for plugin calls", { off: () => toolRule('off', false), on: () => toolRule(null, false) }],
    ["the workspace's policy for the tool", { off: () => policy({ tools: { 'imap.send': { kind: 'lock', rule: 'off' } } }), on: () => policy({ tools: { 'imap.send': null } }) }],
    ["the workspace's policy for the app", { off: () => policy({ allowed: false }), on: () => policy({ allowed: true }) }],
  ];

  beforeAll(async () => {
    c = await WriteCards.start();
  });
  afterAll(async () => {
    await c?.close();
  });

  it.each(WAYS)('sends nothing once it is off: %s', async (way, { off, on }) => {
    const run = await c.chatRun();
    const waits = await held(c.email(run.client, { subject: `Waits: ${way}` }), run.id);
    await moveOn(run, waits);
    const { call, card } = await held(c.email(run.client, { subject: `Held: ${way}` }), run.id, [waits.card.id]);
    await off();
    try {
      await yes(card.id);
      const heard = await call;
      expect(heard.text).toBe(TOLD);
      expect(heard.result).toMatchObject({ isError: true, _meta: { otterflo: { approval: 'canceled' } } });
      await neverWent(card.id);
      await yes(waits.card.id);
      await neverWent(waits.card.id);
    } finally {
      await on();
    }
    expect(c.subjects().filter((subject) => subject.endsWith(way))).toEqual([]);
  });

  it('sends it when that is on again before the yes', async () => {
    const run = await c.chatRun();
    const { call, card } = await held(c.email(run.client, { subject: 'Off and on' }), run.id);
    await toolRule('off', true);
    await rules('off');
    await toolRule(null, true);
    await rules(null);
    await yes(card.id);
    expect((await call).body).toMatchObject({ status: 'done' });
    expect(await c.outcome(card.id, 'sent')).toMatchObject({ reason: null });
    expect(c.subjects().filter((subject) => subject === 'Off and on')).toHaveLength(1);
  });

  it("isn't sent when its rules can't be read just then, and its agent hears that it failed", async () => {
    const { PluginPolicyService } = await import('../src/plugin-policy/services/plugin-policy.service.js');
    const policies = c.t.app.get(PluginPolicyService);
    const run = await c.chatRun();
    const { call, card } = await held(c.email(run.client, { subject: 'Rules away' }), run.id);
    const real = policies.snapshot;
    policies.snapshot = async () => {
      throw new Error('The connection to 10.0.0.5 was closed.');
    };
    try {
      await yes(card.id);
      const heard = await call;
      expect(heard.result.isError).toBe(true);
      expect(await c.outcome(card.id, 'failed')).toMatchObject({ reason: "It didn't go out." });
    } finally {
      policies.snapshot = real;
    }
    expect(c.subjects()).not.toContain('Rules away');
  });

  it("holds for a custom plugin's tool", async () => {
    const run = await c.chatRun();
    const close = (id: string) => c.tool(run.client, 'run_plugin_api', { plugin: 'Support desk', api: 'close_ticket', inputs: [{ id }] });
    const closes = async (rule: string | null) => c.alex.agent.patch(`/v1/mcp-servers/${c.crm}`).send({ toolRules: { close_ticket: rule } }).expect(200);
    const { call, card } = await held(close('T-1'), run.id);
    await closes('off');
    try {
      await yes(card.id);
      expect((await call).text).toBe(TOLD);
      await neverWent(card.id);
    } finally {
      await closes('ask');
    }
    expect(c.server.calls).toEqual([]);
    const again = await held(close('T-2'), run.id);
    await yes(again.card.id);
    expect((await again.call).body).toMatchObject({ status: 'done' });
    expect(c.server.calls.map((one) => one.args)).toEqual([{ id: 'T-2' }]);
  });

  it("holds for an agent on a person's own computer", async () => {
    const local = await c.localAgent(c.alex);
    const { call, card } = await held(c.email(local, { subject: 'Local, held' }), null);
    await toolRule('off', true);
    try {
      await yes(card.id);
      expect((await call).text).toBe(TOLD);
      await neverWent(card.id);
    } finally {
      await toolRule(null, true);
    }
    // Its agent hung up, so nobody holds the call: Otterflo acts on the answer itself.
    const second = await held(c.email(local, { subject: 'Local, waits' }), null);
    await local.close();
    await eventually(async () => ((await c.card(second.card.id)).plugin.waiting === true ? true : undefined));
    await toolRule('off', true);
    try {
      await yes(second.card.id);
      await neverWent(second.card.id);
    } finally {
      await toolRule(null, true);
    }
    expect(c.subjects().filter((subject) => subject.startsWith('Local'))).toEqual([]);
  });

  it("goes by the team a task's run started with while its agent waits", async () => {
    const task = await c.taskRun();
    const { call, card } = await held(c.email(task.client, { subject: 'As the run started' }), task.id);
    const { teamId } = (await c.alex.agent.get(`/v1/tasks/${task.taskId}`).expect(200)).body as Json;
    await c.alex.agent.post(`/v1/workspaces/${c.ws}/teams/${teamId}/members`).send({ userId: c.sam.userId }).expect(204);
    await yes(card.id);
    expect((await call).body).toMatchObject({ status: 'done' });
    expect(c.subjects()).toContain('As the run started');
  });
});
