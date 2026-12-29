// Write cards, for the suites about them: a workspace where Alex has a mailbox on this server, a
// Notion account through Otterflo Cloud and a custom plugin; runs whose agent writes with them, over
// the MCP server on the run's own token; and what went out. The fakes stand in for the mail server
// and the cloud, and a real MCP server on a local port for the custom plugin: nothing leaves the
// test. The suite plays the runner. A suite sets MCP_APPROVAL_TIMEOUT_SECONDS before it starts.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FakeConnect } from '../../src/plugins/lib/fake-connect-client.js';
import type { FakeMailClient } from '../../src/plugins/lib/mail/fake-mail-client.js';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './cloud.js';
import { startTestMcpServer, type TestMcpServer } from './mcp-test-server.js';
import { eventually, startTestApp, type TestApp } from './test-app.js';

export type Json = Record<string, any>;
export type Person = Awaited<ReturnType<TestApp['signUp']>>;
export type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; _meta?: Json };
export interface Answer {
  result: ToolResult;
  /** The answer's JSON, or null when it is words. */
  body: Json | null;
  text: string;
}
/** A run at work, with its agent's connection. */
export interface WritingRun {
  id: string;
  chatId: string | null;
  taskId: string | null;
  client: Client;
}

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
/** Alex's mailbox, as an agent names it. */
export const MAILBOX = 'alex@acme.example';
export const EMAIL = { to: ['riley@globex.example'], subject: 'Your notes are back', text: 'Try the export again. It should be quick now.' };

export class WriteCards {
  private readonly clients: Client[] = [];
  /** Alex's accounts: the mailbox, Notion, and the custom plugin with `close_ticket`, `flaky_ticket` (answers an error) and `lost_ticket` (done, but no answer comes back). All three ask. */
  mailbox: string;
  notion: string;
  crm: string;

  private constructor(
    readonly t: TestApp,
    readonly ws: string,
    /** Owns the workspace, and every account. */
    readonly alex: Person,
    /** A member. */
    readonly sam: Person,
    readonly mail: FakeMailClient,
    readonly connect: FakeConnect,
    readonly server: TestMcpServer,
  ) {}

  static async start(): Promise<WriteCards> {
    const adminEmail = serverAdminEmail();
    const t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', ALLOW_PRIVATE_MAIL_HOSTS: 'false', ALLOW_PRIVATE_MCP_SERVERS: 'true', SERVER_ADMIN_EMAILS: adminEmail } });
    const { MailClientService } = await import('../../src/plugins/services/mail-client.service.js');
    const { fakeConnect } = await cloudOf(t);
    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Jordan Hayes', adminEmail), undefined, { models: false });
    const alex = await t.signUp('Alex Morgan');
    const ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    const sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    const server = await startTestMcpServer({
      auth: 'none',
      name: 'acme-support',
      tools: () => [
        { name: 'close_ticket', description: 'Close a ticket.', annotations: { destructiveHint: true } },
        { name: 'flaky_ticket', description: 'Close a ticket, when it can.', annotations: { destructiveHint: true }, fails: true },
        { name: 'lost_ticket', description: 'Close a ticket, and say nothing.', annotations: { destructiveHint: true }, hangsUp: true },
      ],
    });
    const cards = new WriteCards(t, ws, alex, sam, t.app.get(MailClientService).fake!, fakeConnect, server);
    cards.mailbox = await cards.addMailbox(alex, MAILBOX);
    cards.notion = await cards.addNotion(alex, MAILBOX);
    cards.crm = (await alex.agent.post(`/v1/workspaces/${ws}/mcp-servers`).send({ url: server.url, name: 'Support desk', auth: 'none', sharing: 'only_me' }).expect(201)).body.id;
    return cards;
  }

  async close(): Promise<void> {
    await Promise.all(this.clients.map((client) => client.close().catch(() => undefined)));
    await this.server?.close();
    await this.t?.close();
  }

  /** A person's own mailbox; its address is its name for an agent. */
  async addMailbox(person: Person, email: string): Promise<string> {
    const form = { owner: 'me', email, password: 'correct-app-password', imap: { host: 'imap.acme.example', port: 993, security: 'tls' }, smtp: { host: 'smtp.acme.example', port: 465, security: 'tls' } };
    return (await person.agent.post(`/v1/workspaces/${this.ws}/plugins/accounts/imap`).send(form).expect(201)).body.id;
  }

