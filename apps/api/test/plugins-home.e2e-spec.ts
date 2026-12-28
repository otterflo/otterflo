// The Plugins activity's home end to end (contracts/plugins.md, "The Plugins activity"): Lately
// (accounts' actions, runs that read a database, GitHub branches), what agents asked for, and
// members asking an admin, each shown only to who may see it. The fake Otterflo Cloud plays the
// connect service; the suite plays the runner (a chat run's MCP calls on its run token).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

const ADMIN_EMAIL = serverAdminEmail();
const KEY = 'ofck_test_pluginshome_0001abcd';
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('the Plugins home: Lately, agents asked for, asking an admin (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let sam: Person;
  let casey: Person;
  let ws: string;
  let general: Json;
  let sales: Json;
  let samNotion: string;
  let salesNotion: string;
  let samChat: string;
  let alexChat: string;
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
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const status = async (person: Person, runId: string) => ((await person.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json).status as string;
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  /** A chat run going, with an MCP client on its run token, as the runner would have. */
  const chatRun = async (person: Person, chatId: string, content: string): Promise<{ runId: string; client: Client }> => {
    const runId = (await person.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await status(person, runId)) === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '0.0.1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    return { runId, client };
  };
  const finish = async (person: Person, runId: string) => {
    await emit(runId, 'message.completed', { text: 'Done.' });
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO, changedFiles: [] });
    await eventually(async () => ((await status(person, runId)) === 'finished' ? true : undefined));
  };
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
  const activity = (person: Person, query = '') => person.agent.get(`/v1/workspaces/${ws}/plugins/activity${query}`);
  const asked = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/plugins/asked`).expect(200)).body as Json).asked as Json[];
  const requests = async (person: Person, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/inbox/plugin-requests${query}`).expect(200)).body as Json[];

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    casey = await join(await t.signUp('Casey Foster'), 'member');
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: sam.userId }).expect(204);

    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Jordan Carter', ADMIN_EMAIL), KEY, { models: false });
    samNotion = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    salesNotion = await connect(alex, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: sales.id, folder: null }] }, 'sales@acme.example');
    samChat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Spring launch notes' }).expect(201)).body.id;
    alexChat = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Board prep' }).expect(201)).body.id;
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it('counts what each catalog entry can do, and lists what an account can do and start', async () => {
    const catalog = (await sam.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body as Json;
    const entry = (provider: string) => catalog.entries.find((candidate: Json) => candidate.provider === provider);
    expect(entry('notion').counts).toEqual({ reads: 5, changes: 3, triggers: 0 });
    // sample-app.request writes only sometimes: it counts as a change.
    expect(entry('sample-app').counts).toEqual({ reads: 1, changes: 3, triggers: 0 });
    expect(entry('github').counts).toEqual({ reads: 4, changes: 8, triggers: 2 });
    expect(entry('postgres').counts).toEqual({ reads: 3, changes: 0, triggers: 0 });
    expect(entry('imap')).toMatchObject({ via: 'direct', counts: { reads: expect.any(Number), changes: expect.any(Number), triggers: 0 } });

    const account = (await sam.agent.get(`/v1/plugins/accounts/${samNotion}`).expect(200)).body as Json;
    expect(account.apis).toHaveLength(8);
    expect(account.apis).toContainEqual({ api: 'notion.search', title: 'Search Notion', ability: 'read', writes: 'never', rule: 'allowed', own: false, policy: null });
    expect(account.apis).toContainEqual({ api: 'notion.pages.create', title: 'Create a page', ability: 'change', writes: 'always', rule: 'ask', own: false, policy: null });
    // Notion sends no events Otterflo can start a routine on.
    expect(account.triggers).toEqual([]);
    // The list's rows stay as they were.
    const rows = ((await sam.agent.get(`/v1/workspaces/${ws}/plugins`).expect(200)).body as Json).plugins as Json[];
    expect(rows.find((row) => row.id === samNotion)).not.toHaveProperty('apis');
  });

  describe('Lately', () => {
    let runId: string;

    it("keeps a run's calls on each account, a refused one included, each shown to who sees the account whole", async () => {
      const run = await chatRun(sam, samChat, 'Look up the launch notes');
      runId = run.runId;
      expect((await tool(run.client, 'run_plugin_api', { api: 'notion.search', plugin: 'sam@acme.example', input: { query: 'launch' } })).body).toMatchObject({ status: 'done' });
      expect((await tool(run.client, 'run_plugin_api', { api: 'notion.search', plugin: 'sales@acme.example', input: { query: 'pricing' } })).body).toMatchObject({ status: 'done' });
      await sam.agent.patch(`/v1/plugins/accounts/${samNotion}`).send({ rules: { change: 'off' } }).expect(200);
      const refused = await tool(run.client, 'run_plugin_api', { api: 'notion.pages.create', plugin: 'sam@acme.example', input: { parent: { page_id: 'launch' }, properties: { title: 'Notes' } } });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.content[0]!.text).toContain('turned off');

      const mine = (await activity(sam).expect(200)).body as Json;
      const own = mine.plugins.find((plugin: Json) => plugin.id === samNotion);
      expect(own).toMatchObject({ kind: 'account', total: 2, live: true, latest: { outcome: 'refused', summary: 'Create a page', effect: 'change' } });
      expect(own.days).toHaveLength(7);
      expect(own.days[6]).toBe(2);
      const items = (mine.items as Json[]).filter((item) => item.plugin.id === samNotion);
      expect(items.map((item) => item.outcome)).toEqual(['refused', 'ran']);
      expect(items[1]).toMatchObject({
        plugin: { id: samNotion, kind: 'account', provider: 'notion', name: 'sam@acme.example' },
        summary: 'Search Notion',
        effect: 'read',
        ability: { id: 'read', label: 'Read pages and databases' },
        live: true,
        agent: { id: 'otterflo' },
        person: { userId: sam.userId, name: 'Sam Taylor' },
        where: { kind: 'chat', chatId: samChat },
        runId,
      });
      // The refused call is an action too (W122's list), and nothing reached the account.
      const actions = (await sam.agent.get(`/v1/plugins/accounts/${samNotion}/actions`).expect(200)).body as Json[];
      expect(actions[0]).toMatchObject({ outcome: 'refused', summary: 'Create a page' });

      // An owner sees the workspace's account whole, never Sam's own.
      const owner = (await activity(alex).expect(200)).body as Json;
      expect(owner.plugins.map((plugin: Json) => plugin.id)).toContain(salesNotion);
      expect(owner.plugins.map((plugin: Json) => plugin.id)).not.toContain(samNotion);
      expect((owner.items as Json[]).every((item) => item.plugin.id !== samNotion)).toBe(true);
      expect((owner.items as Json[]).find((item) => item.plugin.id === salesNotion)).toMatchObject({ summary: 'Search Notion', person: { userId: sam.userId } });
      await activity(alex, `?plugin=${samNotion}`).expect(404);

      // A member Sales' account doesn't reach sees neither.
      const other = (await activity(casey).expect(200)).body as Json;
      expect(other.plugins.map((plugin: Json) => plugin.id)).not.toContain(salesNotion);
      expect(other.items).toEqual([]);
      await activity(casey, `?plugin=${salesNotion}`).expect(404);
      await activity(casey, '?plugin=not-a-plugin').expect(404);
    });

    it("pages one plugin's items, and says when its run ended", async () => {
      const first = (await activity(sam, `?plugin=${samNotion}&limit=1`).expect(200)).body as Json;
      expect(first.plugins).toHaveLength(1);
      expect(first.items).toHaveLength(1);
      expect(first.items[0].outcome).toBe('refused');
      expect(first.next).toBe(first.items[0].at);
      const second = (await activity(sam, `?plugin=${samNotion}&limit=1&before=${encodeURIComponent(first.next)}`).expect(200)).body as Json;
      expect(second.items.map((item: Json) => item.outcome)).toEqual(['ran']);
      expect(second.next).toBeNull();
      await activity(sam, '?limit=0').expect(400);

      await finish(sam, runId);
      const after = (await activity(sam, `?plugin=${samNotion}`).expect(200)).body as Json;
      expect(after.plugins[0].live).toBe(false);
      expect(after.items.every((item: Json) => item.live === false)).toBe(true);
    });

    it("lists a database's runs and GitHub's branches to who can read their team folder", async () => {
      const database = (
        await t.db.query(`INSERT INTO sources (workspace_id, team_id, kind, name, connection) VALUES ($1, $2, 'postgres', 'Hearth orders', '{}') RETURNING id`, [ws, sales.id])
      ).rows[0].id as string;
      await t.db.query(`INSERT INTO run_source_calls (run_id, source_id, audience_key, levels_id) VALUES ($1, $2, 'default', 'levels-1'), ($1, $2, 'default', 'levels-2')`, [runId, database]);
      await t.db.query(
        `INSERT INTO github_installations (workspace_id, provider, installation_id, account_login, account_type, repository_selection) VALUES ($1, 'direct', '9301', 'acme', 'Organization', 'selected')`,
        [ws],
      );
      const mount = (
        await t.db.query(
          `INSERT INTO repo_mounts (workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id) VALUES ($1, $2, 'app', 'acme/app', '3001', 'main', '9301') RETURNING id`,
          [ws, sales.id],
        )
      ).rows[0].id as string;
      // SAL-7 is Sales' task: its ID is bound to that team's folder, as every task's is.
      await t.db.query(`INSERT INTO task_ids (workspace_id, task_id, root_id) SELECT $1, 'SAL-7', root_id FROM teams WHERE id = $2`, [ws, sales.id]);
      await t.db.query(
        `INSERT INTO github_task_branches (workspace_id, mount_id, task_id, branch, base_branch, started_by, pushed_sha, pushed_at, pr_number, pr_title)
         VALUES ($1, $2, 'SAL-7', 'otterflo/sal-7', 'main', $3, 'abc123', now(), 7, 'Fix the login')`,
        [ws, mount, sam.userId],
      );

      const mine = (await activity(sam).expect(200)).body as Json;
      expect(mine.plugins.find((plugin: Json) => plugin.id === database)).toMatchObject({ kind: 'database', total: 1, latest: { summary: 'Read Hearth orders' } });
      // One item per run, however many looks it took.
      expect((mine.items as Json[]).filter((item) => item.plugin.id === database)).toEqual([
        expect.objectContaining({ id: `query:${runId}:${database}`, effect: 'read', outcome: 'ran', person: { userId: sam.userId, name: 'Sam Taylor' }, where: { kind: 'chat', chatId: samChat } }),
      ]);
      const github = mine.plugins.find((plugin: Json) => plugin.kind === 'github');
      expect(github).toMatchObject({ total: 1, latest: { summary: 'Pushed to pull request #7: Fix the login', where: { kind: 'task', taskId: 'SAL-7' } } });

      // Casey can't read Sales' folder: no database, and GitHub without Sales' branches.
      const other = (await activity(casey).expect(200)).body as Json;
      expect(other.plugins.map((plugin: Json) => plugin.id)).not.toContain(database);
      expect(other.plugins.find((plugin: Json) => plugin.kind === 'github')).toMatchObject({ total: 0, latest: null });
      await activity(casey, `?plugin=${database}`).expect(404);
    });

    it('says where an agent did it only to who can open that chat, task or routine', async () => {
      // Everyone sees what these three did: an account the whole workspace uses, and a database and a repo in General.
      const crew = await connect(alex, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: general.id, folder: null }] }, 'crew@acme.example');
      const run = await chatRun(sam, samChat, 'Look up the crew list');
      expect((await tool(run.client, 'run_plugin_api', { api: 'notion.search', plugin: 'crew@acme.example', input: { query: 'crew' } })).body).toMatchObject({ status: 'done' });
      await finish(sam, run.runId);
      // The same account in a task and a routine of Sales, which Casey isn't in.
      const task = (await sam.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Renew the reseller list' }).expect(201)).body as Json;
      const routine = (
        await sam.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name: 'Weekly deal review', folder: { teamId: sales.id }, instruction: 'Review the deals.', triggers: [{ kind: 'webhook' }] })
          .expect(201)
      ).body as Json;
      const called = async (summary: string, place: { task?: string; routine?: string; chat?: string }) =>
        (
          await t.db.query(
            `INSERT INTO plugin_calls (workspace_id, account_id, account_handle, provider, task_id, routine_id, chat_id, user_id, agent, api, ability, writes, summary, outcome)
             VALUES ($1, $2, 'crew@acme.example', 'notion', $3, $4, $5, $6, '{"id":"otterflo","name":"Otterflo"}', 'notion.search', 'read', false, $7, 'ran') RETURNING id`,
            [ws, crew, place.task ?? null, place.routine ?? null, place.chat ?? null, sam.userId, summary],
          )
        ).rows[0].id as string;
      const taskCall = await called('Read a page', { task: task.id });
      const routineCall = await called('Read two pages', { routine: routine.id, chat: samChat });
      const orders = (await t.db.query(`INSERT INTO sources (workspace_id, team_id, kind, name, connection) VALUES ($1, $2, 'postgres', 'Orders', '{}') RETURNING id`, [ws, general.id])).rows[0].id as string;
      await t.db.query(`INSERT INTO run_source_calls (run_id, source_id, audience_key, levels_id) VALUES ($1, $2, 'default', 'levels-1')`, [run.runId, orders]);
      await t.db.query(
        `INSERT INTO github_installations (workspace_id, provider, installation_id, account_login, account_type, repository_selection)
         SELECT $1, 'direct', '9301', 'acme', 'Organization', 'selected' WHERE NOT EXISTS (SELECT 1 FROM github_installations WHERE workspace_id = $1)`,
        [ws],
      );
      const mount = (
        await t.db.query(
          `INSERT INTO repo_mounts (workspace_id, team_id, subpath, repo, repo_id, default_branch, installation_id) VALUES ($1, $2, 'site', 'acme/site', '3002', 'main', '9301') RETURNING id`,
          [ws, general.id],
        )
      ).rows[0].id as string;
      const pushed = async (branch: string, place: { task?: string; chat?: string }) =>
        (
          await t.db.query(
            `INSERT INTO github_task_branches (workspace_id, mount_id, task_id, chat_id, branch, base_branch, started_by, pushed_sha, pushed_at)
             VALUES ($1, $2, $3, $4, $5, 'main', $6, 'abc123', now()) RETURNING id`,
            [ws, mount, place.task ?? null, place.chat ?? null, branch, sam.userId],
          )
        ).rows[0].id as string;
      const chatBranch = await pushed('otterflo/footer', { chat: samChat });
      const taskBranch = await pushed('otterflo/resellers', { task: task.id });

      const chatCall = ((await sam.agent.get(`/v1/plugins/accounts/${crew}/actions`).expect(200)).body as Json[]).find((action) => action.runId === run.runId)!.id as string;
      const mine = {
        [`call:${chatCall}`]: { kind: 'chat', chatId: samChat },
        [`call:${taskCall}`]: { kind: 'task', taskId: task.id, title: null },
        [`call:${routineCall}`]: { kind: 'routine', routineId: routine.id, name: 'Weekly deal review' },
        [`query:${run.runId}:${orders}`]: { kind: 'chat', chatId: samChat },
        [`branch:${chatBranch}`]: { kind: 'chat', chatId: samChat },
        [`branch:${taskBranch}`]: { kind: 'task', taskId: task.id, title: null },
      } as Record<string, Json | null>;
      /** What a person hears about these: from Lately (its page and each plugin's newest item), and from the account's own list. */
      const heard = async (person: Person) => {
        const lately = (await activity(person, '?limit=100').expect(200)).body as Json;
        const items = [...(lately.items as Json[]), ...(lately.plugins as Json[]).flatMap((plugin) => (plugin.latest ? [plugin.latest as Json] : []))].filter((item) => item.id in mine);
        const actions = ((await person.agent.get(`/v1/plugins/accounts/${crew}/actions`).expect(200)).body as Json[]).map((action) => ({ ...action, id: `call:${action.id}` }) as Json);
        // Everyone sees all of them, and an item says the same wherever it stands.
        expect(new Set(items.map((item) => item.id))).toEqual(new Set(Object.keys(mine)));
        expect(actions).toHaveLength(3);
        const places: Record<string, Json | null> = {};
        for (const item of [...items, ...actions]) {
          if (item.id in places) expect(item.where).toEqual(places[item.id as string]);
          places[item.id as string] = item.where as Json | null;
        }
        return { places, text: JSON.stringify([items, actions]) };
      };
      const without = (...hidden: string[]) => Object.fromEntries(Object.entries(mine).map(([id, place]) => [id, place && hidden.includes(place.kind as string) ? null : place]));

      expect((await heard(sam)).places).toEqual(mine);
      // An admin opens every task and routine, but not Sam's chat.
      const admin = await heard(dana);
      expect(admin.places).toEqual(without('chat'));
      expect(admin.text).not.toContain(samChat);
      // Casey is in neither: what was done and by whom, and no word on where.
      const other = await heard(casey);
      expect(other.places).toEqual(without('chat', 'task', 'routine'));
      for (const word of [samChat, task.id as string, routine.id as string, 'Weekly deal review']) expect(other.text).not.toContain(word);
      expect(other.text).toContain('Sam Taylor');
      // Once Sam shares the chat, its place shows; the task's and the routine's still don't.
      await sam.agent.put(`/v1/chats/${samChat}/members`).send({ people: [{ userId: casey.userId, access: 'view' }] }).expect(200);
      expect((await heard(casey)).places).toEqual(without('task', 'routine'));
      await sam.agent.delete(`/v1/chats/${samChat}/members/${casey.userId}`).expect(204);
      expect((await heard(casey)).places).toEqual(without('chat', 'task', 'routine'));
    });
  });

  describe('agents asked for', () => {
    let samRun: string;
    let alexRun: string;

    it('counts the runs that needed a plugin nobody connected, and names the newest one each person can open', async () => {
      const run = await chatRun(sam, samChat, 'List the sample items');
      samRun = run.runId;
      const found = (await tool(run.client, 'find_plugin_apis', { query: 'items' })).body as Json;
      expect(found.notConnected).toContainEqual(expect.objectContaining({ provider: 'sample-app', reason: 'not_connected' }));
      // Asked again in the same run, by running its API: still one run.
      const ran = await tool(run.client, 'run_plugin_api', { api: 'sample-app.items', input: {} });
      expect(ran.result.isError).toBe(true);
      expect(ran.result.content[0]!.text).toContain('no Sample App account');
      await finish(sam, samRun);
      const kept = (await t.db.query(`SELECT times FROM plugin_asks WHERE run_id = $1 AND provider = 'sample-app'`, [samRun])).rows;
      expect(kept).toEqual([{ times: 2 }]);

      const later = await chatRun(alex, alexChat, 'Count the sample items');
      alexRun = later.runId;
      await tool(later.client, 'find_plugin_apis', { query: 'items' });
      await finish(alex, alexRun);

      const forSam = await asked(sam);
      expect(forSam).toEqual([
        {
          provider: 'sample-app',
          providerName: 'Sample App',
          group: 'more',
          runs: 2,
          lastAt: expect.any(String),
          // Alex's run is newer, in a chat Sam can't open: Sam sees his own.
          latest: { runId: samRun, agent: { id: 'otterflo', name: expect.any(String) }, person: { userId: sam.userId, name: 'Sam Taylor' }, where: { kind: 'chat', chatId: samChat, title: 'Spring launch notes' }, at: expect.any(String) },
        },
      ]);
      expect((await asked(alex))[0]).toMatchObject({ runs: 2, latest: { runId: alexRun, where: { kind: 'chat', chatId: alexChat, title: 'Board prep' } } });
      // Casey can open neither run: the count, never which.
      expect(await asked(casey)).toEqual([expect.objectContaining({ provider: 'sample-app', runs: 2, latest: null })]);
      // Notion is connected for everyone who asked: Sam's runs never asked for it.
      expect(forSam.map((entry) => entry.provider)).not.toContain('notion');
    });

    it('leaves out what the person has a plugin of once it is connected', async () => {
      await sam.agent
        .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
        .send({ provider: 'sample-app', owner: 'me', apiKey: 'sample-key-sam-home-0001' })
        .expect(201);
      expect(await asked(sam)).toEqual([]);
      // Owners see Sam's own account's row, so it is connected for them too; Casey doesn't.
      expect(await asked(alex)).toEqual([]);
      expect((await asked(casey)).map((entry) => entry.provider)).toEqual(['sample-app']);
    });
  });

  describe('asking an admin', () => {
    let request: Json;

    it("lets a member ask, once per provider, and only for what the catalog offers", async () => {
      request = (await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'github' }).expect(201)).body as Json;
      expect(request).toMatchObject({ provider: 'github', providerName: 'GitHub', group: 'dev_and_chat', requestedBy: { userId: casey.userId, name: 'Casey Foster' }, connectedAt: null, doneAt: null });
      const again = (await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'github' }).expect(201)).body as Json;
      expect(again.id).toBe(request.id);
      await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'not-offered' }).expect(400);
      await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'Not A Provider!' }).expect(400);
      // An agent with a key can't ask on a person's behalf.
      const keyed = await fetch(`${t.url}/v1/workspaces/${ws}/plugins/requests`, {
        method: 'POST',
        headers: { authorization: `Bearer ${casey.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'github' }),
      });
      expect(keyed.status).toBe(403);
    });

    it("puts it in owners' and admins' Inbox, each marking it done for themselves, and never in members'", async () => {
      expect(await requests(alex, '?status=open')).toEqual([expect.objectContaining({ id: request.id, provider: 'github', doneAt: null })]);
      expect(await requests(dana, '?status=open')).toEqual([expect.objectContaining({ id: request.id })]);
      expect(await requests(sam)).toEqual([]);
      expect(await requests(casey)).toEqual([]);
      await casey.agent.post(`/v1/workspaces/${ws}/inbox/plugin-requests/done`).send({ all: true }).expect(403);
      await dana.agent.post(`/v1/workspaces/${ws}/inbox/plugin-requests/done`).send({}).expect(400);

      expect((await dana.agent.post(`/v1/workspaces/${ws}/inbox/plugin-requests/done`).send({ requestIds: [request.id] }).expect(200)).body).toEqual({ requestIds: [request.id] });
      expect(await requests(dana, '?status=open')).toEqual([]);
      expect(await requests(dana, '?status=handled')).toEqual([expect.objectContaining({ id: request.id, doneAt: expect.any(String) })]);
      expect(await requests(alex, '?status=open')).toEqual([expect.objectContaining({ id: request.id })]);

      // Asked again: Dana's Done stays, so one member can't put it back in every Inbox at will; Alex still has it.
      await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'github' }).expect(201);
      expect(await requests(dana, '?status=open')).toEqual([]);
      expect(await requests(dana, '?status=handled')).toEqual([expect.objectContaining({ id: request.id, doneAt: expect.any(String) })]);
      expect(await requests(alex, '?status=open')).toEqual([expect.objectContaining({ id: request.id })]);
    });

    it('is handled for everyone once a plugin of its provider is connected', async () => {
      const sampleApp = (await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'sample-app' }).expect(201)).body as Json;
      expect((await requests(alex, '?status=open')).map((item) => item.id)).toContain(sampleApp.id);
      await alex.agent
        .post(`/v1/workspaces/${ws}/plugins/accounts/key`)
        .send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: general.id, folder: null }], apiKey: 'sample-key-acme-home-0001' })
        .expect(201);
      expect((await requests(alex, '?status=open')).map((item) => item.id)).not.toContain(sampleApp.id);
      expect((await requests(dana, '?status=handled')).find((item) => item.id === sampleApp.id)).toMatchObject({ connectedAt: expect.any(String), doneAt: null });
    });

    it('counts every ask toward 20 a day, asking again for the same provider included', async () => {
      // Casey asked 4 times so far today: 3 for GitHub, once for the sample app.
      let allowed = 0;
      for (let i = 0; i < 30; i += 1) {
        const res = await casey.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'github' });
        if (res.status !== 201) {
          expect(res.status).toBe(429);
          expect(res.body.error.message).toBe('You asked 20 times today. Try again tomorrow.');
          break;
        }
        allowed += 1;
      }
      expect(allowed).toBe(16);
    });
  });
});
