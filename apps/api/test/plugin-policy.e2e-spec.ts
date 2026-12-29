// Workspace plugin policy end to end (contracts/plugins.md, "Workspace policy"), with the fake
// Otterflo Cloud (its connect service): any plugin or only approved ones, apps turned off (their
// accounts paused, connecting refused), tools locked or held at least at a rule, and an agent's calls
// over a key refused or ruled by them.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConnectService } from '../src/plugins/services/connect.service.js';
import { CLOUD_KEY, cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

// A write card holds its call for 3 seconds here (5 minutes by default), then waits in the Inbox.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '3';

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('workspace plugin policy (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let sam: Person;
  let ws: string;
  let general: Json;
  let samNotion: string;
  let acmeNotion: string;
  let client: Client;
  const clients: Client[] = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const keyClient = async (person: Person): Promise<Client> => {
    const one = new Client({ name: 'claude-code', version: '1' });
    await one.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${person.key}` } } }));
    clients.push(one);
    return one;
  };
  const tool = async (name: string, args: Json): Promise<{ result: ToolResult; body: Json | null }> => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    let body: Json | null = null;
    try {
      body = JSON.parse(result.content[0]?.text ?? 'null') as Json;
    } catch {
      body = null;
    }
    return { result, body };
  };
  const connect = async (person: Person, body: Json, account: string): Promise<string> => {
    const flow = (await person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send(body).expect(201)).body as Json;
    const tab = await t.browser().get(`${path(flow.url)}?${new URLSearchParams({ account })}`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    return ((await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body as Json).account.id as string;
  };
  const policy = (person: Person) => person.agent.get(`/v1/workspaces/${ws}/plugin-policy`);
  const setApp = (person: Person, key: string, body: Json) => person.agent.put(`/v1/workspaces/${ws}/plugin-policy/apps/${encodeURIComponent(key)}`).send(body);
  const page = { parent: { page_id: 'page_1' }, properties: { title: 'Trial notes' } };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    await cloudOf(t);
    await resetCloud(t);
    const admin = await signUpWith(t, 'Jordan Bailey', ADMIN_EMAIL);
    await linkWithKey(admin, CLOUD_KEY, { models: false });
    const alexSignUp = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alexSignUp.agent, 'Acme')).id;
    const alexKey = (await alexSignUp.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    alex = { ...alexSignUp, key: alexKey };
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;
    samNotion = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    acmeNotion = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: general.id }] }, 'Acme');
    client = await keyClient(sam);
  });
  afterAll(async () => {
    await Promise.all(clients.map((one) => one.close().catch(() => undefined)));
    await t?.close();
  });

  it('starts as any plugin: owners and admins see the apps in use, members the mode only', async () => {
    const view = (await policy(alex).expect(200)).body as Json;
    expect(view).toMatchObject({ mode: 'any', allowLocal: true, requests: [] });
    expect(view.apps).toEqual([{ key: 'notion', name: 'Notion', kind: 'app', accounts: 2, teams: ['General'], allowed: true, tools: {}, locked: 0, floors: 0 }]);
    expect((await policy(sam).expect(200)).body).toEqual({ mode: 'any', allowLocal: true, apps: [], requests: [] });
    // Members change nothing; nor does an agent's key.
    await setApp(sam, 'notion', { allowed: false }).expect(403);
    await sam.agent.put(`/v1/workspaces/${ws}/plugin-policy/mode`).send({ mode: 'approved' }).expect(403);
    await t.browser().put(`/v1/workspaces/${ws}/plugin-policy/apps/notion`).set('Authorization', `Bearer ${alex.key}`).send({ allowed: false }).expect(403);
    await setApp(dana, 'nowhere', { allowed: false }).expect(404);
    await setApp(dana, 'notion', {}).expect(400);
    // The app page shows owners and admins its policy.
    expect((await dana.agent.get(`/v1/workspaces/${ws}/plugins/catalog/notion`).expect(200)).body.policy).toEqual({ mode: 'any', allowed: true, tools: {}, accounts: 2, locked: 0, floors: 0 });
    expect((await sam.agent.get(`/v1/workspaces/${ws}/plugins/catalog/notion`).expect(200)).body.policy).toBeNull();
  });

  it('locks a tool for every account: agents are refused, and nobody changes it on an account', async () => {
    const row = (await setApp(dana, 'notion', { tools: { 'notion.pages.create': { kind: 'lock', rule: 'off' } } }).expect(200)).body as Json;
    expect(row).toMatchObject({ key: 'notion', allowed: true, tools: { 'notion.pages.create': { kind: 'lock', rule: 'off' } }, locked: 1, floors: 0 });
    // A rule its ability doesn't know, or a tool Notion doesn't have, is refused.
    expect((await setApp(dana, 'notion', { tools: { 'notion.nope': { kind: 'lock', rule: 'off' } } }).expect(400)).body.error).toMatchObject({ field: 'tools' });
    expect((await setApp(dana, 'notion', { tools: { 'notion.pages.create': { kind: 'pin', rule: 'off' } } }).expect(400)).body.error).toMatchObject({ field: 'tools' });

    // The account's own rule says Runs: the lock wins.
    await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ rules: { change: 'allowed' } }).expect(200);
    const refused = await tool('run_plugin_api', { api: 'notion.pages.create', plugin: "Sam's Notion", input: page });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0]!.text).toBe("Create a page is turned off for Sam's Notion by your workspace. Carry on without it.");
    expect(((await tool('find_plugin_apis', { query: 'page', plugin: "Sam's Notion" })).body!.apis as Json[]).map((api) => api.api)).not.toContain('notion.pages.create');
    const listed = ((await tool('list_plugins', { kind: 'account' })).body!.plugins as Json[]).find((plugin) => plugin.id === samNotion)!;
    expect(listed.tools).toEqual([{ api: 'notion.pages.create', rule: 'off', workspace: 'lock' }]);

    // The account shows it, and refuses any change to it.
    const account = (await sam.agent.get(`/v1/plugins/accounts/${samNotion}`).expect(200)).body as Json;
    expect(account.apis.find((api: Json) => api.api === 'notion.pages.create')).toMatchObject({ policy: { kind: 'lock', rule: 'off' } });
    expect(account.apis.find((api: Json) => api.api === 'notion.search')).toMatchObject({ policy: null });
    const locked = (await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ apiRules: { 'notion.pages.create': 'off' } }).expect(400)).body.error;
    expect(locked).toMatchObject({ field: 'apiRules', reason: 'policy' });
    const actions = (await sam.agent.get(`/v1/plugins/accounts/${samNotion}/actions`).expect(200)).body as Json[];
    expect(actions[0]).toMatchObject({ summary: 'Create a page', outcome: 'refused' });
  });

  it('holds a tool at least at a rule: a looser account rule is refused, and a call asks', async () => {
    await setApp(alex, 'notion', { tools: { 'notion.pages.create': null, 'notion.search': { kind: 'floor', rule: 'ask' } } }).expect(200);
    const floor = (await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ apiRules: { 'notion.search': 'allowed' } }).expect(400)).body.error;
    expect(floor).toMatchObject({ field: 'apiRules', reason: 'policy', message: expect.stringMatching(/at Asks first or stricter/) });
    // Held for every read of the account, the reads' own rule is held too.
    const reads = ((await sam.agent.get(`/v1/plugins/accounts/${samNotion}`).expect(200)).body.apis as Json[]).filter((api) => api.ability === 'read').map((api) => api.api);
    await setApp(alex, 'notion', { tools: Object.fromEntries(reads.map((api) => [api, { kind: 'floor', rule: 'ask' }])) }).expect(200);
    expect((await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ rules: { read: 'allowed' } }).expect(400)).body.error).toMatchObject({ field: 'rules', reason: 'policy' });
    const account = (await sam.agent.get(`/v1/plugins/accounts/${samNotion}`).expect(200)).body as Json;
    expect(account.abilities.find((ability: Json) => ability.id === 'read')).toMatchObject({ rule: 'allowed', policy: { kind: 'floor', rule: 'ask' } });
    await setApp(alex, 'notion', { tools: Object.fromEntries(reads.filter((api) => api !== 'notion.search').map((api) => [api, null])) }).expect(200);
    // Stricter is fine.
    await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ apiRules: { 'notion.search': 'off' } }).expect(200);
    await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ apiRules: { 'notion.search': null } }).expect(200);
    // The read now asks a person, and a key's client can't ask.
    const asked = await tool('run_plugin_api', { api: 'notion.search', plugin: 'Acme Notion', input: { query: 'roadmap' } });
    expect((asked.body as Json | null)?.status ?? asked.result.content[0]!.text).toMatch(/waiting|asks a person first/);
    // Writing again: back to "Teams decide", the page creates.
    expect((await setApp(alex, 'notion', { tools: { 'notion.search': null } }).expect(200)).body).toMatchObject({ tools: {}, floors: 0 });
    expect((await tool('run_plugin_api', { api: 'notion.pages.create', plugin: "Sam's Notion", input: page })).body).toMatchObject({ status: 'done' });
  });

  it('turns an app off: its accounts pause, agents are refused, connecting it is refused; allowing it again resumes', async () => {
    await setApp(alex, 'notion', { allowed: false }).expect(200);
    const listed = (await tool('list_plugins', { kind: 'account' })).body!.plugins as Json[];
    expect(listed.filter((plugin) => plugin.provider === 'notion')).toEqual([]);
    const refused = await tool('run_plugin_api', { api: 'notion.search', plugin: "Sam's Notion", input: { query: 'x' } });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0]!.text).toMatch(/^Your workspace doesn't allow Notion right now, so its accounts are paused\./);
    expect((await tool('find_plugin_apis', { query: 'page', plugin: "Sam's Notion" })).result.content[0]!.text).toMatch(/doesn't allow Notion/);
    expect(((await tool('find_plugin_apis', { query: 'search' })).body!.notConnected as Json[]).map((one) => one.provider)).not.toContain('notion');
    // Its accounts stay, paused.
    const plugins = (await sam.agent.get(`/v1/workspaces/${ws}/plugins`).expect(200)).body.plugins as Json[];
    expect(plugins.filter((plugin) => plugin.provider === 'notion').map((plugin) => plugin.status)).toEqual(['paused', 'paused']);
    expect((await dana.agent.get(`/v1/plugins/accounts/${acmeNotion}`).expect(200)).body).toMatchObject({ status: 'paused' });
    expect((await sam.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body.entries.find((entry: Json) => entry.provider === 'notion')).toMatchObject({ allowed: false });
    // Nobody connects it, owners included, until it is allowed.
    const blocked = (await dana.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send({ provider: 'notion', owner: 'me' }).expect(403)).body.error;
    expect(blocked).toMatchObject({ reason: 'policy' });

    await setApp(alex, 'notion', { allowed: true }).expect(200);
    expect((await tool('run_plugin_api', { api: 'notion.search', plugin: "Sam's Notion", input: { query: 'x' } })).body).toMatchObject({ status: 'done' });
    expect((await dana.agent.get(`/v1/plugins/accounts/${acmeNotion}`).expect(200)).body).toMatchObject({ status: 'connected' });
  });

  it('only approved plugins: apps in use stay allowed, others are refused until a request is approved', async () => {
    const view = (await alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/mode`).send({ mode: 'approved' }).expect(200)).body as Json;
    expect(view.mode).toBe('approved');
    expect(view.apps.map((app: Json) => [app.key, app.allowed])).toEqual([['notion', true]]);
    // Notion keeps working; Sample App isn't approved.
    expect((await tool('run_plugin_api', { api: 'notion.search', plugin: "Sam's Notion", input: { query: 'x' } })).body).toMatchObject({ status: 'done' });
    const key = (person: Person) => person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', apiKey: 'sample-key-local-only-0001' });
    expect((await key(sam).expect(403)).body.error).toMatchObject({ reason: 'policy' });

    // Sam asks; owners and admins see it under Asked for, and approve it.
    const request = (await sam.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'sample-app', reason: 'Our CRM' }).expect(201)).body as Json;
    const asked = (await policy(dana).expect(200)).body as Json;
    expect(asked.requests).toEqual([expect.objectContaining({ id: request.id, key: 'sample-app', provider: 'sample-app', reason: 'Our CRM' })]);
    await sam.agent.post(`/v1/workspaces/${ws}/plugin-policy/requests/${request.id}/approve`).expect(403);
    expect((await dana.agent.post(`/v1/workspaces/${ws}/plugin-policy/requests/${request.id}/approve`).expect(200)).body).toMatchObject({ key: 'sample-app', allowed: true });
    expect((await policy(dana).expect(200)).body.requests).toEqual([]);
    await key(sam).expect(201);

    // Local MCP servers: on by default, switched alone; members read it.
    await alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/mode`).send({ allowLocal: false }).expect(200);
    expect((await policy(sam).expect(200)).body).toMatchObject({ mode: 'approved', allowLocal: false });
    await alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/mode`).send({ mode: 'any', allowLocal: true }).expect(200);
    await alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/mode`).send({ mode: 'some' }).expect(400);
  });

  it('asks before money moves, also under a lock saved while the app’s tools couldn’t be listed', async () => {
    const sample = (await dana.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: general.id }], name: 'Acme ads', apiKey: 'sample-key-local-only-0002' }).expect(201)).body as Json;
    const spend = async () => {
      const account = (await dana.agent.get(`/v1/plugins/accounts/${sample.id}`).expect(200)).body as Json;
      const app = (await dana.agent.get(`/v1/workspaces/${ws}/plugins/catalog/sample-app`).expect(200)).body as Json;
      return [account.abilities.find((ability: Json) => ability.id === 'spend').policy, account.apis.find((api: Json) => api.api === 'sample-app.update_budget').policy, app.policy.tools['sample-app.update_budget'] ?? null];
    };
    const unlisted = async (body: Json) => {
      const block = vi.spyOn(t.app.get(ConnectService), 'block').mockResolvedValue('cloud_unreachable');
      try {
        await setApp(dana, 'sample-app', body).expect(200);
      } finally {
        block.mockRestore();
      }
    };
    const budget = () => tool('run_plugin_api', { api: 'sample-app.update_budget', plugin: 'Acme ads', input: { budgetId: '42', amountMicros: 5_000_000 } });
    for (const rule of ['allowed', 'needs_approval']) {
      const lock = { tools: { 'sample-app.update_budget': { kind: 'lock', rule } } };
      expect((await setApp(dana, 'sample-app', lock).expect(400)).body.error).toMatchObject({ field: 'tools', message: 'Change a budget takes ask or off.' });
      await unlisted(lock);
      expect((await budget()).body, rule).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
      // The account's page and the app's say what holds, not what was saved, and so does what its rules can't be.
      expect(await spend()).toEqual(Array(3).fill({ kind: 'lock', rule: 'ask' }));
      const refused = async (body: Json) => (await dana.agent.patch(`/v1/plugins/accounts/${sample.id}`).send(body).expect(400)).body.error.message as string;
      expect(await refused({ apiRules: { 'sample-app.update_budget': 'off' } })).toMatch(/^Your workspace locked Change a budget at Asks first:/);
      expect(await refused({ rules: { spend: 'off' } })).toMatch(/^Your workspace locked Change budgets and spend at Asks first:/);
    }
    // Blocked is stricter than asking, so it holds.
    await unlisted({ tools: { 'sample-app.update_budget': { kind: 'lock', rule: 'off' } } });
    expect((await budget()).result.content[0]!.text).toBe('Change a budget is turned off for Acme ads by your workspace. Carry on without it.');
    expect(await spend()).toEqual(Array(3).fill({ kind: 'lock', rule: 'off' }));
    await setApp(dana, 'sample-app', { tools: { 'sample-app.update_budget': null } }).expect(200);
    expect(await spend()).toEqual([null, null, null]);
  });
});