  /** A person's own Notion, connected in the browser. */
  private async addNotion(person: Person, account: string): Promise<string> {
    const flow = (await person.agent.post(`/v1/workspaces/${this.ws}/plugins/accounts/connect`).send({ provider: 'notion', owner: 'me' }).expect(201)).body as Json;
    const path = (url: string) => `${new URL(url).pathname}${new URL(url).search}`;
    const tab = await this.t.browser().get(`${path(flow.url)}?${new URLSearchParams({ account })}`).expect(302);
    await this.t.browser().get(path(tab.headers.location!)).expect(302);
    return (await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body.account.id;
  }

  // --- runs -------------------------------------------------------------------------------------

  emit(runId: string, type: string, data: Json = {}): Promise<unknown> {
    return this.t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  }

  async statusOf(runId: string): Promise<string> {
    return (await this.t.db.query(`SELECT status FROM runs WHERE id = $1`, [runId])).rows[0].status;
  }

  async newChat(person: Person = this.alex, title = 'Export emails'): Promise<string> {
    return (await person.agent.post(`/v1/workspaces/${this.ws}/chats`).send({ title }).expect(201)).body.id;
  }

  /** A run in a chat (a new one of theirs unless given), at work. */
  async chatRun(person: Person = this.alex, chatId?: string, content = 'Write to everyone who asked about exports'): Promise<WritingRun> {
    const chat = chatId ?? (await this.newChat(person));
    const { runId } = (await person.agent.post(`/v1/chats/${chat}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body;
    return this.atWork(runId, chat, null);
  }

  /** A run on a task of a team Alex is alone in, so it may use Alex's own accounts. */
  async taskRun(taskId?: string, body: Json = {}): Promise<WritingRun> {
    const id = taskId ?? (await this.newTask());
    const run = (await this.alex.agent.post(`/v1/tasks/${id}/runs?workspaceId=${this.ws}`).send({ agent: 'otterflo', ...body }).expect(201)).body;
    return this.atWork(run.id, null, id);
  }

  async newTask(title = 'Follow up on exports'): Promise<string> {
    const team = (await this.alex.agent.post(`/v1/workspaces/${this.ws}/teams`).send({ name: `Founders ${Math.random().toString(36).slice(2, 8)}`, color: 'indigo' }).expect(201)).body;
    return (await this.alex.agent.post(`/v1/workspaces/${this.ws}/tasks`).send({ teamId: team.id, title }).expect(201)).body.id;
  }

  /** The runner takes the run, and its agent connects. */
  async atWork(runId: string, chatId: string | null, taskId: string | null): Promise<WritingRun> {
    await this.emit(runId, 'run.started');
    await eventually(async () => ((await this.statusOf(runId)) === 'running' ? true : undefined));
    return { id: runId, chatId, taskId, client: await this.agentOf(runId) };
  }

  /** The runner says the run is over. */
  async finish(run: Pick<WritingRun, 'id'>): Promise<void> {
    await this.emit(run.id, 'run.finished', { status: 'finished', summary: 'Asked.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await this.statusOf(run.id)) === 'finished' ? true : undefined));
  }

  /** The run's agent, on a connection of its own. */
  async agentOf(runId: string): Promise<Client> {
    const context = (await (await fetch(`${this.t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    return this.connectAgent('otterflo-agent', '/internal/mcp', context.mcp.token);
  }

  /** An agent on a person's own computer, signed in with a key of theirs. */
  async localAgent(person: Person, name = 'claude-code'): Promise<Client> {
    const { key } = (await person.agent.post(`/v1/workspaces/${this.ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body;
    return this.connectAgent(name, '/mcp', key);
  }

  private async connectAgent(name: string, path: string, token: string): Promise<Client> {
    const client = new Client({ name, version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${this.t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    this.clients.push(client);
    return client;
  }

  // --- what the agent does ------------------------------------------------------------------------

  async tool(client: Client, name: string, args: Json): Promise<Answer> {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    const text = result.content[0]?.text ?? '';
    let body: Json | null = null;
    try {
      body = JSON.parse(text) as Json;
    } catch {
      body = null;
    }
    return { result, body, text };
  }

  /** An email from Alex's mailbox, which asks first. */
  email(client: Client, input: Json = {}, more: Json = {}): Promise<Answer> {
    return this.tool(client, 'run_plugin_api', { api: 'imap.send', plugin: MAILBOX, input: { ...EMAIL, ...input }, ...more });
  }

  /** An email that nobody answers while its agent waits: its card's id. */
  async waitingEmail(client: Client, subject: string, more: Json = {}): Promise<string> {
    const { body, text } = await this.email(client, { subject }, more);
    if (body?.status !== 'waiting') throw new Error(`The email "${subject}" doesn't wait: ${text}`);
    return body.approvalId as string;
  }

  /** The newest card of a run (or a local agent's, with null) that waits, other than these. */
  waitingCard(runId: string | null, except: readonly string[] = [], person: Person = this.alex): Promise<Json> {
    return eventually(async () => (await this.cards(person)).find((card) => card.runId === runId && card.tool === 'run_plugin_api' && !except.includes(card.id)));
  }

  // --- what a person sees and does ------------------------------------------------------------------

  async cards(person: Person = this.alex, query = '?status=pending'): Promise<Json[]> {
    return (await person.agent.get(`/v1/workspaces/${this.ws}/approvals${query}`).expect(200)).body;
  }

  async card(id: string, person: Person = this.alex): Promise<Json> {
    return (await person.agent.get(`/v1/approvals/${id}`).expect(200)).body;
  }

  answer(id: string, body: Json, person: Person = this.alex) {
    return person.agent.post(`/v1/approvals/${id}`).send(body);
  }

  /** A card's outcome, once it is this state. */
  outcome(id: string, state: string): Promise<Json> {
    return eventually(async () => {
      const { outcome } = await this.card(id);
      return outcome?.state === state ? (outcome as Json) : undefined;
    });
  }

  /** The subjects that went out, oldest first. */
  subjects(): string[] {
    return this.mail.sent.map((mail) => mail.subject);
  }
}
