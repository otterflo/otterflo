// A change an agent makes with a plugin whose answer never comes back (contracts/plugins.md, "Agent
// tools"): it may have been done, so the agent hears that nobody can tell and leaves another try to
// its person. The fakes stand in for the mail server and the cloud, and a real MCP server on a local
// port for the custom plugin: nothing leaves the test. The suite plays the runner.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudError } from '../src/cloud/lib/cloud-wire.js';
import type { ConnectClient } from '../src/plugins/lib/connect-client.js';
import type { FakeConnect } from '../src/plugins/lib/fake-connect-client.js';
import type { FakeMailClient } from '../src/plugins/lib/mail/fake-mail-client.js';
import { MailError } from '../src/plugins/lib/mail/mail-client.js';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestMcpServer, type TestMcpServer } from './setup/mcp-test-server.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// A write card holds its call for 2 seconds here (5 minutes by default), then waits in the Inbox.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

type Json = Record<string, any>;

const MAILBOX = 'alex@acme.example';
const UNANSWERED = "No answer came back, so nobody can tell whether it was done. Tell the person you work for, and don't call it again unless they ask.";
const NOBODY_CAN_TELL = 'No answer came back, so nobody can tell whether it was done.';
const CLOUD_DOWN = "Otterflo Cloud can't be reached right now, so the call did not run. Try again in a minute.";

