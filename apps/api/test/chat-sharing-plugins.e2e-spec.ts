// App accounts in shared chats (contracts/chat-sharing.md, "Plugins"), with the fake Otterflo Cloud: no
// call leaves the test. The suite plays the runner (a chat run's events, and its MCP calls on its
// run token) and the browser (connecting accounts through the fake consent screen).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

const KEY = 'ofck_test_sharing_0001abcd';
const ADMIN_EMAIL = serverAdminEmail();
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const RUN_TOOL = { name: 'run_plugin_api', server: 'otterflo' };

function parseSse(text: string): Array<{ id: number; event: string; data: Json }> {
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length)
    .map((lines) => {
      const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
      return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
    });
}

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('app accounts in shared chats (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: the workspace's Sample App account is his to connect. */
  let alex: Person;
  /** Member, in Sales: his own Notion. */
  let sam: Person;
  /** Admin: sees Sam's Notion as a row in Settings, never what it holds. */
  let dana: Person;
  /** Member, General only. */
  let riley: Person;
  let general: Json;
  let sales: Json;
  let samNotion: string;
  /** The workspace's Sample App account, for General. */
  let shared: { id: string; handle: string };
  let chatId: string;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const connect = async (person: Person, body: Json, account: string): Promise<string> => {
    const flow = (await person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send(body).expect(201)).body as Json;
    const tab = await t.browser().get(`${path(flow.url)}?account=${encodeURIComponent(account)}`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    return ((await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body as Json).account.id as string;
  };
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const run = async (runId: string, person: Person = sam) => (await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  const waitForStatus = (runId: string, status: string) => eventually(async () => ((await run(runId)).status === status ? true : undefined));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const events = async (person: Person, runId: string) => {
    const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
    expect(res.status).toBe(200);
    return parseSse(await res.text());
  };
  const step = async (person: Person, runId: string, type: string, stepId: string) => (await events(person, runId)).find((e) => e.event === type && e.data.stepId === stepId)!.data;
  const messagesOf = async (person: Person, runId: string) =>
    ((await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).filter((m) => m.role === 'assistant' && m.runId === runId);
  const ask = async (person: Person, content: string) =>
    (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
  /** A chat run going, with an MCP client on its run token, as the runner would have. */
  const started = async (runId: string): Promise<Client> => {
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await waitForStatus(runId, 'running');
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    return client;
  };
  /** One plugin call as a step: `step.started` (as the runner sends it), the call, then `step.finished` with what it said. */
  const call = async (client: Client, runId: string, stepId: string, args: Json) => {
    await emit(runId, 'step.started', { stepId, tool: RUN_TOOL, title: `Run ${args.api}`, input: args });
    const result = (await client.callTool({ name: 'run_plugin_api', arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBeFalsy();
    await emit(runId, 'step.finished', { stepId, status: 'ok', summary: `${args.api}: 1 result` });
  };
  const finish = async (runId: string, text: string, summary: string) => {
    await emit(runId, 'message.completed', { text });
    await emit(runId, 'run.finished', { status: 'finished', summary, usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    riley = await join(await t.signUp('Riley Hayes'), 'member');
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: sam.userId }).expect(204);

    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Morgan Reed', ADMIN_EMAIL), KEY, { models: false });
    samNotion = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam.taylor@acme.example');
    const keyed = (await alex.agent
      .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
      .send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: general.id, folder: null }], apiKey: 'sample-key-acme-sharing-0001' })
      .expect(201)).body as Json;
    shared = { id: keyed.id, handle: keyed.handle };

    chatId = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Trial follow-ups' }).expect(201)).body.id;
    await sam.agent
      .put(`/v1/chats/${chatId}/members`)
      .send({ people: [{ userId: riley.userId, access: 'reply' }, { userId: dana.userId, access: 'view' }] })
      .expect(200);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  let mailRun: string;

  it("hides what an agent read through someone's own account from everyone else, owners and admins included", async () => {
    mailRun = await ask(sam, 'Who replied to the trial emails?');
    const client = await started(mailRun);
    await call(client, mailRun, 'g1', { api: 'notion.search', plugin: 'sam.taylor@acme.example', input: { query: 'trial' } });
    // The call recorded its account before it ran: `plugin.used`, a step named `plugin`.
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_roots WHERE run_id = $1 AND ref = 'plugin'`, [mailRun])).rowCount ? true : undefined));
    expect((await t.db.query(`SELECT plugins FROM run_roots WHERE run_id = $1 AND ref = 'plugin'`, [mailRun])).rows[0].plugins).toEqual([samNotion]);
    // A page waits for Sam on a card that shows exactly what goes out; he says Not now.
    const held = client.callTool({
      name: 'run_plugin_api',
      arguments: { api: 'notion.pages.create', plugin: 'sam.taylor@acme.example', input: { parent: { page_id: 'calls' }, properties: { title: 'Globex on Thursday: See you at 10.' } } },
    });
    const card = await eventually(async () => ((await sam.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === mailRun));
    expect(card.plugin.preview).toMatchObject({ kind: 'fields', rows: [{ label: 'parent' }, { label: 'properties', value: '{"title":"Globex on Thursday: See you at 10."}' }] });
    await sam.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'deny' }).expect(200);
    await held;
    await finish(mailRun, 'Riley at Globex replied: they want a call on Thursday.', 'Found 1 reply.');

    for (const reader of [riley, dana]) {
      expect(await step(reader, mailRun, 'step.started', 'g1')).toEqual({ stepId: 'g1', hidden: true, plugin: "Sam's Notion", seq: expect.any(Number) });
      expect(await step(reader, mailRun, 'step.finished', 'g1')).toEqual({ stepId: 'g1', status: 'ok', hidden: true, plugin: "Sam's Notion", seq: expect.any(Number) });
      const stream = await events(reader, mailRun);
      // The API's own record never reaches a client, nor the step's.
      expect(stream.map((e) => e.event)).not.toContain('plugin.used');
      expect(JSON.stringify(stream)).not.toContain('pluginUses');
      expect(JSON.stringify(stream)).not.toContain('Globex');
      expect(JSON.stringify(stream)).not.toContain('See you at 10');
      // The card shows whom it waited for and how it ended, never what would have gone out.
      const asked = stream.find((e) => e.event === 'approval.requested')!.data.approval;
      expect(asked).toMatchObject({ id: card.id, hidden: true, plugins: ["Sam's Notion"], requestedFor: { userId: sam.userId } });
      for (const field of ['tool', 'title', 'details', 'input', 'plugin']) expect(asked).not.toHaveProperty(field);
      expect(stream.find((e) => e.event === 'message.completed')!.data).toMatchObject({ hidden: true, sources: [], dataSources: [], plugins: ["Sam's Notion"] });
      expect(stream.find((e) => e.event === 'run.finished')!.data).toMatchObject({ summary: null, hidden: true, plugins: ["Sam's Notion"] });
      expect(await messagesOf(reader, mailRun)).toEqual([expect.objectContaining({ content: '', hidden: true, plugins: ["Sam's Notion"] })]);
      expect((await run(mailRun, reader)).summary).toBeNull();
    }

    // Sam, whose account it is, sees it all.
    expect(await step(sam, mailRun, 'step.started', 'g1')).toMatchObject({ title: 'Run notion.search', tool: RUN_TOOL });
    expect((await messagesOf(sam, mailRun))[0]!.content).toBe('Riley at Globex replied: they want a call on Thursday.');
    expect((await run(mailRun)).summary).toBe('Found 1 reply.');

    const check = (await sam.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [riley.userId] }).expect(200)).body as Json;
    // Share-check counts what it would hide: the call's step, the card and the agent's message.
    expect(check.people[0]).toMatchObject({ hidden: [], dataSources: [], plugins: [{ accountId: samNotion, name: "Sam's Notion", items: 3 }] });

    // Search finds the message for Sam only.
    const found = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search`).query({ q: 'Globex', kind: 'chat' }).expect(200)).body.results as Json[]).length;
    await eventually(async () => ((await found(sam)) > 0 ? true : undefined));
    expect(await found(riley)).toBe(0);
  });

  it('shows what an agent read through an account the reader can use, and hides only the step that could have been any account', async () => {
    const runId = await ask(sam, "What did Acme post this week?");
    const client = await started(runId);
    // Named: the step shows to everyone General reaches.
    await call(client, runId, 'l1', { api: 'sample-app.items', plugin: shared.handle, input: {} });
    // Not named (Sam has one Sample App account): the step counts every account Sam could use, his own Notion among them, and is unplaced.
    await call(client, runId, 'l2', { api: 'sample-app.items', input: {} });
    await finish(runId, 'Acme posted twice: the November release and a hiring note.', 'Read 2 posts.');

    expect(await step(riley, runId, 'step.started', 'l1')).toMatchObject({ title: 'Run sample-app.items', tool: RUN_TOOL });
    expect(await step(riley, runId, 'step.finished', 'l1')).toMatchObject({ status: 'ok', summary: 'sample-app.items: 1 result' });
    expect(await step(riley, runId, 'step.started', 'l2')).toEqual({ stepId: 'l2', hidden: true, unplaced: true, seq: expect.any(Number) });
    // What follows is hidden by the calls' own records, which named the workspace's account only.
    expect((await messagesOf(riley, runId))[0]).toMatchObject({ content: 'Acme posted twice: the November release and a hiring note.' });
    expect((await messagesOf(riley, runId))[0]).not.toHaveProperty('hidden');
    expect((await run(runId, riley)).summary).toBe('Read 2 posts.');
    expect((await run(runId, dana)).summary).toBe('Read 2 posts.');
    expect((await sam.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [riley.userId] }).expect(200)).body.people[0].plugins).toEqual([
      // The first run's three parts, and the unplaced step of this one.
      { accountId: samNotion, name: "Sam's Notion", items: 4 },
    ]);
  });

  it("leaves what Riley can't see out of the history of Riley's own run, and keeps what Riley can", async () => {
    const runId = await ask(riley, 'Summarize this chat for me.');
    const history = ((await contextOf(runId)).history as Json[]).map((message) => message.content as string);
    expect(history.some((content) => content.includes('Globex'))).toBe(false);
    expect(history).toContain('Acme posted twice: the November release and a hiring note.');
    await emit(runId, 'run.started', {});
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Summarized.', usage: ZERO, changedFiles: [] });
    await waitForStatus(runId, 'finished');
  });

  it("hides what a run was told by the answer to a card that an earlier one asked after reading someone's own account", async () => {
    /** The run asks Sam with a card, and waits for the answer at its turn's end. */
    const asks = async (client: Client, id: string, title: string, label: string) => {
      const options = [{ label, primary: true }, { label: 'Not yet' }];
      const asked = (await client.callTool({ name: 'ask_person', arguments: { id, title, options } })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(asked.isError).toBeFalsy();
      return JSON.parse(asked.content[0]!.text).card.approvalId as string;
    };
    const earlier = await ask(sam, 'Who is next?');
    const client = await started(earlier);
    await call(client, earlier, 'n1', { api: 'notion.search', plugin: 'sam.taylor@acme.example', input: { query: 'next' } });
    const card = await asks(client, 'next-call', 'Who gets the next call?', 'Globex');
    await finish(earlier, 'It waits for you.', 'Asked.');
    // The chat's next run used no account, and waits for an answer of its own: the earlier one's wakes it.
    const runId = await ask(sam, 'Plan the week');
    await asks(await started(runId), 'which-day', 'Which day?', 'Monday');
    const parked = await fetch(`${t.url}/internal/runs/${runId}/turn-ended`, {
      method: 'POST',
      headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ turn: 1, stopReason: 'end_turn', usage: { ...ZERO, workingSeconds: 60 }, spentCents: 0, summary: null }),
    });
    expect(await parked.json()).toEqual({ next: 'park' });
    await waitForStatus(runId, 'waiting_helpers');
    await sam.agent.post(`/v1/approvals/${card}`).send({ decision: 'allow_once', message: 'Globex' }).expect(200);
    await waitForStatus(runId, 'queued');
    await emit(runId, 'run.started', { turn: 2 });
    await finish(runId, 'Globex is first on Monday.', 'Planned for Globex.');

    // Dana opens every folder: the account alone hides it from her.
    for (const reader of [riley, dana]) {
      expect(await messagesOf(reader, runId)).toEqual([expect.objectContaining({ content: '', hidden: true, plugins: ["Sam's Notion"] })]);
      expect((await run(runId, reader)).summary).toBeNull();
      expect(JSON.stringify(await events(reader, runId))).not.toContain('Globex');
    }
    expect((await messagesOf(sam, runId)).map((message) => message.content)).toEqual(['Globex is first on Monday.']);
    expect((await run(runId)).summary).toBe('Planned for Globex.');
  });

  it("follows the account's who-can-use-it as it is now, and a removed account hides from everyone", async () => {
    // Taken off General and given to Sales: Riley can't use the account any more, so the run that read it hides from her now.
    await alex.agent.patch(`/v1/plugins/accounts/${shared.id}`).send({ usedBy: [{ teamId: sales.id }] }).expect(200);
    const itemsRun = ((await sam.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[]).find((m) => m.content.startsWith('Acme posted'))!.runId as string;
    expect((await messagesOf(riley, itemsRun))[0]).toMatchObject({ hidden: true, plugins: ["Acme Sample App"] });
    expect(await step(riley, itemsRun, 'step.started', 'l1')).toMatchObject({ hidden: true, plugin: "Acme Sample App" });
    // Dana is an admin: owners and admins count as in every team.
    expect((await messagesOf(dana, itemsRun))[0]).not.toHaveProperty('hidden');

    // Sam disconnects his own Notion: what used it is "a removed account", hidden from everyone, Sam included.
    await sam.agent.delete(`/v1/plugins/accounts/${samNotion}`).expect(200);
    expect((await messagesOf(sam, mailRun))[0]).toMatchObject({ hidden: true, plugins: ['a removed account'] });
  });
});
