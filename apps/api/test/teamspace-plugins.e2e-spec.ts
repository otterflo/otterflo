// Teamspace plugins (contracts/plugins.md, "Teamspace plugins"), with the fake Otterflo Cloud: a team
// uses a provider `shared` (a workspace account) or `each_person` (every member's own). In
// `each_person`, a task run acting for a member in that team uses that member's own account, never
// another member's, and what it read shows only to that member, owners and admins included. Every
// call checks the mode now.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '3';

const KEY = 'ofck_test_teamspace_0001abcd';
const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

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

describe('teamspace plugins: shared or each person (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner: in no team but General. */
  let alex: Person;
  /** Member of Sales: his own Notion. */
  let sam: Person;
  /** Member of Sales: no Notion of his own. */
  let riley: Person;
  /** Admin, in no team but General. */
  let dana: Person;
  /** Member, not in Sales. */
  let jordan: Person;
  let sales: Json;
  let samNotion: string;
  let rileyNotion: string | null = null;
  let acme: { id: string; handle: string };
  const clients: Client[] = [];

  const plugins = (person: Person) => `/v1/workspaces/${ws}/teams/${sales.id}/plugins`;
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
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const tool = async (client: Client, name: string, args: Json): Promise<{ result: ToolResult; body: Json | null }> => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    let body: Json | null = null;
    try {
      body = JSON.parse(result.content[0]?.text ?? 'null') as Json;
    } catch {
      body = null;
    }
    return { result, body };
  };
  const refusal = async (client: Client, name: string, args: Json): Promise<string> => {
    const { result } = await tool(client, name, args);
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const started = async (runId: string, person: Person): Promise<Client> => {
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await person.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    clients.push(client);
    return client;
  };
  const taskRun = async (person: Person, title: string): Promise<{ runId: string; taskId: string; client: Client }> => {
    const taskId = (await person.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title }).expect(201)).body.id as string;
    const runId = (await person.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id as string;
    return { runId, taskId, client: await started(runId, person) };
  };
  const kept = async (runId: string) => (await t.db.query(`SELECT shared, plugin_accounts FROM run_storage_scopes WHERE run_id = $1`, [runId])).rows[0];
  /** The accounts list_plugins gives, by their handles (their names come first in each entry). */
  const names = async (client: Client) => ((await tool(client, 'list_plugins', { kind: 'account' })).body!.plugins as Json[]).map((plugin) => plugin.handle as string).sort();
  const card = async (person: Person, provider: string) => ((await person.agent.get(plugins(person)).expect(200)).body.plugins as Json[]).find((one) => one.provider === provider);

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    riley = await join(await t.signUp('Riley Hayes'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    jordan = await join(await t.signUp('Jordan Carter'), 'member');
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body as Json;
    for (const person of [sam, riley]) await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: person.userId }).expect(204);
    await alex.agent.delete(`/v1/workspaces/${ws}/teams/${sales.id}/members/${alex.userId}`).expect(204);

    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Morgan Reed', ADMIN_EMAIL), KEY, { models: false });
    samNotion = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    const account = (
      await alex.agent
        .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
        .send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: sales.id }], apiKey: 'sample-key-acme-sales-0002' })
        .expect(201)
    ).body as Json;
    acme = { id: account.id, handle: account.handle };
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it("shows a team's shared account to its members, owners and admins, and nobody else", async () => {
    for (const person of [sam, riley, alex, dana]) {
      const body = (await person.agent.get(plugins(person)).expect(200)).body as Json;
      expect(body).toMatchObject({ teamId: sales.id, memberCount: 2, canManage: person === alex || person === dana, nudges: [] });
      expect(body.plugins).toEqual([
        expect.objectContaining({
          provider: 'sample-app',
          mode: 'shared',
          yourStatus: null,
          connectedCount: null,
          memberCount: 2,
          accounts: [expect.objectContaining({ id: acme.id, handle: acme.handle, folder: null, connectedBy: expect.objectContaining({ name: 'Alex Morgan' }) })],
          connectedBy: expect.objectContaining({ userId: alex.userId, name: 'Alex Morgan' }),
          setBy: null,
        }),
      ]);
    }
    await jordan.agent.get(plugins(jordan)).expect(404);
  });

  it('lets only owners and admins set a mode, for account providers the catalog offers', async () => {
    await sam.agent.put(`${plugins(sam)}/notion`).send({ mode: 'each_person' }).expect(403);
    await t.browser().put(`${plugins(alex)}/notion`).set('authorization', `Bearer ${alex.key}`).send({ mode: 'each_person' }).expect(403);
    await alex.agent.put(`${plugins(alex)}/github`).send({ mode: 'each_person' }).expect(400);
    await alex.agent.put(`${plugins(alex)}/postgres`).send({ mode: 'shared' }).expect(400);
    await alex.agent.put(`${plugins(alex)}/notion`).send({ mode: 'everyone' }).expect(400);
    const set = (await dana.agent.put(`${plugins(dana)}/notion`).send({ mode: 'each_person' }).expect(200)).body as Json;
    expect(set).toMatchObject({ provider: 'notion', providerName: 'Notion', mode: 'each_person', setBy: { userId: dana.userId, name: 'Dana Brooks' } });
  });

  it("shows each member their own status, how many connected, and a nudge for those who haven't", async () => {
    expect(await card(sam, 'notion')).toMatchObject({
      mode: 'each_person',
      yourStatus: { status: 'connected', accountId: samNotion, handle: 'sam@acme.example' },
      connectedCount: 1,
      memberCount: 2,
      connectedMembers: [{ userId: sam.userId, name: 'Sam Taylor' }],
      rules: { reads: 'allowed' },
    });
    // Each-person cards come first.
    expect(((await sam.agent.get(plugins(sam)).expect(200)).body.plugins as Json[]).map((one) => one.provider)).toEqual(['notion', 'sample-app']);
    const rileys = (await riley.agent.get(plugins(riley)).expect(200)).body as Json;
    expect(rileys.plugins[0]).toMatchObject({ yourStatus: { status: 'not_connected', accountId: null, handle: null }, connectedCount: 1 });
    // Riley never sees Sam's handle, only that Sam connected.
    expect(JSON.stringify(rileys)).not.toContain('sam@acme.example');
    expect(rileys.nudges).toEqual([{ provider: 'notion', providerName: 'Notion', teamId: sales.id, teamName: 'Sales' }]);
    expect((await riley.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body).toEqual({ nudges: [{ provider: 'notion', providerName: 'Notion', teamId: sales.id, teamName: 'Sales' }] });
    expect((await sam.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body).toEqual({ nudges: [] });
    // An owner outside the team sees the card, with no nudge.
    expect((await alex.agent.get(plugins(alex)).expect(200)).body.nudges).toEqual([]);
  });

  it("lets a member's task run in the team use their own account, never another member's, and tells others to connect theirs", async () => {
    const own = await taskRun(sam, 'Read the trial notes');
    expect((await kept(own.runId)).plugin_accounts.sort()).toEqual([acme.id, samNotion].sort());
    expect(await names(own.client)).toEqual([acme.handle, 'sam@acme.example'].sort());
    expect((await tool(own.client, 'run_plugin_api', { api: 'notion.search', input: { query: 'trial' } })).body).toMatchObject({ status: 'done' });

    // Riley's run in Sales: no Notion of his, and never Sam's.
    const rileys = await taskRun(riley, 'Read the trial notes too');
    expect(await names(rileys.client)).toEqual([acme.handle]);
    const missing = "The Sales team uses each person's own Notion, and Riley Hayes hasn't connected theirs yet. Ask them to connect it in Plugins: one click, and only they see what you read.";
    expect(await refusal(rileys.client, 'run_plugin_api', { api: 'notion.search', input: { query: 'trial' } })).toBe(missing);
    expect((await refusal(rileys.client, 'run_plugin_api', { api: 'notion.search', plugin: 'sam@acme.example', input: { query: 'trial' } }))).toContain('No account named sam@acme.example');
    const found = (await tool(rileys.client, 'find_plugin_apis', { query: 'search' })).body!;
    expect((found.notConnected as Json[]).find((entry) => entry.provider === 'notion')).toMatchObject({ reason: 'not_connected', message: missing });
    // It counts as an ask.
    expect((await t.db.query(`SELECT 1 FROM plugin_asks WHERE run_id = $1 AND provider = 'notion'`, [rileys.runId])).rowCount).toBe(1);

    // Riley connects his own: his next run uses it, and still never Sam's.
    rileyNotion = await connect(riley, { provider: 'notion', owner: 'me' }, 'riley@acme.example');
    const next = await taskRun(riley, 'Now with my Notion');
    expect((await kept(next.runId)).plugin_accounts.sort()).toEqual([acme.id, rileyNotion].sort());
    expect(await card(sam, 'notion')).toMatchObject({ connectedCount: 2 });
  });

  it('hides what such a run read from everyone but its person, the team, owners and admins included', async () => {
    const { runId, client } = await taskRun(sam, 'Who asked for a refund?');
    const args = { api: 'notion.search', plugin: 'sam@acme.example', input: { query: 'refund' } };
    await emit(runId, 'step.started', { stepId: 'e1', tool: RUN_TOOL, title: 'Run notion.search', input: args });
    expect((await tool(client, 'run_plugin_api', args)).body).toMatchObject({ status: 'done' });
    await emit(runId, 'step.finished', { stepId: 'e1', status: 'ok', summary: 'notion.search: 1 result' });
    await eventually(async () => ((await t.db.query(`SELECT 1 FROM run_roots WHERE run_id = $1 AND ref = 'plugin'`, [runId])).rowCount ? true : undefined));
    await emit(runId, 'message.completed', { text: 'Globex asked for a refund.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Found 1 refund request.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await sam.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
    const events = async (person: Person) => parseSse(await (await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } })).text());

    for (const reader of [riley, alex, dana]) {
      const stream = await events(reader);
      expect(stream.find((e) => e.event === 'step.started' && e.data.stepId === 'e1')!.data).toEqual({ stepId: 'e1', hidden: true, plugin: "Sam's Notion", seq: expect.any(Number) });
      expect(stream.find((e) => e.event === 'message.completed')!.data).toMatchObject({ hidden: true, plugins: ["Sam's Notion"] });
      expect(JSON.stringify(stream)).not.toContain('Globex');
      expect((await reader.agent.get(`/v1/runs/${runId}`).expect(200)).body).toMatchObject({ summary: null });
    }
    const mine = await events(sam);
    expect(mine.find((e) => e.event === 'message.completed')!.data).toMatchObject({ text: 'Globex asked for a refund.' });

    // Security review 2026-12-08: nor through search, search answers or recall, which find a task
    // run by its summary. Sam finds his own run's; the team, owners and admins don't.
    const runHits = async (person: Person) =>
      ((await person.agent.get(`/v1/workspaces/${ws}/search?q=${encodeURIComponent('refund request')}`).expect(200)).body.results as Json[]).filter(
        (result) => result.matchedIn === 'run' || JSON.stringify(result.snippet ?? '').includes('Found 1 refund request'),
      );
    await eventually(async () => ((await runHits(sam)).length ? true : undefined), 15_000);
    for (const reader of [riley, alex, dana]) expect(await runHits(reader)).toEqual([]);
  });

  it('ends at once when the team stops using each person’s own, mid-run', async () => {
    const { client } = await taskRun(sam, 'Keep reading');
    expect((await tool(client, 'run_plugin_api', { api: 'notion.search', input: { query: 'a' } })).body).toMatchObject({ status: 'done' });
    await alex.agent.put(`${plugins(alex)}/notion`).send({ mode: 'shared' }).expect(200);
    expect(await refusal(client, 'run_plugin_api', { api: 'notion.search', plugin: 'sam@acme.example', input: { query: 'b' } })).toBe(
      "Sales no longer uses each person's own Notion, so this run can't use Sam's Notion. Use a workspace account the whole team can use, or do this from a chat instead.",
    );
    expect(await names(client)).toEqual([acme.handle]);
    // A new run in Sales doesn't get it either.
    const after = await taskRun(sam, 'After');
    expect((await kept(after.runId)).plugin_accounts).toEqual([acme.id]);
    // Nudges went with it.
    expect((await riley.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body).toEqual({ nudges: [] });
  });

  it('never falls back to a shared account still on the team once it uses the provider each person’s way', async () => {
    // Sales has the workspace's Sample App account (acme) from the start. It goes each person.
    await alex.agent.put(`${plugins(alex)}/sample-app`).send({ mode: 'each_person' }).expect(200);
    const missing = (name: string) =>
      `The Sales team uses each person's own Sample App, and ${name} hasn't connected theirs yet. Ask them to connect it in Plugins: one click, and only they see what you read.`;

    // Riley has no Sample App of his own: his task run gets the connect words, never acme.
    const rileys = await taskRun(riley, 'Count the Acme items');
    expect((await kept(rileys.runId)).plugin_accounts).not.toContain(acme.id);
    expect(await names(rileys.client)).not.toContain(acme.handle);
    expect(await refusal(rileys.client, 'run_plugin_api', { api: 'sample-app.items', input: {} })).toBe(missing('Riley Hayes'));
    expect(await refusal(rileys.client, 'run_plugin_api', { api: 'sample-app.items', plugin: acme.handle, input: {} })).toContain(`No account named ${acme.handle}`);
    const found = (await tool(rileys.client, 'find_plugin_apis', { query: 'items' })).body!;
    expect((found.notConnected as Json[]).find((entry) => entry.provider === 'sample-app')).toMatchObject({ reason: 'not_connected', message: missing('Riley Hayes') });
    // Nor from a chat of his, over his key.
    const key = new Client({ name: 'claude-code', version: '1' });
    await key.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${riley.key}` } } }));
    clients.push(key);
    expect(((await tool(key, 'list_plugins', { kind: 'account' })).body!.plugins as Json[]).map((plugin) => plugin.name)).not.toContain(acme.handle);
    expect(await refusal(key, 'run_plugin_api', { api: 'sample-app.items', input: {} })).toBe(missing('Riley Hayes'));
    // And he is nudged to connect his own.
    expect(((await riley.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body.nudges as Json[]).map((nudge) => nudge.provider)).toContain('sample-app');

    // Sam connects his own: his run uses it, and still not acme.
    const own = (
      await sam.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', apiKey: 'sample-key-sam-own-0001' }).expect(201)
    ).body as Json;
    const sams = await taskRun(sam, 'Count my items');
    expect((await kept(sams.runId)).plugin_accounts).toContain(own.id);
    expect((await kept(sams.runId)).plugin_accounts).not.toContain(acme.id);
    expect((await tool(sams.client, 'run_plugin_api', { api: 'sample-app.items', input: {} })).body).toMatchObject({ status: 'done', note: expect.stringContaining("through Sam's Sample App:") });

    // Back to shared: acme reaches Sales again, its entry never having gone.
    await alex.agent.put(`${plugins(alex)}/sample-app`).send({ mode: 'shared' }).expect(200);
    const back = await taskRun(riley, 'Count again');
    expect(await names(back.client)).toContain(acme.handle);
  });

  it("turns a provider off for the team: its setting and the team's entries on workspace accounts of it", async () => {
    await alex.agent.put(`${plugins(alex)}/sample-app`).send({ mode: 'shared' }).expect(200);
    await sam.agent.delete(`${plugins(sam)}/sample-app`).expect(403);
    expect((await alex.agent.delete(`${plugins(alex)}/sample-app`).expect(200)).body).toEqual({ removedEntries: 1 });
    expect(((await alex.agent.get(plugins(alex)).expect(200)).body.plugins as Json[]).map((one) => one.provider)).toEqual(['notion']);
    expect((await t.db.query(`SELECT 1 FROM plugin_account_access WHERE account_id = $1`, [acme.id])).rowCount).toBe(0);
    // Members' own accounts stay theirs.
    expect((await t.db.query(`SELECT 1 FROM plugin_accounts WHERE id = $1`, [samNotion])).rowCount).toBe(1);
    expect((await alex.agent.delete(`${plugins(alex)}/sample-app`).expect(200)).body).toEqual({ removedEntries: 0 });
  });
});