describe('changes whose answer is lost (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let runId: string;
  let agent: Client;
  let mail: FakeMailClient;
  let cloud: FakeConnect;
  let connect: ConnectClient;
  let server: TestMcpServer;
  let mailbox: string;
  let notion: string;
  const clients: Client[] = [];

  const connectAgent = async (path: string, token: string) => {
    const client = new Client({ name: 'claude-code', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const tool = async (client: Client, name: string, args: Json) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    const text = result.content[0]?.text ?? '';
    return { isError: result.isError === true, text, body: (/^\{/.test(text) ? JSON.parse(text) : null) as Json | null };
  };
  const email = (client: Client, subject: string) =>
    tool(client, 'run_plugin_api', { api: 'imap.send', plugin: MAILBOX, input: { to: ['riley@globex.example'], subject, text: 'Try the export again.' } });
  const page = (title: string) => ({ parent: { page_id: 'p1' }, properties: { title } });
  const pages = (titles: string[]) => tool(agent, 'run_plugin_api', { api: 'notion.pages.create', plugin: "Alex's Notion", ...(titles.length === 1 ? { input: page(titles[0]!) } : { inputs: titles.map(page) }) });
  const rule = (id: string, rules: Json) => alex.agent.patch(`/v1/plugins/accounts/${id}`).send({ rules }).expect(200);
  const latest = async (id: string): Promise<Json> => (await alex.agent.get(`/v1/plugins/accounts/${id}/actions`).expect(200)).body[0];
  const sent = (subject: string) => mail.sent.filter((one) => one.subject === subject).length;
  /** Says yes to the card that waits. */
  const sayYes = async () => {
    const card = await eventually(async () => ((await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[])[0]);
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
  };
  /** One method of a client answers as `other` says while `work` goes on. */
  const instead = async <O extends object, K extends keyof O, T>(target: O, method: K, other: (real: O[K]) => O[K], work: () => Promise<T>): Promise<T> => {
    const real = target[method];
    target[method] = other((real as unknown as (...args: unknown[]) => unknown).bind(target) as unknown as O[K]);
    try {
      return await work();
    } finally {
      target[method] = real;
    }
  };
  /** The mail server takes every email, and goes quiet before it says so. */
  const quietMail = <T>(work: () => Promise<T>) =>
    instead(mail, 'run', (real) => async (...args) => {
      await real(...args);
      throw new MailError('unreachable', 'smtp.acme.example took too long to answer (more than 30 seconds).', true);
    }, work);

  beforeAll(async () => {
    const adminEmail = serverAdminEmail();
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', ALLOW_PRIVATE_MAIL_HOSTS: 'false', ALLOW_PRIVATE_MCP_SERVERS: 'true', SERVER_ADMIN_EMAILS: adminEmail } });
    const { MailClientService } = await import('../src/plugins/services/mail-client.service.js');
    const { ConnectService } = await import('../src/plugins/services/connect.service.js');
    cloud = (await cloudOf(t)).fakeConnect;
    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Jordan Hayes', adminEmail), undefined, { models: false });
    mail = t.app.get(MailClientService).fake!;
    connect = t.app.get(ConnectService).client;
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;

    const form = { owner: 'me', email: MAILBOX, password: 'correct-app-password', imap: { host: 'imap.acme.example', port: 993, security: 'tls' }, smtp: { host: 'smtp.acme.example', port: 465, security: 'tls' } };
    mailbox = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/imap`).send(form).expect(201)).body.id;
    const flow = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send({ provider: 'notion', owner: 'me' }).expect(201)).body;
    const path = (url: string) => `${new URL(url).pathname}${new URL(url).search}`;
    const tab = await t.browser().get(`${path(flow.url)}?account=${encodeURIComponent(MAILBOX)}`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    notion = (await alex.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body.account.id;
    // "Always allow": no card stands between a second try and the account.
    await rule(mailbox, { send: 'allowed' });
    await rule(notion, { change: 'allowed' });
    server = await startTestMcpServer({
      auth: 'none',
      name: 'acme-support',
      tools: () => [
        { name: 'lost_ticket', description: 'Close a ticket, and say nothing.', annotations: { destructiveHint: true }, hangsUp: true },
        { name: 'lost_list', description: 'List tickets, and say nothing.', annotations: { readOnlyHint: true }, hangsUp: true },
      ],
    });
    await alex.agent.post(`/v1/workspaces/${ws}/mcp-servers`).send({ url: server.url, name: 'Support desk', auth: 'none', sharing: 'only_me' }).expect(201);

    const chat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Export emails' }).expect(201)).body.id;
    runId = (await alex.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Write to everyone who asked', agent: { id: 'otterflo' } }).expect(201)).body.runId;
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', '{}');
    await eventually(async () => ((await t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0].status === 'running' ? true : undefined));
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    agent = await connectAgent('/internal/mcp', context.mcp.token);
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await server?.close();
    await t?.close();
  });

  it('an email: the agent is told not to send it again, with or without a card', async () => {
    await quietMail(async () => {
      expect(await email(agent, 'Gone quiet')).toMatchObject({ isError: true, text: UNANSWERED });
      expect(await latest(mailbox)).toMatchObject({ outcome: 'failed', reason: NOBODY_CAN_TELL });
      await rule(mailbox, { send: 'ask' });
      try {
        const [heard] = await Promise.all([email(agent, 'Gone quiet after a yes'), sayYes()]);
        expect(heard).toMatchObject({ isError: true, text: UNANSWERED });
      } finally {
        await rule(mailbox, { send: 'allowed' });
      }
    });
    // Both had gone out, once.
    expect([sent('Gone quiet'), sent('Gone quiet after a yes')]).toEqual([1, 1]);
  });

  it('an email that never left, or a call that only reads: try again, as before', async () => {
    const down = (mayBeDone: boolean) => () => async () => Promise.reject(new MailError('unreachable', 'smtp.acme.example took too long to answer (more than 30 seconds).', mayBeDone));
    await instead(mail, 'run', down(false), async () => {
      expect((await email(agent, 'Never left')).text).toMatch(/^The mail server of .+ can't be reached right now\. Try again shortly\.$/);
      expect(await latest(mailbox)).toMatchObject({ outcome: 'failed', reason: null });
      expect((await tool(agent, 'run_plugin_api', { api: 'imap.folders', plugin: MAILBOX, input: {} })).text).toMatch(/Try again shortly\.$/);
      expect(await latest(mailbox)).toMatchObject({ outcome: 'failed', reason: null });
    });
  });

  it('through Otterflo Cloud: a lost answer, one it failed over, and a call that never left', async () => {
    const fails = (error: CloudError) => instead(connect, 'call', () => async () => Promise.reject(error), () => pages(['One']));
    expect(await fails(new CloudError(0, 'unreachable', 'No.'))).toMatchObject({ isError: true, text: UNANSWERED });
    expect(await fails(new CloudError(503, 'unavailable', 'No.'))).toMatchObject({ isError: true, text: UNANSWERED });
    expect(await fails(new CloudError(500, 'internal', 'No.'))).toMatchObject({ isError: true, text: UNANSWERED });
    expect(await latest(notion)).toMatchObject({ outcome: 'failed', reason: NOBODY_CAN_TELL });
    expect(await fails(new CloudError(0, 'unreachable', 'No.', null, null, null, true))).toMatchObject({ isError: true, text: CLOUD_DOWN });
    expect(await latest(notion)).toMatchObject({ outcome: 'failed', reason: null });
    expect((await fails(new CloudError(429, 'account_rate_limited', 'No.', null, 120))).text).toContain('Try again in 2 minutes.');
    // A call that only reads can be made again.
    const read = await instead(connect, 'call', () => async () => Promise.reject(new CloudError(0, 'unreachable', 'No.')), () => tool(agent, 'run_plugin_api', { api: 'notion.search', plugin: "Alex's Notion", input: { query: 'x' } }));
    expect(read.text).toBe(CLOUD_DOWN);
  });

  it('several in one go: what is done stays done, the lost one is named, and the rest did not run', async () => {
    let made = 0;
    const lostSecond = (real: ConnectClient['call']): ConnectClient['call'] => async (...args) => {
      const answer = await real(...args);
      if ((made += 1) === 2) throw new CloudError(0, 'unreachable', 'No.');
      return answer;
    };
    const heard = await instead(connect, 'call', lostSecond, () => pages(['First', 'Lost', 'Third']));
    expect(made).toBe(2);
    expect(heard.isError).toBe(false);
    expect(heard.body).toMatchObject({
      status: 'done',
      results: [{ output: { found: true } }],
      failed: "No answer came back for call 2 of 3, so nobody can tell whether it was done; any after it did not run. Tell the person you work for, and don't make that call again unless they ask.",
    });
    // The account's line counts only the one that is known to be there.
    const { summary: once } = await latest(notion);
    expect(await latest(notion)).toMatchObject({ outcome: 'ran', reason: NOBODY_CAN_TELL });
    await pages(['Fourth']);
    expect((await latest(notion)).summary).toBe(once);
  });

  it("a slow call: the agent isn't told to run it again when only its answer can't be read", async () => {
    cloud.slowNext = 1;
    const requestId = (await pages(['Slow'])).body!.results[0].requestId as string;
    const read = (error: Error) => instead(connect, 'result', () => async () => Promise.reject(error), () => tool(agent, 'get_plugin_result', { requestId }));
    const NOT_YET =
      "This call has no answer right now, so nobody can tell yet whether it was done. Ask for its answer again in a minute. If none comes, tell the person you work for, and don't run the API again unless they ask.";
    for (const error of [new CloudError(0, 'unreachable', 'No.', null, null, null, true), new CloudError(503, 'unavailable', 'No.'), new CloudError(403, 'service_off', 'No.')]) expect(await read(error)).toMatchObject({ isError: true, text: NOT_YET });
    // How it ended itself keeps its words.
    expect((await read(new CloudError(400, 'invalid', 'The parent page is gone.'))).text).toBe('The parent page is gone.');
  });

  it("a custom plugin: a lost answer, a tool that only reads, and a server that isn't there", async () => {
    const run = (plugin: string, api: string) => tool(agent, 'run_plugin_api', { plugin, api, input: { id: 'T-9' } });
    const [lost] = await Promise.all([run('Support desk', 'lost_ticket'), sayYes()]);
    expect(lost).toMatchObject({ isError: true, text: UNANSWERED });
    expect((await run('Support desk', 'lost_list')).text).toBe('Support desk was asked, but no answer came back. Try again shortly.');
    expect(server.calls.map((call) => call.tool)).toEqual(['lost_ticket', 'lost_list']);

    const old = await startTestMcpServer({ auth: 'none', name: 'acme-old', tools: () => [{ name: 'close_ticket', description: 'Close a ticket.', annotations: { destructiveHint: true } }] });
    await alex.agent.post(`/v1/workspaces/${ws}/mcp-servers`).send({ url: old.url, name: 'Old desk', auth: 'none', sharing: 'only_me' }).expect(201);
    await old.close();
    const [gone] = await Promise.all([run('Old desk', 'close_ticket'), sayYes()]);
    expect(gone).toMatchObject({ isError: true, text: 'Old desk couldn’t be reached. The call did not run. Try again shortly.' });
  });

  it("an agent on a person's own computer hears the same when it asks later", async () => {
    const { key } = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body;
    const local = await connectAgent('/mcp', key);
    await rule(mailbox, { send: 'ask' });
    const later = async (subject: string) => {
      const asked = (await email(local, subject)).body!;
      expect(asked).toMatchObject({ status: 'waiting' });
      await sayYes();
      return eventually(async () => {
        const { body } = await tool(local, 'check_approval', { approvalId: asked.approvalId });
        return body?.status === 'failed' ? body : undefined;
      });
    };
    expect(await quietMail(() => later('Gone quiet, from my computer'))).toMatchObject({ status: 'failed', errorCode: 'unreachable', message: UNANSWERED });
    const never = await instead(mail, 'run', () => async () => Promise.reject(new MailError('unreachable', 'No.')), () => later('Never left, from my computer'));
    expect(never).toMatchObject({ status: 'failed', errorCode: 'mail_unreachable' });
    expect(never.message).toBeUndefined();
  });
});
