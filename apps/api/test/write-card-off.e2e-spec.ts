// A yes to a write that was turned off while its card waited (contracts/plugins.md, "Waiting
// actions"): nothing goes out, whether the agent still waits for the answer or has gone. With a
// mailbox on this server and the fake mail client: no mail leaves the test.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FakeMailClient } from '../src/plugins/lib/mail/fake-mail-client.js';
import { MailClientService } from '../src/plugins/services/mail-client.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// Long enough to turn something off while the call is held.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '50';

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ text: string }>; _meta?: Json };
const TOLD = "It didn't run: by the time it was approved, the account or its rule no longer let it. Carry on without it.";

describe('a yes to a write that was turned off while its card waited (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let mailbox: string;
  let key: string;
  let mail: FakeMailClient;
  let run: { id: string; client: Client };
  const clients: Client[] = [];

  const connect = async (path: string, token: string) => {
    const client = new Client({ name: 'claude-code', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const send = (client: Client, subject: string) =>
    client.callTool({ name: 'run_plugin_api', arguments: { api: 'imap.send', plugin: 'alex@acme.example', input: { to: ['riley@acme.example'], subject, text: 'Try the export again.' } } }) as Promise<ToolResult>;
  /** The card of the call just made, once it is there. */
  const card = () => eventually(async () => (await t.db.query(`SELECT id FROM approvals WHERE workspace_id = $1 AND status = 'pending'`, [ws])).rows[0]?.id as string | undefined);
  const yes = (id: string) => alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'allow_once' }).expect(200);
  const callOf = async (id: string) => (await t.db.query(`SELECT outcome, error_code AS "code" FROM plugin_calls WHERE approval_id = $1`, [id])).rows[0] as Json;
  const subjects = () => mail.sent.map((one) => one.subject);

  const rules = (rule: string | null) => alex.agent.patch(`/v1/plugins/accounts/${mailbox}`).send({ rules: { send: rule } }).expect(200);
  const policy = (body: Json) => alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/apps/imap`).send(body).expect(200);
  const toolRule = (rule: string | null, personal: boolean) =>
    rule
      ? alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'run_plugin_api', rule, personal }).expect(200)
      : alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/run_plugin_api${personal ? '?personal=true' : ''}`).expect(204);
  const WAYS: Array<[string, { off: () => Promise<unknown>; on: () => Promise<unknown> }]> = [
    ["the account's rule", { off: () => rules('off'), on: () => rules(null) }],
    ["the person's own rule for plugin calls", { off: () => toolRule('off', true), on: () => toolRule(null, true) }],
    ["the workspace's rule for plugin calls", { off: () => toolRule('off', false), on: () => toolRule(null, false) }],
    ["the workspace's policy for the tool", { off: () => policy({ tools: { 'imap.send': { kind: 'lock', rule: 'off' } } }), on: () => policy({ tools: { 'imap.send': null } }) }],
    ["the workspace's policy for the app", { off: () => policy({ allowed: false }), on: () => policy({ allowed: true }) }],
  ];

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', ALLOW_PRIVATE_MAIL_HOSTS: 'false' } });
    mail = t.app.get(MailClientService).fake!;
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key;
    const form = { owner: 'me', email: 'alex@acme.example', password: 'correct-app-password', imap: { host: 'imap.acme.example', port: 993, security: 'tls' }, smtp: { host: 'smtp.acme.example', port: 465, security: 'tls' } };
    mailbox = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send(form).expect(201)).body.id;
    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Exports' }).expect(201)).body.id;
    const { runId } = (await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Write to Riley', agent: { id: 'otterflo' } }).expect(201)).body;
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', '{}');
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'running' ? true : undefined));
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    run = { id: runId, client: await connect('/internal/mcp', context.mcp.token) };
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it.each(WAYS)('sends nothing while its agent waits: %s', async (way, { off, on }) => {
    const local = await connect('/mcp', key);
    for (const client of [run.client, local]) {
      const held = send(client, way);
      const id = await card();
      await off();
      try {
        await yes(id);
        expect(await held).toMatchObject({ isError: true, content: [{ text: TOLD }], _meta: { otterflo: { approval: 'canceled' } } });
        expect(await callOf(id)).toEqual({ outcome: 'canceled', code: 'no_longer_allowed' });
      } finally {
        await on();
      }
    }
    expect(subjects()).not.toContain(way);
  });

  it.each(WAYS)('sends nothing once its agent has gone: %s', async (way, { off, on }) => {
    const local = await connect('/mcp', key);
    void send(local, `Gone: ${way}`).catch(() => undefined);
    const id = await card();
    await local.close();
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM approvals WHERE id = $1 AND (plugin->>'waiting')::boolean`, [id])).rows.length ? true : undefined));
    await off();
    try {
      await yes(id);
      expect(await eventually(async () => ((await callOf(id)).outcome === 'waiting' ? undefined : callOf(id)))).toEqual({ outcome: 'canceled', code: 'no_longer_allowed' });
    } finally {
      await on();
    }
    expect(subjects()).not.toContain(`Gone: ${way}`);
  });

  it('sends it when it is on again before the yes', async () => {
    const held = send(run.client, 'Off and on');
    const id = await card();
    await toolRule('off', true);
    await rules('off');
    await toolRule(null, true);
    await rules(null);
    await yes(id);
    expect(JSON.parse((await held).content[0]!.text)).toMatchObject({ status: 'done' });
    expect(subjects().filter((subject) => subject === 'Off and on')).toHaveLength(1);
  });

  it("isn't sent when its rules can't be read just then", async () => {
    const held = send(run.client, 'Rules away');
    const id = await card();
    const { PluginPolicyService } = await import('../src/plugin-policy/services/plugin-policy.service.js');
    const policies = t.app.get(PluginPolicyService);
    const real = policies.snapshot;
    policies.snapshot = async () => {
      throw new Error('The connection was closed.');
    };
    try {
      await yes(id);
      expect((await held).isError).toBe(true);
      expect(await callOf(id)).toEqual({ outcome: 'failed', code: null });
    } finally {
      policies.snapshot = real;
    }
    expect(subjects()).not.toContain('Rules away');
  });
});
