// The agents' tools for runs that start runs (contracts/agent-swarms.md, "The MCP tools"), decision
// cards ("Asking the person"), In flight and a lead that stays, end to end over MCP. Leads are scripted:
// the test plays the runner (it reads contexts, writes events and calls turn-ended) and the agent (it
// calls the tools with the run's token). GitHub is the fake provider. No model and no sandbox.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
const INSTALLATION = '9071';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key?: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }>; _meta?: Json };

const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const toFields = (flat: string[]): Record<string, string> => Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));

describe("the agents' tools, decision cards and In flight (e2e)", () => {
  let t: TestApp;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let engineering: Json;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;
  const clients: Client[] = [];

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = async (method: string, path: string, body?: Json) => {
    const res = await fetch(`${t.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  };
  const contextOf = async (runId: string) => (await internal('GET', `/internal/runs/${runId}/context`)).body;
  const turnEnded = (runId: string, turn: number) =>
    internal('POST', `/internal/runs/${runId}/turn-ended`, { turn, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 30 * turn }, spentCents: 0, summary: null });
  const run = async (runId: string, person: Person = alex) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined), 15_000);
  const storedEvents = async (runId: string): Promise<Array<{ type: string; data: Json }>> =>
    (await t.db.query(`SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 ORDER BY "seq"`, [runId])).rows;
  const eventOf = (runId: string, type: string) => eventually(async () => (await storedEvents(runId)).find((event) => event.type === type), 15_000);
  const controls = async (runId: string) => (await t.redis.xrange('otterflo:run-control', '-', '+')).map(([, fields]) => toFields(fields)).filter((f) => f.runId === runId);
  const finish = async (runId: string, summary = 'Done.') => {
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: { inputTokens: 10, outputTokens: 5, costCents: 12 }, changedFiles: [] });
    await eventually(async () => ((await run(runId)).finishedAt ? true : undefined), 15_000);
  };
  const newTask = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title }).expect(201)).body.id as string;
  /** A task run at work, as its runner would start it. */
  const startTaskLead = async (taskId: string) => {
    const lead = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body as Json;
    await contextOf(lead.id);
    await emit(lead.id, 'run.started', {});
    await waitForStatus(lead.id, 'running');
    return lead.id as string;
  };
  /** A chat run at work: its first message, and the runner's start. */
  const startChatLead = async (title: string, content: string) => {
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await contextOf(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    return { chatId, runId };
  };
  const connect = async (url: string, token: string, name = 'otterflo-agent') => {
    const client = new Client({ name, version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  /** An MCP client on a run's token, as its agent reaches the server from its sandbox. */
  const agentOf = async (runId: string) => connect(`${t.url}/internal/mcp`, (await contextOf(runId)).mcp.token as string);
  const call = async (client: Client, name: string, args: Json = {}) => (await client.callTool({ name, arguments: args })) as ToolResult;
  const json = async (client: Client, name: string, args: Json = {}) => {
    const result = await call(client, name, args);
    if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const allow = (person: Person, tool: string) => person.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule: 'allowed', personal: true }).expect(200);
  const forget = (person: Person, tool: string) => person.agent.delete(`/v1/workspaces/${ws}/tool-rules/${tool}?personal=true`);
  /** Starts and writes run by default (Auto, contracts/agent-runs.md, "Run modes"): the tests of their cards set them to Ask. */
  const askFirst = (person: Person, tool: string) => person.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule: 'ask', personal: true }).expect(200);
  const pending = async (person: Person = alex) => (await person.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
  const messages = async (chatId: string) => (await alex.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201)).body;
    // Writes run without asking for Alex's runs; starting agents still asks unless a test allows it.
    for (const tool of ['write_file', 'restore_version', 'create_task', 'update_task']) await allow(alex, tool);

    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/web', { files: { 'README.md': '# Web\n' } });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/web', path: '/Engineering/web' }).expect(201);
    alex.key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key as string;
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  let lead: string;
  let leadTask: string;
  let leadToken: string;
  let started: Json;
  let leadAgent: Client;

  it("starts agents from a scripted task lead over MCP, after its person allowed the start card that shows what it starts", async () => {
    leadTask = await newTask('Rebuild the pricing page');
    lead = await startTaskLead(leadTask);
    leadToken = (await contextOf(lead)).mcp.token as string;
    leadAgent = await connect(`${t.url}/internal/mcp`, leadToken);
    const names = (await leadAgent.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['start_helpers', 'list_helpers', 'get_helper', 'get_helper_result', 'wait_for_helpers', 'message_helper', 'stop_helper', 'ask_person', 'ask_to_merge', 'close_card']));
    const startSchema = (await leadAgent.listTools()).tools.find((tool) => tool.name === 'start_helpers')!.inputSchema as Json;
    expect(Object.keys(startSchema.properties)).toEqual(['helpers']);

    // A start that can't start is refused before anyone is asked.
    const outside = await call(leadAgent, 'start_helpers', { helpers: [{ title: 'Elsewhere', instructions: 'No.', scope: { write: ['/General/plan.md'] } }] });
    expect(outside).toMatchObject({ isError: true, _meta: { otterflo: { error: 'scope_outside' } } });
    expect(await pending()).toEqual([]);

    // start_helpers on Ask: its card says what it would start, then the call goes on once allowed.
    await askFirst(alex, 'start_helpers');
    const call1 = call(leadAgent, 'start_helpers', {
      helpers: [
        { title: 'Pricing table copy', instructions: 'Write the copy.', scope: { write: ['/Engineering/pricing-copy'], shared: ['/Engineering/plan.md'] } },
        { title: 'Pricing FAQ', instructions: 'Answer the questions.', scope: { write: ['/Engineering/faq'] }, budget: { maxCostCents: 60 } },
      ],
    });
    const card = await eventually(async () => (await pending()).find((approval) => approval.tool === 'start_helpers'), 15_000);
    expect(card).toMatchObject({
      title: 'Start 2 subagents?',
      runId: lead,
      start: {
        helpers: [
          { title: 'Pricing table copy', team: 'Engineering', scope: { write: ['/Engineering/pricing-copy'], shared: ['/Engineering/plan.md'] }, agent: { id: 'otterflo' } },
          { title: 'Pricing FAQ', slice: { maxCostCents: 60 } },
        ],
        estimate: { helpers: 2 },
        pool: { maxCostCents: 500 },
        privateContext: null,
        words: expect.stringContaining('Start 2 subagents?'),
      },
      pullRequest: null,
    });
    await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    const result = await call1;
    expect(result.isError).toBeFalsy();
    started = JSON.parse(result.content[0]!.text);
    expect(started.started).toHaveLength(2);
    expect(started.swarm).toMatchObject({ going: 2, total: 2 });
    expect(started.note).toMatch(/^Started 2 helpers\. End your turn/);
  });

  it('lists, reads and messages its agents, says a working one has no result yet, and yields instead of waiting', async () => {
    const [copy, faq] = started.started as Json[];
    const listed = await json(leadAgent, 'list_helpers');
    expect(listed.helpers.map((helper: Json) => helper.helper)).toEqual([copy!.helper, faq!.helper]);
    expect((await json(leadAgent, 'list_helpers', { state: ['finished'] })).helpers).toEqual([]);
    expect(await json(leadAgent, 'get_helper', { helper: copy!.helper })).toMatchObject({ helper: copy!.helper, state: 'queued', recent: [] });
    expect(await call(leadAgent, 'get_helper', { helper: 'DEV-999' })).toMatchObject({ isError: true, _meta: { otterflo: { error: 'not_found' } } });
    const early = await call(leadAgent, 'get_helper_result', { helper: copy!.helper });
    expect(early.isError).toBe(true);
    expect(early.content[0]!.text).toBe(`${copy!.helper} is still working. Use wait_for_helpers.`);

    expect(await json(leadAgent, 'message_helper', { helper: copy!.helper, text: 'Keep it short.' })).toEqual({ delivered: 'queued', helper: copy!.helper });
    const waited = await json(leadAgent, 'wait_for_helpers');
    expect(waited).toMatchObject({ status: 'yield', message: expect.stringContaining('End your turn now') });
    await eventually(async () => ((await controls(lead)).some((control) => control.type === 'yield') ? true : undefined));
  });

  it("keeps a helper's MCP writes in its scope, its shared file to versions, and its lead out of its scope while it works", async () => {
    const [copy] = started.started as Json[];
    // The lead keeps the shared plan; a helper changes it only from the version it read.
    const plan = await json(leadAgent, 'write_file', { path: '/Engineering/plan.md', content: '# Plan\n' });
    const helper = await agentOf(copy!.run.id);
    expect((await helper.listTools()).tools.map((tool) => tool.name)).not.toContain('start_helpers');

    const outside = await call(helper, 'write_file', { path: '/Engineering/faq/questions.md', content: 'Mine now.' });
    expect(outside).toMatchObject({ isError: true, _meta: { otterflo: { error: 'scope_outside' } } });
    expect(outside.content[0]!.text).toBe('This helper may change only /Engineering/pricing-copy. Say what else needs changing in your summary.');
    expect(await json(helper, 'write_file', { path: '/Engineering/pricing-copy/table.md', content: '| Plan | Price |\n' })).toMatchObject({ created: true });
    expect((await call(helper, 'write_file', { path: '/Engineering/plan.md', content: '# Plan v2\n' })).content[0]!.text).toMatch(/shared with other helpers/);
    expect(await json(helper, 'write_file', { path: '/Engineering/plan.md', content: '# Plan v2\n', baseVersion: plan.version })).toMatchObject({ version: plan.version + 1 });

    const held = await call(leadAgent, 'write_file', { path: '/Engineering/pricing-copy/intro.md', content: 'Hello.' });
    expect(held).toMatchObject({ isError: true, _meta: { otterflo: { error: 'scope_held' } } });
    expect(held.content[0]!.text).toContain(`is ${copy!.helper}'s until it ends`);
  });

  it("stops one agent, reads another's result once it finished, and parks the lead, whose token is refused while it waits", async () => {
    const [copy, faq] = started.started as Json[];
    expect(await json(leadAgent, 'stop_helper', { helper: faq!.helper, reason: 'Not needed.' })).toEqual({ stopped: true, helper: faq!.helper });
    expect((await eventOf(faq!.run.id, 'run.stopped'))!.data).toBeTruthy();
    await eventually(async () => ((await json(leadAgent, 'get_helper', { helper: faq!.helper })).state === 'stopped' ? true : undefined), 15_000);
    expect(await call(leadAgent, 'stop_helper', { helper: faq!.helper })).toMatchObject({ isError: true, _meta: { otterflo: { error: 'ended' } } });

    expect((await turnEnded(lead, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(lead, 'waiting_helpers');
    // Its token works again once it is woken: until then it holds nothing (contracts/agent-swarms.md, "Run").
    const refused = await fetch(`${t.url}/internal/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${leadToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(refused.status).toBe(401);
    expect(((await refused.json()) as Json).error.message).toBe('This run is waiting for the agents it started.');

    await finish(copy!.run.id, 'Wrote the table copy.');
    await waitForStatus(lead, 'queued');
    expect((await eventOf(lead, 'run.woken'))!.data).toMatchObject({ reason: 'helpers' });
    await emit(lead, 'run.started', { turn: 2 });
    await waitForStatus(lead, 'running');
    leadAgent = await agentOf(lead);
    expect(await json(leadAgent, 'get_helper_result', { helper: copy!.helper })).toMatchObject({ helper: copy!.helper, status: 'finished', summary: 'Wrote the table copy.' });
    expect(await json(leadAgent, 'wait_for_helpers')).toMatchObject({ status: 'done', going: [] });
  });

  let chatId: string;
  let chatLead: string;
  let chatAgent: Client;

  it("asks its person with a card that holds nothing, parks at its turn's end, and wakes with the answer as their message", async () => {
    ({ chatId, runId: chatLead } = await startChatLead('Orbit launch', 'Get the Orbit post out.'));
    chatAgent = await agentOf(chatLead);
    const asked = await json(chatAgent, 'ask_person', {
      id: 'orbit-post',
      title: 'Publish the Orbit post?',
      summary: 'It reads well and the images are in place.',
      options: [{ label: 'Publish', primary: true }, { label: 'Hold for Monday' }],
    });
    expect(asked.card).toMatchObject({ id: 'orbit-post', status: 'asked' });
    expect(asked.note).toContain('(on orbit-post)');
    const card = (await pending()).find((approval) => approval.id === asked.card.approvalId)!;
    expect(card).toMatchObject({ tool: 'ask_person', title: 'Publish the Orbit post?', expiresAt: null, input: { id: 'orbit-post', options: [{ label: 'Publish', primary: true }, { label: 'Hold for Monday', primary: false }] } });
    // The run goes on: a card that holds nothing never puts it in waiting_approval.
    expect((await run(chatLead)).status).toBe('running');

    // Asking again with the same id replaces the older card.
    const again = await json(chatAgent, 'ask_person', { id: 'orbit-post', title: 'Publish the Orbit post today?', options: [{ label: 'Publish' }, { label: 'Hold for Monday' }] });
    const cards = await pending();
    expect(cards.some((approval) => approval.id === asked.card.approvalId)).toBe(false);
    const current = cards.find((approval) => approval.id === again.card.approvalId)!;
    expect(current.title).toBe('Publish the Orbit post today?');

    // A card to close: close_card closes the run's own, once.
    await json(chatAgent, 'ask_person', { id: 'tagline', title: 'Which tagline?', options: [{ label: 'Faster' }, { label: 'Simpler' }] });
    expect(await json(chatAgent, 'close_card', { id: 'tagline' })).toEqual({ closed: true, id: 'tagline' });
    expect((await call(chatAgent, 'close_card', { id: 'tagline' })).isError).toBe(true);

    expect((await turnEnded(chatLead, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(chatLead, 'waiting_helpers');
    // Not one of the card's answers, and it takes no Other: refused, the card waits on.
    await alex.agent.post(`/v1/approvals/${current.id}`).send({ decision: 'allow_once', message: 'Burn it' }).expect(400);
    await sam.agent.post(`/v1/approvals/${current.id}`).send({ decision: 'allow_once', message: 'Publish' }).expect(404);
    const answered = await alex.agent.post(`/v1/approvals/${current.id}`).send({ decision: 'allow_once', message: 'publish' }).expect(200);
    expect(answered.body).toMatchObject({ status: 'allowed', message: 'Publish' });
    await alex.agent.post(`/v1/approvals/${current.id}`).send({ decision: 'allow_once', message: 'Publish' }).expect(409);

    const said = await eventually(async () => (await messages(chatId)).find((message) => message.content === 'Publish (on orbit-post)'));
    expect(said).toMatchObject({ role: 'user', runId: chatLead, author: { userId: alex.userId } });
    await waitForStatus(chatLead, 'queued');
    expect((await eventOf(chatLead, 'run.woken'))!.data.reason).toBe('message');
    expect((await contextOf(chatLead)).swarm.wake.text).toContain('Alex Morgan sent a message while you waited:\n\nPublish (on orbit-post)');
  });

  it('takes a typed message that names an open card as its answer', async () => {
    await emit(chatLead, 'run.started', { turn: 2 });
    await waitForStatus(chatLead, 'running');
    chatAgent = await agentOf(chatLead);
    const asked = await json(chatAgent, 'ask_person', { id: 'launch-day', title: 'Which launch day?', options: [{ label: 'Tuesday' }, { label: 'Thursday' }], other: true });
    expect((await turnEnded(chatLead, 2)).body).toEqual({ next: 'park' });
    await waitForStatus(chatLead, 'waiting_helpers');
    await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'On launch-day: neither, make it Friday.' }).expect(201);
    const card = await eventually(async () => {
      const found = (await alex.agent.get(`/v1/approvals/${asked.card.approvalId}`).expect(200)).body as Json;
      return found.status === 'allowed' ? found : undefined;
    });
    expect(card.message).toBe('On launch-day: neither, make it Friday.');
    await waitForStatus(chatLead, 'queued');
  });

  it("replaces only its own person's open card with the same id in a shared chat, and keeps a run to 5 open cards", async () => {
    const shared = await startChatLead('Launch checklist', 'Ask me about the launch.');
    await alex.agent.put(`/v1/chats/${shared.chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const asked = await json(await agentOf(shared.runId), 'ask_person', { id: 'go', title: 'Go live?', options: [{ label: 'Go' }, { label: 'Wait' }] });
    // Alex's run ends; its card waits for Alex past it.
    await emit(shared.runId, 'run.finished', { status: 'finished', summary: 'Asked.', usage: ZERO, changedFiles: [] });
    await waitForStatus(shared.runId, 'finished');

    // Sam replies in the chat, and his own run asks with the same id: Alex's card is Alex's, and stays.
    const samRun = (await sam.agent.post(`/v1/chats/${shared.chatId}/messages`).send({ content: 'Ask me too.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    await contextOf(samRun);
    await emit(samRun, 'run.started', {});
    await waitForStatus(samRun, 'running');
    const samAgent = await agentOf(samRun);
    const his = await json(samAgent, 'ask_person', { id: 'go', title: 'Go live, Sam?', options: [{ label: 'Go' }, { label: 'Wait' }] });
    expect((await pending(alex)).map((approval) => approval.id)).toContain(asked.card.approvalId);
    expect((await pending(sam)).map((approval) => approval.id)).toContain(his.card.approvalId);

    // At most 5 open at once: a sixth is refused until one is answered or closed. Asking again with an open card's id replaces it.
    for (const id of ['a', 'b', 'c', 'd']) await json(samAgent, 'ask_person', { id, title: `Pick ${id}?`, options: [{ label: 'Yes' }] });
    const sixth = await call(samAgent, 'ask_person', { id: 'e', title: 'Pick e?', options: [{ label: 'Yes' }] });
    expect(sixth.isError).toBe(true);
    expect(sixth.content[0]!.text).toBe('This run has 5 cards waiting for answers. Close one with close_card, or wait for an answer, before you ask again.');
    expect(await json(samAgent, 'ask_person', { id: 'a', title: 'Pick a, again?', options: [{ label: 'Yes' }] })).toMatchObject({ card: { id: 'a', status: 'asked' } });
    await json(samAgent, 'close_card', { id: 'b' });
    expect(await json(samAgent, 'ask_person', { id: 'e', title: 'Pick e?', options: [{ label: 'Yes' }] })).toMatchObject({ card: { id: 'e', status: 'asked' } });
    expect((await pending(sam)).filter((approval) => approval.runId === samRun).map((approval) => approval.input.id).sort()).toEqual(['a', 'c', 'd', 'e', 'go']);
    // Sam's run closes its cards and ends, so nothing of it is in flight for him later.
    for (const id of ['a', 'c', 'd', 'e', 'go']) await json(samAgent, 'close_card', { id });
    await emit(samRun, 'run.finished', { status: 'finished', summary: 'Closed.', usage: ZERO, changedFiles: [] });
    await waitForStatus(samRun, 'finished');
  });

  /** Links a pull request to a conversation's branch, as Otterflo does when it opens one. */
  const linkPull = async (taskId: string, branch: string, number: number) => {
    const mount = (await t.db.query(`SELECT "id" FROM "repo_mounts" WHERE "workspace_id" = $1`, [ws])).rows[0].id as string;
    await t.db.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "task_id", "branch", "base_branch", "started_by", "pr_number", "pr_state")
       VALUES ($1, $2, $3, $4, 'main', $5, $6, 'open')
       ON CONFLICT ("mount_id", "task_id") DO UPDATE SET "branch" = EXCLUDED."branch", "pr_number" = EXCLUDED."pr_number", "pr_state" = 'open'`,
      [ws, mount, taskId, branch, alex.userId, number],
    );
  };

  it("asks to merge only its tree's own pull requests, never a fork's, and holds Merge to the base it asked with", async () => {
    const task = await newTask('Tidy the pricing copy');
    const asker = await startTaskLead(task);
    const agent = await agentOf(asker);
    const branch = `otterflo/${task}-tidy-the-pricing-copy`;
    fake.pushBranch('acme/web', branch, { files: { 'copy.md': 'v1' } });
    const head = () => fake.repos.get('acme/web')!.branches.get(branch)!.sha;

    // An outsider's pull request into main, from a branch of no conversation of this run's.
    fake.pushBranch('acme/web', 'fix-login-typo', { files: { 'login.md': 'v1' } });
    const outsider = fake.addPull('acme/web', { title: 'Fix login typo', head: 'fix-login-typo', author: 'outsider' });
    const refused = await call(agent, 'ask_to_merge', { repo: 'acme/web', number: outsider.number, headSha: fake.repos.get('acme/web')!.branches.get('fix-login-typo')!.sha });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain(`#${outsider.number} isn't a pull request from your conversation's branch or the branches of the agents it started, so you can't ask to merge it.`);
    // Its own branch, but a pull request Otterflo never linked to it: refused too.
    const unlinked = fake.addPull('acme/web', { title: 'Tidy the pricing copy', head: branch });
    expect((await call(agent, 'ask_to_merge', { repo: 'acme/web', number: unlinked.number, headSha: head() })).isError).toBe(true);
    // A fork's, even from a branch of the same name that Otterflo linked.
    const fork = fake.addPull('acme/web', { title: 'Tidy the pricing copy', head: branch, headRepo: 'outsider/web' });
    await linkPull(task, branch, fork.number);
    const forked = await call(agent, 'ask_to_merge', { repo: 'acme/web', number: fork.number, headSha: head() });
    expect(forked.content[0]!.text).toContain(`#${fork.number} comes from a fork, so Otterflo doesn't ask to merge it.`);
    await t.db.query(`DELETE FROM "github_task_branches" WHERE "workspace_id" = $1 AND "task_id" = $2`, [ws, task]);
    expect(await pending()).not.toEqual(expect.arrayContaining([expect.objectContaining({ tool: 'ask_to_merge', runId: asker })]));

    // Its own, linked: the card shows its branches and who opened it, and pins its base.
    const own = fake.addPull('acme/web', { title: 'Tidy the pricing copy', head: branch, author: 'otterflo-fake[bot]' });
    await linkPull(task, branch, own.number);
    const asked = await json(agent, 'ask_to_merge', { repo: 'acme/web', number: own.number, headSha: head() });
    const card = (await pending()).find((approval) => approval.id === asked.card.approvalId)!;
    expect(card.input).toMatchObject({ base: 'main' });
    expect(card.pullRequest).toMatchObject({ headBranch: branch, baseBranch: 'main', author: 'otterflo-fake[bot]', fromFork: false, blocked: null });
    // Someone points it at another base: Merge merges nothing, and the card says why.
    fake.pulls.find((one) => one.number === own.number)!.baseRef = 'release';
    const moved = await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(409);
    expect(moved.body.error.message).toBe('Its base changed from main to release since it was asked: ask again.');
    expect(fake.merges.filter((merge) => merge.number === own.number)).toEqual([]);
    await alex.agent.post(`/v1/runs/${asker}/stop`).expect(202);
  });

  it('merges through the fake GitHub only while the head is the one asked about, and Merge all answers each card', async () => {
    const task = await newTask('Ship the pricing page');
    const merger = await startTaskLead(task);
    const agent = await agentOf(merger);
    // An agent it starts, whose branch's pull request it asks to merge too.
    await allow(alex, 'start_helpers');
    const helpers = await json(agent, 'start_helpers', { helpers: [{ title: 'Pricing FAQ', instructions: 'Write it.', scope: { write: ['/Engineering/faq'] } }] });
    await forget(alex, 'start_helpers');
    fake.pushBranch('acme/web', 'otterflo/pricing', { files: { 'pricing.md': 'v1' } });
    const pull = fake.addPull('acme/web', { title: 'Pricing page', head: 'otterflo/pricing' });
    await linkPull(task, 'otterflo/pricing', pull.number);
    const firstHead = fake.repos.get('acme/web')!.branches.get('otterflo/pricing')!.sha;

    const asked = await json(agent, 'ask_to_merge', { repo: 'acme/web', number: pull.number, headSha: firstHead, summary: 'Checks pass.' });
    expect(asked.card).toMatchObject({ id: `acme/web#${pull.number}`, status: 'asked', pullRequest: { title: 'Pricing page', state: 'open', blocked: null } });
    const card = (await pending()).find((approval) => approval.id === asked.card.approvalId)!;
    expect(card).toMatchObject({ tool: 'ask_to_merge', title: `Merge #${pull.number} Pricing page?`, pullRequest: { repo: 'acme/web', number: pull.number, state: 'open', blocked: null } });

    // Someone pushes again: Merge merges nothing, and the card says why.
    fake.pushBranch('acme/web', 'otterflo/pricing', { files: { 'pricing.md': 'v2' } });
    const refused = await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(409);
    expect(refused.body.error.message).toBe(`The head moved past ${firstHead.slice(0, 7)}.`);
    expect(fake.merges).toEqual([]);
    expect((await alex.agent.get(`/v1/approvals/${card.id}`).expect(200)).body).toMatchObject({ status: 'pending', pullRequest: { blocked: `The head moved past ${firstHead.slice(0, 7)}.` } });

    // Asked again at the new head (it replaces the old card), and a second pull request: Merge all answers each.
    const secondHead = fake.repos.get('acme/web')!.branches.get('otterflo/pricing')!.sha;
    const again = await json(agent, 'ask_to_merge', { repo: 'acme/web', number: pull.number, headSha: secondHead });
    fake.pushBranch('acme/web', 'otterflo/faq', { files: { 'faq.md': 'v1' } });
    const other = fake.addPull('acme/web', { title: 'Pricing FAQ', head: 'otterflo/faq' });
    await linkPull(helpers.started[0].helper, 'otterflo/faq', other.number);
    const otherCard = await json(agent, 'ask_to_merge', { path: '/Engineering/web', number: other.number, headSha: fake.repos.get('acme/web')!.branches.get('otterflo/faq')!.sha });
    expect((await pending()).filter((approval) => approval.tool === 'ask_to_merge').map((approval) => approval.id).sort()).toEqual([again.card.approvalId, otherCard.card.approvalId].sort());
    const merged = await Promise.all(
      [again.card.approvalId, otherCard.card.approvalId].map((id) => alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'always_allow' }).expect(200)),
    );
    expect(merged.map((answer) => answer.body)).toEqual([
      expect.objectContaining({ status: 'allowed', decision: 'allow_once', message: 'Merged', pullRequest: expect.objectContaining({ state: 'merged' }) }),
      expect.objectContaining({ status: 'allowed', decision: 'allow_once', message: 'Merged' }),
    ]);
    expect(fake.merges.map((merge) => [merge.number, merge.sha, merge.message])).toEqual(
      expect.arrayContaining([
        [pull.number, secondHead, 'Merged by Otterflo for Alex Morgan.'],
        [other.number, expect.any(String), 'Merged by Otterflo for Alex Morgan.'],
      ]),
    );
    // Their branches say so at once, without waiting for GitHub's webhook.
    const states = await t.db.query(`SELECT "pr_state", "head_sha", "merged_at" FROM "github_task_branches" WHERE "workspace_id" = $1 AND "pr_number" = ANY($2::int[]) ORDER BY "pr_number"`, [ws, [pull.number, other.number]]);
    expect(states.rows).toEqual([
      { pr_state: 'merged', head_sha: secondHead, merged_at: expect.any(Date) },
      { pr_state: 'merged', head_sha: expect.any(String), merged_at: expect.any(Date) },
    ]);
    // Always allow counts as Allow once: nothing allows merges from now on.
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as Json;
    expect(JSON.stringify(rules)).not.toContain('"merge_pull_request","rule":"allowed"');

    // The answers reach the run at its turn's end: it parks, and the first answer wakes it.
    expect((await turnEnded(merger, 1)).body).toEqual({ next: 'park' });
    await waitForStatus(merger, 'queued');
    expect((await contextOf(merger)).swarm.wake.text).toMatch(/Merged acme\/web#\d+ \(on acme\/web#\d+\)/);
  });

  it("shows the person everything their agents carry: cards, leads, their conversations' pull requests and their runs", async () => {
    const task = await newTask('Pricing launch');
    const inFlightLead = await startTaskLead(task);
    await allow(alex, 'start_helpers');
    const agent = await agentOf(inFlightLead);
    const answer = await json(agent, 'start_helpers', { helpers: [{ title: 'Launch checklist', instructions: 'List it.', scope: { write: ['/Engineering/checklist'] } }] });
    await forget(alex, 'start_helpers');
    await json(agent, 'ask_person', { id: 'go', title: 'Go live?', options: [{ label: 'Go' }, { label: 'Wait' }] });
    const mount = (await t.db.query(`SELECT "id" FROM "repo_mounts" WHERE "workspace_id" = $1`, [ws])).rows[0].id as string;
    fake.pushBranch('acme/web', `otterflo/${task}-pricing-launch`, { files: { 'launch.md': 'v1' } });
    const branchHead = fake.repos.get('acme/web')!.branches.get(`otterflo/${task}-pricing-launch`)!.sha;
    const opened = fake.addPull('acme/web', { title: 'Pricing launch', head: `otterflo/${task}-pricing-launch` });
    fake.setChecks('acme/web', branchHead, [{ name: 'test', status: 'completed', conclusion: 'success', url: null }]);
    await t.db.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "task_id", "branch", "base_branch", "started_by", "pr_number", "pr_url", "pr_title", "pr_state", "head_sha", "watch")
       VALUES ($1, $2, $3, $4, 'main', $5, $6, $7, 'Pricing launch', 'open', $8, true)`,
      [ws, mount, task, `otterflo/${task}-pricing-launch`, alex.userId, opened.number, opened.url, branchHead],
    );

    const inFlight = (await alex.agent.get(`/v1/workspaces/${ws}/in-flight`).expect(200)).body as Json;
    expect(inFlight.cards.length).toBeGreaterThan(0);
    const times = inFlight.cards.map((card: Json) => new Date(card.createdAt).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(inFlight.cards.some((card: Json) => card.tool === 'ask_person' && card.input.id === 'go')).toBe(true);
    const leadRow = inFlight.leads.find((row: Json) => row.lead?.id === inFlightLead);
    expect(leadRow).toMatchObject({
      swarm: { id: answer.swarm.id },
      lead: { id: inFlightLead, title: 'Pricing launch', status: 'running', swarm: { id: answer.swarm.id } },
      agent: { id: 'otterflo', name: 'Otterflo' },
      device: null,
      helpers: [{ helper: answer.started[0].helper, state: 'queued' }],
    });
    expect(inFlight.pullRequests).toEqual(
      expect.arrayContaining([{ mountId: mount, repo: 'acme/web', number: opened.number, title: 'Pricing launch', url: opened.url, checks: 'passing', watch: { on: true }, from: { kind: 'task', id: task, title: 'Pricing launch' } }]),
    );
    expect(inFlight.runs.map((row: Json) => row.id)).toContain(inFlightLead);
    expect(inFlight.runs.every((row: Json) => row.startedBy.userId === alex.userId)).toBe(true);

    const theirs = (await sam.agent.get(`/v1/workspaces/${ws}/in-flight`).expect(200)).body as Json;
    expect(theirs).toEqual({ cards: [], leads: [], pullRequests: [], runs: [] });
    const outsider = await t.signUp('Dana Brooks');
    expect([403, 404]).toContain((await outsider.agent.get(`/v1/workspaces/${ws}/in-flight`)).status);
  });

  it("names a pull request's repo by its mount only while its person can open the folder", async () => {
    const mount = (await t.db.query(`SELECT "id" FROM "repo_mounts" WHERE "workspace_id" = $1`, [ws])).rows[0].id as string;
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body as Json;
    const branch = `otterflo/chat-${chat.id.slice(0, 8)}-currency-switch`;
    fake.pushBranch('acme/web', branch, { files: { 'currency.md': 'v1' } });
    const opened = fake.addPull('acme/web', { title: 'Switch currencies', head: branch });
    await t.db.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "chat_id", "branch", "base_branch", "started_by", "pr_number", "pr_url", "pr_title", "pr_state")
       VALUES ($1, $2, $3, $4, 'main', $5, $6, $7, 'Switch currencies', 'open')`,
      [ws, mount, chat.id, branch, sam.userId, opened.number, opened.url],
    );
    const pulls = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/in-flight`).expect(200)).body as Json).pullRequests as Json[];
    // Sam isn't in Engineering: the pull request is his, its page isn't his to open.
    expect(await pulls(sam)).toEqual([expect.objectContaining({ mountId: null, repo: 'acme/web', number: opened.number, url: opened.url })]);
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${engineering.id}/members`).send({ userId: sam.userId }).expect(204);
    expect(await pulls(sam)).toEqual([expect.objectContaining({ mountId: mount, number: opened.number })]);
    await sam.agent.get(`/v1/plugins/repos/${mount}/pull-requests/${opened.number}`).expect(200);
    // His chat's pull request is nobody else's, an owner's neither.
    expect((await pulls(alex)).some((row) => row.number === opened.number)).toBe(false);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${engineering.id}/members/${sam.userId}`).expect(204);
    expect((await pulls(sam))[0]).toMatchObject({ mountId: null });
  });

  it('pins a lead that stays in the chat list, and lets it keep its plan file without asking', async () => {
    const standing = await startChatLead('Spring launch', 'Run the spring launch with a few agents.');
    const agent = await agentOf(standing.runId);
    await allow(alex, 'start_helpers');
    const answer = await json(agent, 'start_helpers', { helpers: [{ title: 'Launch emails', instructions: 'Write them.', team: 'Engineering', scope: { write: ['/Engineering/emails'] } }] });
    await forget(alex, 'start_helpers');
    // The chat's own file, by its id: no other chat has it, whatever their titles.
    const plan = `/Private/plans/Spring launch (${standing.chatId}).md`;
    expect(answer.plan).toBe(plan);
    expect(answer.note).toContain(`Keep your plan in ${plan}`);

    const listed = async () => ((await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).find((chat) => chat.id === standing.chatId)!;
    expect((await listed()).lead).toEqual({ plan: null, going: 1, total: 1, needsYou: 0 });

    // write_file asks for Alex now (their own Ask), except for the plan file: Allowed for that one file.
    await askFirst(alex, 'write_file');
    try {
      expect(await json(agent, 'write_file', { path: plan, content: '# Spring launch\n\n- Emails: DEV agent\n' })).toMatchObject({ created: true });
      const read = (await call(agent, 'read_file', { path: plan })) as ToolResult;
      expect(read.content[1]?.text).toBe('# Spring launch\n\n- Emails: DEV agent\n');
      // As base64 too, where read_file reads it (fetch_file, contracts/builtin-agent.md).
      const whole = await json(agent, 'read_file', { path: plan, as: 'base64' });
      expect(Buffer.from(whole.contentBase64 as string, 'base64').toString('utf8')).toBe('# Spring launch\n\n- Emails: DEV agent\n');
      // Only that file of My files: the run reaches no other, the old title-only name included.
      expect((await call(agent, 'read_file', { path: '/Private/notes.md' })).isError).toBe(true);
      expect((await call(agent, 'read_file', { path: '/Private/plans/Spring launch.md' })).isError).toBe(true);
    } finally {
      await allow(alex, 'write_file');
    }
    expect((await listed()).lead).toEqual({ plan, going: 1, total: 1, needsYou: 0 });
    // Other chats stay ordinary.
    expect(((await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body as Json[]).filter((chat) => chat.lead).map((chat) => chat.id)).toContain(standing.chatId);
  });

  it("keeps a plan file to its own chat: a chat of the same title reads none of it, and its run that leads no agents, or a shared chat's lead, asks to write it", async () => {
    const first = (await alex.agent.get(`/v1/workspaces/${ws}/chats`).expect(200)).body.find((chat: Json) => chat.title === 'Spring launch' && chat.lead) as Json;
    const firstPlan = `/Private/plans/Spring launch (${first.id}).md`;
    // Another chat with the same title: its run reaches its own plan file, never the first chat's.
    const same = await startChatLead('Spring launch', 'What did the other chat plan?');
    const sameAgent = await agentOf(same.runId);
    expect((await call(sameAgent, 'read_file', { path: firstPlan })).isError).toBe(true);
    expect((await call(sameAgent, 'write_file', { path: firstPlan, content: 'Mine now.' })).isError).toBe(true);
    const ownPlan = `/Private/plans/Spring launch (${same.chatId}).md`;
    expect(ownPlan).not.toBe(firstPlan);

    await askFirst(alex, 'write_file');
    try {
      // It started no agents, so its plan file follows write_file's rule: Ask, here.
      const writing = call(sameAgent, 'write_file', { path: ownPlan, content: '# Plan\n' });
      const card = await eventually(async () => (await pending()).find((approval) => approval.runId === same.runId && approval.tool === 'write_file'), 15_000);
      expect(card.input).toMatchObject({ path: ownPlan });
      await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(200);
      expect((await writing).isError).toBe(true);

      // Once shared, others in the chat can steer its lead: the plan file asks there too.
      const shared = await startChatLead('Launch retro', 'Run the launch retro with an agent.');
      await alex.agent.put(`/v1/chats/${shared.chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
      const lead = await agentOf(shared.runId);
      await allow(alex, 'start_helpers');
      await json(lead, 'start_helpers', { helpers: [{ title: 'Retro notes', instructions: 'Collect them.', team: 'Engineering', scope: { write: ['/Engineering/retro'] } }] });
      await askFirst(alex, 'start_helpers');
      const sharedPlan = `/Private/plans/Launch retro (${shared.chatId}).md`;
      const sharedWrite = call(lead, 'write_file', { path: sharedPlan, content: '# Retro\n' });
      const sharedCard = await eventually(async () => (await pending()).find((approval) => approval.runId === shared.runId && approval.tool === 'write_file'), 15_000);
      expect(sharedCard.input).toMatchObject({ path: sharedPlan });
      await alex.agent.post(`/v1/approvals/${sharedCard.id}`).send({ decision: 'allow_once' }).expect(200);
      expect(JSON.parse((await sharedWrite).content[0]!.text)).toMatchObject({ created: true });
    } finally {
      await allow(alex, 'write_file');
    }
  });

  it("gives a local agent the tools with swarm and pool, holds its wait, and keeps its helpers' cards from check_approval", async () => {
    await allow(alex, 'start_helpers');
    const local = await connect(`${t.url}/mcp`, alex.key!, 'claude-code');
    const schema = (await local.listTools()).tools.find((tool) => tool.name === 'start_helpers')!.inputSchema as Json;
    expect(Object.keys(schema.properties).sort()).toEqual(['helpers', 'pool', 'swarm']);
    expect((await local.listTools()).tools.map((tool) => tool.name)).not.toContain('ask_person');
    const answer = await json(local, 'start_helpers', {
      helpers: [{ title: 'Changelog', instructions: 'Write it.', team: 'Engineering', scope: { write: ['/Engineering/changelog'] } }],
      pool: { maxCostCents: 300, maxMinutes: 60 },
    });
    await forget(alex, 'start_helpers');
    expect(answer.note).toContain('Call wait_for_helpers');
    const helper = answer.started[0] as Json;
    expect((await run(helper.run.id)).helper.lead).toMatchObject({ runId: null, connectionId: null, kind: 'local' });

    // The helper asks its person: the card carries its run and its lead, and check_approval is the helper's alone.
    const approvalId = '3f7c2a10-0000-4000-8000-00000000c0de';
    await emit(helper.run.id, 'run.started', {});
    await emit(helper.run.id, 'approval.requested', { approval: { id: approvalId, tool: 'git_push', title: 'Push 1 commit', details: 'Otterflo wants to push.', input: {} } });
    const card = await eventually(async () => (await pending()).find((approval) => approval.id === approvalId));
    expect(card).toMatchObject({ run: { kind: 'task', taskId: helper.helper }, lead: { runId: null, connectionId: null, kind: 'local' } });
    const checked = await call(local, 'check_approval', { approvalId });
    expect(checked.isError).toBe(true);
    expect(checked.content[0]!.text).toBe(`There's no approval card ${approvalId} of yours to wait on here.`);
    await alex.agent.post(`/v1/approvals/${approvalId}`).send({ decision: 'allow_once' }).expect(200);

    // wait_for_helpers holds until the helper is done. Here its run ends a moment before its hook keeps the result
    // (the run's row says finished, no hook yet): the wait reads the run, and get_helper_result keeps the result on read.
    const waiting = json(local, 'wait_for_helpers', { swarm: answer.swarm.id, helpers: [helper.helper] });
    await t.db.query(`UPDATE "runs" SET "status" = 'finished', "finished_at" = now(), "summary" = 'Wrote it.' WHERE "id" = $1`, [helper.run.id]);
    expect(await waiting).toMatchObject({ status: 'done', going: [], ended: [{ helper: helper.helper, state: 'finished' }] });
    expect(await json(local, 'get_helper_result', { helper: helper.helper })).toMatchObject({ status: 'finished', summary: 'Wrote it.' });
  });
});
