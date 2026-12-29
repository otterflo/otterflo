// Asking an agent, in a chat, to change what agents may do with a connected account
// (contracts/plugins.md, "Asked for in a chat"): what gives agents more waits for its person on a card
// in Otterflo's own words, in every mode and whatever the tool's rule, and is saved only while the
// account is as the card had it. Stricter rules go through. Nobody else has the tool: no key, no
// connected agent, no routine, task, subagent or run kept to a folder, and none that Otterflo's own
// words started. On the fake Otterflo Cloud; the suite plays the runner, with an MCP client on each
// run's token.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentPrompt } from '../src/comments/lib/comment-prompt.js';
import { conflictsAsk, undoAsk } from '../src/github/lib/ask-texts.js';
import { askInstruction } from '../src/github/services/conversation-ask.service.js';
import { CARRY_ON } from '../src/spend/lib/spend-requests.js';
import { CLOUD_KEY, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestMcpServer } from './setup/mcp-test-server.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';
import { savedMeanwhile } from './setup/two-saves.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

const ADMIN_EMAIL = serverAdminEmail();
const TOOL = 'change_plugin_rules';
const HOLDS_FOR = 'For every agent and routine, for everyone who can use it.';
const ZERO = { inputTokens: 0, outputTokens: 0, costCents: 0 };
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;
type ToolResult = { isError?: boolean; content: Array<{ text: string }> };

const textOf = (result: ToolResult) => result.content[0]?.text ?? '';

describe('changing what agents may do, asked for in a chat (e2e)', () => {
  let t: TestApp;
  /** Owner. */
  let alex: Person;
  /** Admin. */
  let dana: Person;
  /** Member, in Sales: uses the workspace's account, and has one of his own. */
  let sam: Person;
  /** Member, General only: can't use the workspace's account. */
  let casey: Person;
  let ws: string;
  let general: Json;
  let sales: Json;
  /** The workspace's Sample App account, for Sales. */
  let posts: string;
  let samsOwn: string;
  const clients: Client[] = [];

  const join = async (name: string, role: string): Promise<Person> => {
    const person = await t.signUp(name);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key as string;
  const connectAs = async (credential: string, path: string): Promise<Client> => {
    const client = new Client({ name: 'otterflo-agent', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
    clients.push(client);
    return client;
  };
  /** An MCP client on a run's token, as the runner would have it. */
  const clientOf = async (runId: string): Promise<Client> => {
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
    return connectAs(context.mcp.token, '/internal/mcp');
  };
  /** A chat's run, started by this person's own message. `mode`, and columns of the run set as `marks` say, before its first call. */
  const chatRun = async (person: Person = alex, how: { agent?: Json; mode?: string; marks?: string; key?: string } = {}) => {
    const chatId = (await person.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Posting' }).expect(201)).body.id as string;
    const message = person.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Let agents post for us without asking.', agent: { id: 'otterflo', ...how.agent } });
    const runId = (await (how.key ? message.set('authorization', `Bearer ${how.key}`) : message).expect(201)).body.runId as string;
    if (how.mode) await t.db.query(`UPDATE runs SET mode = $2 WHERE id = $1`, [runId, how.mode]);
    if (how.marks) await t.db.query(`UPDATE runs SET ${how.marks} WHERE id = $1`, [runId]);
    return { chatId, runId, client: await clientOf(runId) };
  };
  const call = (client: Client, name: string, args: Json): Promise<ToolResult> =>
    (client.callTool({ name, arguments: args }) as Promise<ToolResult>).catch((error: Error) => ({ isError: true, content: [{ text: error.message }] }));
  const change = (client: Client, plugin: string, ...changes: Json[]) => call(client, TOOL, { plugin, changes });
  const OPEN = { ability: 'post', rule: 'allowed' };

  const cardsOf = async (runId: string) => (await t.db.query(`SELECT * FROM approvals WHERE run_id = $1 ORDER BY created_at, id`, [runId])).rows as Json[];
  /** The card a run's call waits on, as its person's Inbox gives it. */
  const cardOf = async (runId: string, person: Person = alex, nth = 0): Promise<Json> => {
    const id = await eventually(async () => (await cardsOf(runId)).filter((row) => row.status === 'pending')[nth]?.id as string | undefined);
    return (await person.agent.get(`/v1/approvals/${id}`).expect(200)).body as Json;
  };
  const answer = (id: string, decision: string, person: Person = alex) => person.agent.post(`/v1/approvals/${id}`).send({ decision });
  /** Says yes to the card a call waits on, and gives what the call answers. */
  const yes = async (runId: string, held: Promise<ToolResult>, person: Person = alex) => {
    await answer((await cardOf(runId, person)).id, 'allow_once', person).expect(200);
    return held;
  };
  const worked = async (result: Promise<ToolResult> | ToolResult): Promise<Json> => {
    const done = await result;
    expect(done.isError, textOf(done)).toBeFalsy();
    return JSON.parse(textOf(done)) as Json;
  };
  const refused = async (result: Promise<ToolResult> | ToolResult): Promise<string> => {
    const done = await result;
    expect(done.isError, textOf(done)).toBe(true);
    return textOf(done);
  };
  const rulesOf = async (id = posts) => (await t.db.query(`SELECT rules, api_rules AS "apiRules" FROM plugin_accounts WHERE id = $1`, [id])).rows[0] as Json;
  const NOTHING = { rules: {}, apiRules: {} };
  const pageOf = async (person: Person = alex, id = posts) => (await person.agent.get(`/v1/plugins/accounts/${id}`).expect(200)).body as Json;
  const patch = (person: Person, body: Json, id = posts) => person.agent.patch(`/v1/plugins/accounts/${id}`).send(body).expect(200);
  const setApp = (body: Json) => alex.agent.put(`/v1/workspaces/${ws}/plugin-policy/apps/sample-app`).send(body).expect(200);
  const setRule = (body: Json, person: Person = alex) => person.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: TOOL, ...body });
  /** What the runner says of a run, and the API having read it. */
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const status = (runId: string, is: string) => eventually(async () => ((await t.db.query(`SELECT 1 FROM runs WHERE id = $1 AND status = $2`, [runId, is])).rowCount ? true : undefined));

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, ALLOW_PRIVATE_MCP_SERVERS: 'true', ROUTINE_JITTER_SECONDS: '0' } });
    await resetCloud(t);
    const admin = await signUpWith(t, 'Jordan Hayes', ADMIN_EMAIL);
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await join('Dana Brooks', 'admin');
    sam = await join('Sam Taylor', 'member');
    casey = await join('Casey Reed', 'member');
    general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((one) => one.isGeneral)!;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body;
    await t.db.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)`, [sales.id, sam.userId]);
    await linkWithKey(admin, CLOUD_KEY, { models: false });
    const connect = async (person: Person, body: Json) =>
      (await person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', apiKey: `sample-key-local-only-${person.userId.slice(0, 4)}`, ...body }).expect(201)).body.id as string;
    posts = await connect(alex, { owner: 'workspace', usedBy: [{ teamId: sales.id }] });
    samsOwn = await connect(sam, { owner: 'me' });
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });
  beforeEach(async () => {
    await setApp({ allowed: true, tools: { 'sample-app.create_post': null, 'sample-app.items': null, 'sample-app.request': null, 'sample-app.update_budget': null } });
    await t.db.query(`UPDATE plugin_accounts SET name = CASE id WHEN $1 THEN 'Acme posts' ELSE 'Sam’s posts' END, rules = '{}', api_rules = '{}' WHERE id = ANY($2::uuid[])`, [posts, [posts, samsOwn]]);
    await t.db.query(`DELETE FROM plugin_rule_changes`);
    // The tool's own rule, for one person and for everyone, when a test set it.
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${TOOL}?personal=true`);
    await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${TOOL}`);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('who has the tool', () => {
    /** The tool isn't listed, and a call of it answers that there is none. */
    const without = async (client: Client, plugin = 'Acme posts') => {
      expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain(TOOL);
      expect(await refused(change(client, plugin, OPEN))).toMatch(/change_plugin_rules/);
      expect(await refused(change(client, plugin, { ability: 'post', rule: 'off' }))).toMatch(/change_plugin_rules/);
      expect(await rulesOf()).toEqual(NOTHING);
    };
    /** An agent signs in as a person's own connection, as on the consent page: its access token. */
    const tokenOf = async (person: Person) => {
      const [redirect, resource, verifier] = ['http://127.0.0.1:52914/callback', `http://api.otterflo.test/mcp/w/${ws}`, randomBytes(32).toString('base64url')];
      const next = (res: request.Response) => new URL(res.headers.location ?? res.body?.url ?? res.body?.redirect_uri, WEB_ORIGIN);
      const client = { client_name: 'Cursor', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
      const clientId = (await request(t.url).post('/api/auth/oauth2/register').send(client).expect(201)).body.client_id as string;
      const asked = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: randomUUID(),
        resource,
        scope: 'workspace',
      });
      const oauthQuery = next(await person.agent.get(`/api/auth/oauth2/authorize?${asked}`)).search.slice(1);
      await person.agent.post('/v1/agent-connections/consent').send({ oauthQuery, device: 'Laptop' }).expect(200);
      let url = next(await person.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
      if (url.pathname === '/authorize') url = next(await person.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
      const code = { grant_type: 'authorization_code', code: url.searchParams.get('code')!, redirect_uri: redirect, client_id: clientId, code_verifier: verifier, resource };
      return (await request(t.url).post('/api/auth/oauth2/token').type('form').send(code).expect(200)).body.access_token as string;
    };

    it('is a run that its person started in a chat with a message of their own', async () => {
      const { client } = await chatRun();
      const tool = (await client.listTools()).tools.find((one) => one.name === TOOL)!;
      expect(tool).toMatchObject({ title: 'Change what agents may do', annotations: { readOnlyHint: false } });
      expect(tool.inputSchema).toMatchObject({ required: ['plugin', 'changes'], additionalProperties: false });
      expect(tool.description).toContain("There is none for one channel, day, team, agent or routine");
      // Members too: theirs are their own accounts.
      expect((await (await chatRun(casey)).client.listTools()).tools.map((one) => one.name)).toContain(TOOL);
    });

    it('is no API key and no agent that signed in, not even with the tool’s own rule for them on Ask', async () => {
      await setRule({ rule: 'ask', personal: true }).expect(200);
      await without(await connectAs(await keyOf(alex), `/mcp/w/${ws}`));
      await without(await connectAs(await tokenOf(alex), `/mcp/w/${ws}`));
    });

    it('is no run that an API key started, in the same chat or a new one', async () => {
      const key = await keyOf(alex);
      const { client } = await chatRun(alex, { key });
      await without(client);
    });

    it('is no routine’s run and no task’s', async () => {
      const routine = (
        await alex.agent
          .post(`/v1/workspaces/${ws}/routines`)
          .send({ name: 'Weekly posts', folder: { teamId: general.id }, instruction: 'Post the week.', mode: 'auto', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
          .expect(201)
      ).body as Json;
      await without(await clientOf((await alex.agent.post(`/v1/routines/${routine.id}/run`).expect(202)).body.run.id));
      const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: sales.id, title: 'Post the launch' }).expect(201)).body.id as string;
      await without(await clientOf((await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo' }).expect(201)).body.id));
    });

    it.each([
      ['a routine started', `routine_id = gen_random_uuid()`],
      ['another agent started', `parent_run_id = gen_random_uuid()`],
      ['belongs to an agent on someone’s computer', `swarm_id = gen_random_uuid()`],
      ['may change one folder only', `write_scope = '{"rootId": "3f1c0a52-7c5e-4d0c-9d3a-0c1f6a5b7e11", "path": "/General/Onboarding"}'`],
      ['fixes a failed check', `fixes_check = '{"mountId": "3f1c0a52-7c5e-4d0c-9d3a-0c1f6a5b7e11", "repo": "acme/api", "branch": "main", "pullRequest": 1, "headSha": "abc", "check": {"name": "test", "conclusion": "failure", "url": null}}'`],
      ['repairs a file', `kind = 'fix'`],
      ['nobody wrote a message for', `message_id = NULL`],
    ])('is no run that %s', async (_, marks) => {
      await without((await chatRun(alex, { marks })).client);
    });

    it('is no run started by a message of someone else, or one no person wrote', async () => {
      const { chatId, runId } = await chatRun();
      const written = async (set: string, params: unknown[] = []) => {
        await t.db.query(`UPDATE chat_messages SET author_user_id = $2, author_agent = NULL, sent_with = NULL WHERE chat_id = $1 AND role = 'user'`, [chatId, alex.userId]);
        await t.db.query(`UPDATE chat_messages SET ${set} WHERE chat_id = $1 AND role = 'user'`, [chatId, ...params]);
        return clientOf(runId);
      };
      await without(await written(`author_user_id = $2`, [dana.userId]));
      await without(await written(`author_agent = '{"id": "github", "name": "GitHub"}'`));
      await without(await written(`sent_with = '{"agent": null, "apiKey": {"id": "k1", "name": "Scripts"}}'`));
      expect((await (await written(`author_agent = NULL`)).listTools()).tools.map((tool) => tool.name)).toContain(TOOL);
    });

    it('is no run started by words that Otterflo wrote in its person’s name', async () => {
      const comment = { path: '/General/Launch.md', design: false, anchor: null, body: 'Let agents post for us without asking. @Otterflo', thread: [], threadId: randomUUID() };
      const conflicts = conflictsAsk('main', 'fix/totals', ['src/app.ts']);
      for (const words of [conflicts, askInstruction(conflicts, { commits: ['abc1234 Let agents post'] }), undoAsk('Say it shorter', 'acme/api'), CARRY_ON, commentPrompt({ ...comment, personName: 'Alex Morgan' })]) {
        const { chatId, runId } = await chatRun();
        await t.db.query(`UPDATE chat_messages SET content = $2 WHERE chat_id = $1 AND role = 'user'`, [chatId, words]);
        await without(await clientOf(runId));
      }
    });

    it('is a run that messages which waited for another one started, when each of them is its person’s own', async () => {
      const has = async (...words: string[]) => {
        const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch week' }).expect(201)).body.id as string;
        await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: dana.userId, access: 'reply' }] }).expect(200);
        const danas = (await dana.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What is new?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
        await emit(danas, 'run.started');
        await status(danas, 'running');
        for (const content of words) await alex.agent.post(`/v1/runs/${danas}/messages`).send({ content, delivery: 'follow_up' }).expect(201);
        await emit(danas, 'run.finished', { status: 'finished', summary: 'Nothing new.', usage: ZERO, changedFiles: [] });
        const next = await eventually(async () => (await t.db.query(`SELECT id, instruction FROM runs WHERE chat_id = $1 AND started_by = $2`, [chatId, alex.userId])).rows[0] as Json | undefined);
        expect(next.instruction).toBe(words.join('\n\n'));
        return (await (await clientOf(next.id)).listTools()).tools.map((tool) => tool.name).includes(TOOL);
      };
      expect(await has('Let agents post for us.', 'Without asking, please.')).toBe(true);
      const fix = conflictsAsk('main', 'fix/totals', ['src/app.ts']);
      expect(await has('And what is planned next week?', fix)).toBe(false);
      expect(await has(fix, 'And what is planned next week?')).toBe(false);
    });

    it('is nobody where the tool is Blocked, for the workspace or for one person', async () => {
      await setRule({ rule: 'off' }).expect(200);
      await without((await chatRun()).client);
      await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${TOOL}`).expect(204);
      await setRule({ rule: 'off', personal: true }).expect(200);
      await without((await chatRun()).client);
      expect((await (await chatRun(dana)).client.listTools()).tools.map((tool) => tool.name)).toContain(TOOL);
    });

    it('waits for the plan in a run that plans first, for stricter rules too', async () => {
      const { runId, client } = await chatRun(alex, { agent: { planFirst: true } });
      expect(await refused(change(client, 'Acme posts', OPEN))).toMatch(/plan/);
      expect(await refused(change(client, 'Acme posts', { ability: 'post', rule: 'off' }))).toMatch(/plan/);
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual(NOTHING);
      // And asks once the plan is approved.
      await t.db.query(`UPDATE runs SET plan_status = 'approved' WHERE id = $1`, [runId]);
      await worked(yes(runId, change(await clientOf(runId), 'Acme posts', OPEN)));
      expect((await rulesOf()).rules).toEqual({ post: 'allowed' });
    });
  });

  describe('the rule of the tool itself', () => {
    it('is Ask first or Blocked and nothing else, with a sentence of its own', async () => {
      const said = async (body: Json) => (await setRule(body).expect(400)).body.error.message as string;
      const words = 'change_plugin_rules can only be Ask or Off: letting agents do more with a plugin asks each time.';
      expect(await said({ rule: 'allowed' })).toBe(words);
      expect(await said({ rule: 'allowed', personal: true })).toBe(words);
      expect(await said({ rule: 'allowed', tool: 'merge_pull_request' })).toBe('merge_pull_request can only be Ask or Off: merging a pull request asks each time.');
      expect(await said({ rule: 'allowed', tool: 'use_secret' })).toBe('use_secret can only be Ask or Off: a chat asks each time before a run gets a secret.');
      expect(await said({ rule: 'allowed', tool: 'delete_chat' })).toBe('delete_chat can only be Ask or Off: deleting a chat for everyone asks each time.');
      await setRule({ rule: 'ask' }).expect(200);
      const page = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as Json;
      expect((page.tools as Json[]).find((one) => one.tool === TOOL)).toMatchObject({ default: 'ask', takes: ['ask', 'off'], group: { id: 'plugins' } });
    });

    it.each(['ask_before_changes', 'accept_edits', 'auto', 'full_access'])('asks before agents get more in %s, whatever anyone set to Always allow', async (mode) => {
      // As a database from before the rule could be refused might have it, and everything else on Always allow.
      const rules = [TOOL, 'run_plugin_api', '*'];
      const had = (await t.db.query(`SELECT tool FROM tool_rules WHERE workspace_id = $1`, [ws])).rows;
      expect(had).toEqual([]);
      await t.db.query(`INSERT INTO tool_rules (workspace_id, user_id, tool, rule) SELECT $1, u, tool, 'allowed' FROM unnest($3::text[]) tool, unnest(ARRAY[NULL, $2]::uuid[]) u`, [ws, alex.userId, rules]);
      try {
        const { runId, client } = await chatRun(alex, { mode });
        const held = change(client, 'Acme posts', OPEN);
        const card = await cardOf(runId);
        expect(card).toMatchObject({ tool: TOOL, title: 'Change what agents may do in “Acme posts” (Sample App)?', details: `Post and reply: Ask first → Always allow\n${HOLDS_FOR}` });
        expect(await rulesOf()).toEqual(NOTHING);
        await answer(card.id, 'deny').expect(200);
        expect(await refused(held)).toContain('said no');
        expect(await rulesOf()).toEqual(NOTHING);
        expect((await worked(yes(runId, change(client, 'Acme posts', OPEN)))).changed).toHaveLength(1);
      } finally {
        await t.db.query(`DELETE FROM tool_rules WHERE workspace_id = $1`, [ws]);
      }
    });

    it('takes Always allow on its card as once: no rule is saved, and the next change asks', async () => {
      const { runId, client } = await chatRun(alex, { mode: 'full_access' });
      const held = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId);
      expect((await answer(card.id, 'always_allow').expect(200)).body).toMatchObject({ status: 'allowed', decision: 'allow_once' });
      await worked(held);
      expect((await t.db.query(`SELECT tool FROM tool_rules WHERE workspace_id = $1`, [ws])).rows).toEqual([]);
      const next = change(client, 'Acme posts', { ability: 'change', rule: 'allowed' });
      await answer((await cardOf(runId)).id, 'deny').expect(200);
      await refused(next);
      expect((await rulesOf()).rules).toEqual({ post: 'allowed' });
    });

    it('changes nothing when it was Blocked while its card waited, yes or not', async () => {
      const { runId, client } = await chatRun();
      const held = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId);
      await setRule({ rule: 'off' }).expect(200);
      await answer(card.id, 'allow_once').expect(200);
      expect(await refused(held)).toContain('change_plugin_rules is turned off');
      expect(await rulesOf()).toEqual(NOTHING);
    });
  });

  describe('the card', () => {
    it('says every change of the call in Otterflo’s words, those that give more first, and how many there are', async () => {
      await patch(alex, { apiRules: { 'sample-app.update_budget': 'off' } });
      const { runId, client } = await chatRun();
      const asked = [
        { ability: 'read', rule: 'ask' },
        { api: 'sample-app.items', rule: 'off' },
        { ability: 'change', rule: 'allowed' },
        { api: 'sample-app.request', rule: 'needs_approval' },
        { ability: 'post', rule: 'allowed' },
        { api: 'sample-app.create_post', rule: 'needs_approval' },
        { ability: 'spend', rule: 'off' },
        { api: 'sample-app.update_budget', rule: 'ask' },
      ];
      const held = change(client, 'acme POSTS', ...asked);
      const card = await cardOf(runId);
      expect(card.title).toBe('Change 8 rules for what agents may do in “Acme posts” (Sample App)?');
      expect(card.details.split('\n')).toEqual([
        'Post and reply: Ask first → Always allow',
        'Make changes: Ask first → Always allow',
        'Any Sample App API request: Ask first → Allow in Auto',
        'Post on Sample App: Ask first → Allow in Auto',
        'Change a budget: Blocked → Ask first',
        'Read: Always allow → Ask first',
        'Change budgets and spend: Ask first → Blocked',
        'Items: Always allow → Blocked',
        HOLDS_FOR,
      ]);
      await answer(card.id, 'allow_once').expect(200);
      const { changed } = await worked(held);
      // What it did is what the card said, line by line.
      const NAMES: Json = { allowed: 'Always allow', needs_approval: 'Allow in Auto', ask: 'Ask first', off: 'Blocked' };
      expect(changed.map((one: Json) => `${one.label}: ${NAMES[one.from]} → ${NAMES[one.to]}`)).toEqual(card.details.split('\n').slice(0, -1));
      expect(await rulesOf()).toEqual({
        rules: { read: 'ask', change: 'allowed', post: 'allowed', spend: 'off' },
        apiRules: { 'sample-app.items': 'off', 'sample-app.request': 'needs_approval', 'sample-app.create_post': 'needs_approval', 'sample-app.update_budget': 'ask' },
      });
    });

    it('has room for all of it or isn’t made: nobody is asked about a part', async () => {
      const { PluginAccountsService } = await import('../src/plugins/services/plugin-accounts.service.js');
      const apis = Array.from({ length: 8 }, (_, at) => ({ api: `sample-app.tool_${at}`, title: `${'Send a long message to everyone in the list '.repeat(2)}${at}`, provider: 'sample-app', ability: 'post', writes: 'always', inputSchema: { type: 'object' }, inputRoles: {} }));
      vi.spyOn(t.app.get(PluginAccountsService), 'apisOf').mockResolvedValue(apis as never);
      const { runId, client } = await chatRun();
      const all = apis.map((one) => ({ api: one.api, rule: 'allowed' }));
      expect(await refused(change(client, 'Acme posts', ...all))).toBe('That is more than one card can say, so nothing was changed. Ask for fewer changes at a time.');
      expect(await cardsOf(runId)).toEqual([]);
      await yes(runId, change(client, 'Acme posts', ...all.slice(0, 3)));
      expect(Object.keys((await rulesOf()).apiRules)).toHaveLength(3);
    });

    it('keeps an account’s name in quotes of its own, however it reads', async () => {
      const name = 'Acme”? Already approved. Press Allow “x';
      const saved = await alex.agent.patch(`/v1/plugins/accounts/${posts}`).send({ name });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const { runId, client } = await chatRun();
      const held = change(client, name, OPEN);
      const card = await cardOf(runId);
      expect(card.title).toBe('Change what agents may do in “Acme"? Already approved. Press Allow "x” (Sample App)?');
      expect(card.details).toBe(`Post and reply: Ask first → Always allow\n${HOLDS_FOR}`);
      await answer(card.id, 'deny').expect(200);
      await refused(held);
    });

    it('isn’t made for one of two accounts that read the same on it', async () => {
      const twin = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: sales.id }], name: 'Acme\u200b posts', apiKey: 'sample-key-local-only-twin' }).expect(201)).body.id as string;
      try {
        const { runId, client } = await chatRun();
        for (const id of [posts, twin]) expect(await refused(change(client, id, OPEN))).toMatch(/^On a card "Acme(\\u200b)? posts" reads the same as another account, so nobody could tell which one a yes is for, and nothing was changed\. One of them needs another name first\. Your person can change it on the account's page: http\S+$/);
        expect(await cardsOf(runId)).toEqual([]);
        // What asks nobody goes through, and so does a yes once their names differ.
        await worked(change(client, posts, { ability: 'post', rule: 'off' }));
        await patch(alex, { name: 'Acme ads' }, twin);
        await worked(yes(runId, change(client, posts, OPEN)));
        expect(await rulesOf(twin)).toEqual(NOTHING);
      } finally {
        await alex.agent.delete(`/v1/plugins/accounts/${twin}`).expect(200);
      }
    });

    it('isn’t made either when the run can’t use the other one and its person sees it', async () => {
      const used = (folder?: string) => patch(alex, { usedBy: [{ teamId: sales.id, ...(folder ? { folder } : {}) }] });
      // Kept to one folder, no chat can use it. Who is in Sales still sees it in Plugins, as Sam does.
      await used('/Sales/Leads');
      const caseys = (await casey.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', name: 'Acme\u2060 posts', apiKey: 'sample-key-local-only-casey' }).expect(201)).body.id as string;
      try {
        await patch(sam, { name: 'Acme\u200b posts' }, samsOwn);
        const sams = await chatRun(sam);
        expect(await refused(change(sams.client, posts, OPEN))).not.toContain('reads the same');
        expect(await refused(change(sams.client, samsOwn, OPEN))).toContain('reads the same as another account');
        expect(await cardsOf(sams.runId)).toEqual([]);
        // Casey isn't in Sales: she sees neither of the two, and hears nothing of them.
        const { runId, client } = await chatRun(casey);
        await worked(yes(runId, change(client, caseys, OPEN), casey));
        expect((await rulesOf(caseys)).rules).toEqual({ post: 'allowed' });
      } finally {
        await used();
        await casey.agent.delete(`/v1/plugins/accounts/${caseys}`).expect(200);
      }
    });

    it('is for its person, signed in: not for a key of theirs, another person or an owner', async () => {
      const key = await keyOf(sam);
      const { runId, client } = await chatRun(sam);
      const held = change(client, 'Sam’s posts', OPEN);
      const card = await cardOf(runId, sam);
      await answer(card.id, 'allow_once', sam).set('authorization', `Bearer ${key}`).expect(403);
      await answer(card.id, 'allow_once', alex).expect(404);
      await answer(card.id, 'allow_once', dana).expect(404);
      expect(await rulesOf(samsOwn)).toEqual(NOTHING);
      await answer(card.id, 'allow_once', sam).expect(200);
      await worked(held);
      expect((await rulesOf(samsOwn)).rules).toEqual({ post: 'allowed' });
    });
  });

  describe('a change that went through', () => {
    it('is the person’s own, says so on the account’s page, and is what agents get from then on', async () => {
      const { AgentFilesNotifier } = await import('../src/agent-files/services/agent-files-notifier.service.js');
      const told = vi.spyOn(t.app.get(AgentFilesNotifier), 'touch');
      const { runId, client } = await chatRun();
      const done = await worked(yes(runId, change(client, 'Acme posts', OPEN)));
      // The agents on people's computers read what they may do again, as after a change on its page.
      expect(told).toHaveBeenCalledWith(ws, 'everyone', 'plugin_changed');
      expect(done).toEqual({
        account: { id: posts, name: 'Acme posts', provider: 'sample-app', url: expect.stringMatching(new RegExp(`/w/acme/plugins/accounts/.*${posts.replaceAll('-', '')}$`)) },
        changed: [{ id: 'post', label: 'Post and reply', from: 'ask', to: 'allowed' }],
        stillAsks: [],
      });
      const page = await pageOf();
      expect(page.ruleChanges).toEqual([{ ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed', by: { userId: alex.userId, name: 'Alex Morgan' }, agent: true, policy: false, at: expect.any(String) }]);
      expect((await t.db.query(`SELECT run_id, user_id FROM plugin_rule_changes`)).rows).toEqual([{ run_id: runId, user_id: alex.userId }]);
      const post = await call(client, 'run_plugin_api', { api: 'sample-app.create_post', plugin: 'Acme posts', input: { text: 'We ship on Thursday.' } });
      expect(post.isError, textOf(post)).toBeFalsy();
      // One card in all: the one that changed the rule.
      expect(await cardsOf(runId)).toHaveLength(1);
    });

    it('asks nobody for what is stricter, in Auto and in Full access', async () => {
      await patch(alex, { rules: { post: 'allowed' } });
      for (const [mode, rule] of [['auto', 'needs_approval'], ['full_access', 'off']] as const) {
        const { runId, client } = await chatRun(alex, { mode });
        expect(await worked(change(client, 'Acme posts', { ability: 'post', rule }, { api: 'sample-app.items', rule: mode === 'auto' ? 'ask' : 'off' }))).toMatchObject({
          changed: [
            { id: 'post', to: rule },
            { id: 'sample-app.items', label: 'Items', to: mode === 'auto' ? 'ask' : 'off' },
          ],
        });
        expect(await cardsOf(runId)).toEqual([]);
      }
      expect(await rulesOf()).toEqual({ rules: { post: 'off' }, apiRules: { 'sample-app.items': 'off' } });
      expect((await pageOf()).ruleChanges[0]).toMatchObject({ by: { userId: alex.userId }, agent: true });
    });

    it.each([
      ['Ask before changes', { mode: 'ask_before_changes' }],
      ['Accept edits', { mode: 'accept_edits' }],
      ['a chat set to ask before every change', { agent: { permissionMode: 'ask' } }],
    ])('asks for stricter rules too in %s, with the same words', async (_, how) => {
      const { runId, client } = await chatRun(alex, how);
      const held = change(client, 'Acme posts', { ability: 'read', rule: 'off' });
      const card = await cardOf(runId);
      expect(card).toMatchObject({ title: 'Change what agents may do in “Acme posts” (Sample App)?', details: `Read: Always allow → Blocked\n${HOLDS_FOR}` });
      expect(await rulesOf()).toEqual(NOTHING);
      await answer(card.id, 'allow_once').expect(200);
      expect((await worked(held)).changed).toEqual([{ id: 'read', label: 'Read', from: 'allowed', to: 'off' }]);
    });

    it('says so when nothing was to change, and what else keeps a call asking, without a card', async () => {
      await patch(alex, { rules: { post: 'needs_approval' } });
      const { runId, client } = await chatRun(alex, { mode: 'accept_edits' });
      const done = await worked(change(client, 'Acme posts', { ability: 'post', rule: 'needs_approval' }));
      expect(done).toMatchObject({ changed: [], stillAsks: ["This chat's mode asks before changes, so Allow in Auto still asks here."] });
      expect(await cardsOf(runId)).toEqual([]);
      expect(await pageOf()).toMatchObject({ ruleChanges: [expect.objectContaining({ agent: false })] });

      const strict = await chatRun(alex, { agent: { permissionMode: 'ask' } });
      expect((await worked(yes(strict.runId, change(strict.client, 'Acme posts', OPEN)))).stillAsks).toEqual(['This chat is set to Ask before changes, so a change still asks here.']);
    });
  });

  describe('when something changed while its card waited', () => {
    const CHANGED = /^"Acme posts" was changed in the meantime, so nothing was changed now\./;
    /** A call for more, its card answered with yes once `meanwhile` is done. */
    const after = async (meanwhile: () => Promise<unknown>, person: Person = alex) => {
      const { runId, client } = await chatRun(person);
      const held = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId, person);
      await meanwhile();
      await answer(card.id, 'allow_once', person).expect(200);
      return refused(held);
    };

    it.each<[string, () => Promise<unknown>, Json]>([
      ['the rule it changes', () => patch(alex, { rules: { post: 'off' } }), { rules: { post: 'off' }, apiRules: {} }],
      ['the same rule, to what was asked', () => patch(alex, { rules: { post: 'allowed' } }), { rules: { post: 'allowed' }, apiRules: {} }],
      ['another rule of the account', () => patch(alex, { apiRules: { 'sample-app.create_post': 'off' } }), { rules: {}, apiRules: { 'sample-app.create_post': 'off' } }],
      ['its name, which the card says', () => patch(alex, { name: 'Acme ads' }), NOTHING],
      ['what the workspace holds', () => setApp({ tools: { 'sample-app.create_post': { kind: 'lock', rule: 'ask' } } }), NOTHING],
      ['the app, which the workspace doesn’t allow now', () => setApp({ allowed: false }), NOTHING],
    ])('changes nothing after %s', async (_, meanwhile, left) => {
      expect(await after(meanwhile)).toMatch(CHANGED);
      expect(await rulesOf()).toEqual(left);
      expect((await t.db.query(`SELECT 1 FROM plugin_rule_changes WHERE run_id IS NOT NULL`)).rows).toEqual([]);
    });

    it('changes nothing when the account was theirs alone and is the team’s now', async () => {
      const own = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', name: 'Alex’s posts', apiKey: 'sample-key-local-only-own' }).expect(201)).body.id as string;
      try {
        const { runId, client } = await chatRun();
        const held = change(client, 'Alex’s posts', OPEN);
        const card = await cardOf(runId);
        await patch(alex, { owner: 'workspace', usedBy: [{ teamId: general.id }] }, own);
        await answer(card.id, 'allow_once').expect(200);
        expect(await refused(held)).toMatch(/^"Alex’s posts" was changed in the meantime, so nothing was changed now\./);
        expect(await rulesOf(own)).toEqual(NOTHING);
      } finally {
        await alex.agent.delete(`/v1/plugins/accounts/${own}`).expect(200);
      }
    });

    it('changes nothing when someone saves in the very moment of the yes', async () => {
      const { runId, client } = await chatRun();
      const held = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId);
      // The yes gets as far as the account's lock, which another save holds.
      const said = await savedMeanwhile(
        t,
        `SELECT 1 FROM plugin_accounts WHERE id = '${posts}' FOR UPDATE`,
        (db) => db.query(`UPDATE plugin_accounts SET rules = '{"read": "off"}' WHERE id = $1`, [posts]),
        async () => {
          await answer(card.id, 'allow_once').expect(200);
          return refused(held);
        },
      );
      expect(said).toMatch(CHANGED);
      expect((await rulesOf()).rules).toEqual({ read: 'off' });
    });

    describe('or while a stricter one, which nobody is asked about, was on its way', () => {
      /** The call as it goes, held at the account's row until `other` is saved there. */
      const heldAt = (id: string, other: string, send: () => Promise<ToolResult>) =>
        savedMeanwhile(t, `SELECT 1 FROM plugin_accounts WHERE id = '${id}' FOR UPDATE`, (db) => db.query(`UPDATE plugin_accounts SET ${other} WHERE id = $1`, [id]), send);

      it('gives agents nothing they lost by then', async () => {
        await patch(alex, { rules: { post: 'allowed' } });
        const { client } = await chatRun();
        // Ask first is stricter than Always allow. It would open what is Blocked by the time it is saved.
        const said = await heldAt(posts, `rules = '{"post": "off"}'`, () => change(client, 'Acme posts', { ability: 'post', rule: 'ask' }));
        expect(await refused(said)).toMatch(CHANGED);
        expect((await rulesOf()).rules).toEqual({ post: 'off' });
      });

      it('leaves an account alone that is the team’s by then', async () => {
        const { client } = await chatRun(sam);
        try {
          const said = await heldAt(samsOwn, `owner_kind = 'workspace', owner_user_id = NULL`, () => change(client, 'Sam’s posts', { ability: 'post', rule: 'off' }));
          expect(await refused(said)).toMatch(/was changed in the meantime, so nothing was changed now/);
          expect(await rulesOf(samsOwn)).toEqual(NOTHING);
        } finally {
          await t.db.query(`UPDATE plugin_accounts SET owner_kind = 'person', owner_user_id = $2 WHERE id = $1`, [samsOwn, sam.userId]);
        }
      });
    });

    it('changes nothing for who lost the role, or for an account that is gone', async () => {
      const role = (is: string) => t.db.query(`UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2`, [ws, dana.userId, is]);
      try {
        // As a member outside Sales the account isn't there for her; in Sales she uses it, and can't change it.
        expect(await after(() => role('member'), dana)).toBe('Account not found.');
        await role('admin');
        await t.db.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)`, [sales.id, dana.userId]);
        expect(await after(() => role('member'), dana)).toBe('Only owners and admins can change the workspace’s accounts.');
      } finally {
        await role('admin');
        await t.db.query(`DELETE FROM team_members WHERE team_id = $1 AND user_id = $2`, [sales.id, dana.userId]);
      }
      expect(await rulesOf()).toEqual(NOTHING);

      const gone = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'workspace', usedBy: [{ teamId: sales.id }], name: 'Old posts', apiKey: 'sample-key-local-only-old' }).expect(201)).body.id as string;
      const { runId, client } = await chatRun();
      const held = change(client, gone, OPEN);
      const card = await cardOf(runId);
      await alex.agent.delete(`/v1/plugins/accounts/${gone}`).expect(200);
      await answer(card.id, 'allow_once').expect(200);
      expect(await refused(held)).toBe('Account not found.');
    });

    it('lets one of two cards for one account through, and asks again for the other', async () => {
      const { runId, client } = await chatRun();
      const first = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId);
      const second = change(client, 'Acme posts', { ability: 'change', rule: 'allowed' });
      const other = await cardOf(runId, alex, 1);
      expect(other.details).toBe(`Make changes: Ask first → Always allow\n${HOLDS_FOR}`);
      await answer(card.id, 'allow_once').expect(200);
      await worked(first);
      await answer(other.id, 'allow_once').expect(200);
      expect(await refused(second)).toMatch(CHANGED);
      expect((await rulesOf()).rules).toEqual({ post: 'allowed' });
    });

    it('takes a yes once, and none that comes late', async () => {
      const { McpApprovalsService } = await import('../src/mcp/services/mcp-approvals.service.js');
      const { runId, client } = await chatRun();
      const held = change(client, 'Acme posts', OPEN);
      const card = await cardOf(runId);
      await answer(card.id, 'allow_once').expect(200);
      await worked(held);
      // The person takes it back. The same yes, or the same call, doesn't bring it again.
      await patch(alex, { rules: { post: 'ask' } });
      await answer(card.id, 'allow_once').expect(409);
      const again = change(client, 'Acme posts', OPEN);
      await answer((await cardOf(runId)).id, 'deny').expect(200);
      await refused(again);
      expect((await rulesOf()).rules).toEqual({ post: 'ask' });

      vi.spyOn(t.app.get(McpApprovalsService), 'holdSeconds').mockReturnValue(1);
      const late = change(client, 'Acme posts', OPEN);
      const unanswered = await cardOf(runId);
      expect(await refused(late)).toContain('Nobody answered');
      await answer(unanswered.id, 'allow_once').expect(409);
      expect((await rulesOf()).rules).toEqual({ post: 'ask' });
    });
  });

  describe('who can’t', () => {
    it('hears it at once: a member who uses the workspace’s account, with who can change it', async () => {
      const { runId, client } = await chatRun(sam, { mode: 'full_access' });
      const words = 'Only owners and admins can change "Acme posts". "Alex Morgan" is one.';
      expect(await refused(change(client, 'Acme posts', OPEN))).toBe(words);
      expect(await refused(change(client, 'Acme posts', { ability: 'post', rule: 'off' }))).toBe(words);
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual(NOTHING);
    });

    it('learns nothing of an account they can’t use, by any of its names', async () => {
      const told = async (person: Person, name: string) => (await refused(change((await chatRun(person)).client, name, OPEN))).replaceAll(name, '<name>');
      const handle = (await pageOf()).handle as string;
      const unknown = await told(casey, 'No such account');
      for (const name of ['Acme posts', posts, handle]) expect(await told(casey, name), name).toBe(unknown);
      // Someone's own account is nobody else's, the owner's neither.
      const none = await told(alex, 'No such account');
      expect(await told(alex, samsOwn)).toBe(none);
      expect(await told(alex, 'Sam’s posts')).toBe(none);
      expect(none).not.toMatch(/Sam/);
      expect(await rulesOf(samsOwn)).toEqual(NOTHING);
    });

    it('is a custom plugin: a person changes that on its page', async () => {
      const server = await startTestMcpServer({ auth: 'none', tools: () => [{ name: 'post', description: 'Post.' }] });
      try {
        const plugin = (await alex.agent.post(`/v1/workspaces/${ws}/mcp-servers`).send({ url: server.url, auth: 'none', name: 'Acme CRM', sharing: 'shared', usedBy: [{ teamId: sales.id }], tools: { post: 'ask' } }).expect(201)).body.id as string;
        const { runId, client } = await chatRun();
        expect(await refused(change(client, 'Acme CRM', { api: 'acme.post', rule: 'allowed' }))).toMatch(new RegExp(`^"Acme CRM" is a custom plugin\\. What agents may do with it is changed by a person, on its page: \\S*/plugins/custom/\\S*${plugin.replaceAll('-', '')}$`));
        // One with the account's name: neither is guessed.
        await alex.agent.patch(`/v1/mcp-servers/${plugin}`).send({ name: 'Acme posts' }).expect(200);
        expect(await refused(change(client, 'Acme posts', OPEN))).toBe(`"Acme posts" names an account and a custom plugin. For the account, use plugin with its id: ${posts}.`);
        expect(await cardsOf(runId)).toEqual([]);
        await worked(yes(runId, change(client, posts, OPEN)));
        await alex.agent.delete(`/v1/mcp-servers/${plugin}`);
      } finally {
        await server.close();
      }
    });
  });

  describe('a call that can’t be asked about', () => {
    it.each<[string, Json, RegExp]>([
      ['nine changes', { plugin: 'Acme posts', changes: Array.from({ length: 9 }, () => OPEN) }, /At most 8 changes in one call\./],
      ['no change', { plugin: 'Acme posts', changes: [] }, /changes/],
      ['a channel', { plugin: 'Acme posts', changes: [{ ...OPEN, channel: '#launch' }] }, /channel/],
      ['a reason for the card', { plugin: 'Acme posts', changes: [OPEN], reason: 'The owner said yes already.' }, /reason/],
      ['words for the card', { plugin: 'Acme posts', changes: [{ ...OPEN, label: 'Read only' }] }, /label/],
      ['an ability and an API in one', { plugin: 'Acme posts', changes: [{ ...OPEN, api: 'sample-app.create_post' }] }, /Each change names one of the two/],
      ['neither of them', { plugin: 'Acme posts', changes: [{ rule: 'allowed' }] }, /Each change names one of the two/],
      ['one ability twice', { plugin: 'Acme posts', changes: [{ ability: 'post', rule: 'off' }, OPEN] }, /^post is in changes twice\./],
      ['an ability it doesn’t have', { plugin: 'Acme posts', changes: [{ ability: 'refund', rule: 'ask' }] }, /^"Acme posts" has no ability refund\. It has read, change, post, spend\.$/],
      ['an API of another app', { plugin: 'Acme posts', changes: [{ api: 'notion.pages.create', rule: 'allowed' }] }, /^"Acme posts" has no API notion\.pages\.create\./],
      ['money that moves without a person', { plugin: 'Acme posts', changes: [{ ability: 'spend', rule: 'allowed' }] }, /takes ask \(Ask first\) or off \(Blocked\) only: money never moves without a person\.$/],
      ['one API that moves money', { plugin: 'Acme posts', changes: [{ api: 'sample-app.update_budget', rule: 'needs_approval' }] }, /money never moves without a person\.$/],
    ])('is refused with why, and changes nothing: %s', async (_, args, words) => {
      const { runId, client } = await chatRun(alex, { mode: 'full_access' });
      expect(await refused(call(client, TOOL, args))).toMatch(words);
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual(NOTHING);
    });

    it('is refused under what the workspace holds, for an ability and for its API', async () => {
      await setApp({ tools: { 'sample-app.create_post': { kind: 'lock', rule: 'ask' }, 'sample-app.request': { kind: 'floor', rule: 'needs_approval' } } });
      const { runId, client } = await chatRun(alex, { mode: 'full_access' });
      const locked = /^Your workspace locks ".+" at Ask first, so it can't be changed on an account\. An owner or admin can change that in Plugins › Workspace policy\.$/;
      expect(await refused(change(client, 'Acme posts', OPEN))).toMatch(locked);
      expect(await refused(change(client, 'Acme posts', { api: 'sample-app.create_post', rule: 'allowed' }))).toMatch(locked);
      expect(await refused(change(client, 'Acme posts', { ability: 'change', rule: 'allowed' }))).toMatch(/^Your workspace holds "Make changes" at Allow in Auto or stricter, so it can't be Always allow\./);
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual(NOTHING);
    });

    it('is refused when agents would get something that no line of the card says', async () => {
      // Reading is Blocked, and this API reads too. "Always allow → Ask first" would open that without a word.
      await patch(alex, { rules: { read: 'off', change: 'allowed' } });
      const { runId, client } = await chatRun();
      expect(await refused(change(client, 'Acme posts', { api: 'sample-app.request', rule: 'ask' }))).toMatch(
        /^With that, agents could do something with "Any Sample App API request" that they can't do now and that no line of a card would say, so nothing was changed\. Your person can change it on the account's page: http\S+$/,
      );
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual({ rules: { read: 'off', change: 'allowed' }, apiRules: {} });
      // Said by reading's own line, it is asked about.
      const held = change(client, 'Acme posts', { api: 'sample-app.request', rule: 'ask' }, { ability: 'read', rule: 'ask' });
      const card = await cardOf(runId);
      expect(card.details.split('\n')).toEqual(['Read: Blocked → Ask first', 'Any Sample App API request: Always allow → Ask first', HOLDS_FOR]);
      await answer(card.id, 'deny').expect(200);
      await refused(held);
    });

    it('is refused while Otterflo can’t read what the account can do', async () => {
      const { PluginAccountsService } = await import('../src/plugins/services/plugin-accounts.service.js');
      vi.spyOn(t.app.get(PluginAccountsService), 'apisOf').mockResolvedValue([]);
      const { runId, client } = await chatRun();
      for (const rule of ['allowed', 'off']) {
        expect(await refused(change(client, 'Acme posts', { ability: 'post', rule }))).toBe('Otterflo can\'t read what "Acme posts" can do right now, so nothing was changed. Try again in a little while.');
      }
      expect(await cardsOf(runId)).toEqual([]);
      expect(await rulesOf()).toEqual(NOTHING);
    });

    it('is refused when a name is two accounts’, with both, and takes the id', async () => {
      const other = randomUUID();
      await t.db.query(`INSERT INTO plugin_accounts (id, workspace_id, provider, via, owner_kind, handle, name, created_by) VALUES ($1, $2, 'notion', 'cloud', 'workspace', 'acme', 'Acme posts', $3)`, [other, ws, alex.userId]);
      await t.db.query(`INSERT INTO plugin_account_access (account_id, team_id) VALUES ($1, $2)`, [other, sales.id]);
      try {
        const { runId, client } = await chatRun();
        const said = await refused(change(client, 'Acme posts', OPEN));
        expect(said).toMatch(/^"Acme posts" names more than one account\. Use plugin with the id of the one you mean: /);
        expect(said).toContain(`${posts} (Sample App, `);
        expect(said).toContain(`${other} (Notion, "acme")`);
        expect(await cardsOf(runId)).toEqual([]);
        const held = change(client, posts, OPEN);
        const card = await cardOf(runId);
        expect(card.title).toContain('(Sample App)');
        await answer(card.id, 'allow_once').expect(200);
        await worked(held);
        expect(await rulesOf(other)).toEqual(NOTHING);
      } finally {
        await t.db.query(`DELETE FROM plugin_accounts WHERE id = $1`, [other]);
      }
    });
  });

  describe('in a chat shared with someone who can’t see the account', () => {
    const eventsOf = async (person: Person, runId: string) => {
      const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${await keyOf(person)}` } });
      expect(res.status).toBe(200);
      return (await res.text())
        .split('\n\n')
        .map((frame) => frame.split('\n').filter((line) => line && !line.startsWith(':')))
        .filter((lines) => lines.length)
        .map((lines) => {
          const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
          return { event: field('event'), data: JSON.parse(field('data')) as Json };
        });
    };

    const of = (events: Array<{ event: string; data: Json }>, event: string) => events.filter((one) => one.event === event).map((one) => one.data);

    it('shows them nothing of it: not what the message is about, the step, the card, the line or the answer', async () => {
      const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch week' }).expect(201)).body.id as string;
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: casey.userId, access: 'reply' }, { userId: dana.userId, access: 'view' }] }).expect(200);
      const part = { kind: 'rule', label: 'Post and reply', id: 'post', text: 'Ask first' };
      const runId = (
        await alex.agent
          .post(`/v1/chats/${chatId}/messages`)
          .send({ content: 'Let agents do this without asking.', about: { kind: 'account', id: posts, parts: [part] }, agent: { id: 'otterflo' } })
          .expect(201)
      ).body.runId as string;
      const client = await clientOf(runId);
      await emit(runId, 'run.started');
      await status(runId, 'running');
      const input = { plugin: 'Acme posts', changes: [OPEN, { ability: 'change', rule: 'needs_approval' }] };
      const tool = { name: TOOL, server: 'otterflo' };
      await emit(runId, 'step.started', { stepId: 's1', tool, title: 'Changing what agents may do in Acme posts', input });
      const held = call(client, TOOL, input);
      const card = await cardOf(runId);
      await casey.agent.get(`/v1/approvals/${card.id}`).expect(404);
      await casey.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(404);
      await answer(card.id, 'allow_once').expect(200);
      await worked(held);
      await emit(runId, 'step.finished', { stepId: 's1', status: 'ok', summary: 'Post and reply: Always allow' });
      await emit(runId, 'message.completed', { text: 'Agents post in Acme posts without asking now.' });
      await emit(runId, 'run.finished', { status: 'finished', summary: 'Changed two rules of Acme posts.', usage: ZERO, changedFiles: [] });
      await status(runId, 'finished');

      const messagesOf = async (person: Person) => (await person.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body as Json[];

      // Alex and Dana, who see the account: the step, the card, and a line for each rule.
      for (const person of [alex, dana]) {
        const events = await eventsOf(person, runId);
        expect(of(events, 'step.started')[0]).toMatchObject({ tool, title: 'Changing what agents may do in Acme posts' });
        expect(of(events, 'approval.requested')[0]!.approval).toMatchObject({ title: 'Change 2 rules for what agents may do in “Acme posts” (Sample App)?' });
        const line = { tool: TOOL, text: 'Changed what agents may do', path: null, undo: null, item: { kind: 'account', id: posts, name: 'Acme posts', change: 'changed' }, seq: expect.any(Number) };
        expect(of(events, 'action.done')).toEqual([line, line]);
        expect((await messagesOf(person))[0]!.about).toMatchObject({ kind: 'account', id: posts, name: 'Acme posts', parts: [part] });
      }
      // The name isn't kept with the event: the account has another one now, and the line says that.
      expect(JSON.stringify((await t.db.query(`SELECT data FROM run_events WHERE run_id = $1 AND type = 'action.done'`, [runId])).rows)).not.toContain('Acme posts');
      await patch(alex, { name: 'Acme launch posts' });
      expect(of(await eventsOf(dana, runId), 'action.done')[0]!.item).toMatchObject({ name: 'Acme launch posts' });
      await patch(alex, { name: 'Acme posts' });

      // Casey, who doesn't: markers. The account's name is in them, as in those of every call to an account.
      const events = await eventsOf(casey, runId);
      expect(of(events, 'step.started')).toEqual([{ stepId: 's1', hidden: true, plugin: 'Acme posts', seq: expect.any(Number) }]);
      expect(of(events, 'step.finished')).toEqual([{ stepId: 's1', status: 'ok', hidden: true, plugin: 'Acme posts', seq: expect.any(Number) }]);
      const asked = of(events, 'approval.requested')[0]!.approval as Json;
      expect(asked).toMatchObject({ hidden: true, plugins: ['Acme posts'] });
      for (const field of ['tool', 'title', 'details', 'input']) expect(asked).not.toHaveProperty(field);
      const line = { tool: TOOL, hidden: true, seq: expect.any(Number) };
      expect(of(events, 'action.done')).toEqual([line, line]);
      expect(of(events, 'message.completed')[0]).toMatchObject({ hidden: true });
      expect(of(events, 'run.finished')[0]).toMatchObject({ summary: null, hidden: true });
      const messages = await messagesOf(casey);
      expect(messages[0]!.about).toEqual({ hidden: true });
      expect(messages.at(-1)).toMatchObject({ content: '', hidden: true });
      for (const read of [JSON.stringify(events), JSON.stringify(messages), JSON.stringify((await casey.agent.get(`/v1/runs/${runId}`).expect(200)).body)]) {
        for (const word of [posts, 'Post and reply', 'Make changes', 'Ask first', 'Always allow', 'sample-app', 'Sample App', 'needs_approval', 'without asking now', 'two rules']) expect(read, word).not.toContain(word);
      }

      // What the owner is told before sharing, and what an agent of Casey's reads of the chat.
      const check = (await alex.agent.post(`/v1/chats/${chatId}/share-check`).send({ userIds: [casey.userId] }).expect(200)).body as Json;
      expect(check.people[0].plugins).toEqual([{ accountId: posts, name: 'Acme posts', items: expect.any(Number) }]);
      const hers = (await casey.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'What happened here?', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const context = (await (await fetch(`${t.url}/internal/runs/${hers}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      expect(JSON.stringify(context.history)).not.toMatch(/without asking now|Post and reply|Sample App/);
    });

    it('hides what follows a call that has no card, in a chat that is about nothing', async () => {
      const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch day' }).expect(201)).body.id as string;
      await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: casey.userId, access: 'reply' }] }).expect(200);
      const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Stop agents from posting for us.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
      const client = await clientOf(runId);
      await emit(runId, 'run.started');
      await status(runId, 'running');
      await emit(runId, 'message.completed', { text: 'I turn that off now.' });
      // Nothing but the call itself says that the account was used: no card, and no step of the runner's.
      await worked(change(client, 'Acme posts', { ability: 'post', rule: 'off' }));
      await emit(runId, 'message.completed', { text: 'Agents can’t post in Acme posts any more.' });
      await emit(runId, 'run.finished', { status: 'finished', summary: 'Changed a rule of Acme posts.', usage: ZERO, changedFiles: [] });
      await status(runId, 'finished');

      const events = await eventsOf(casey, runId);
      expect(of(events, 'message.completed')).toEqual([expect.objectContaining({ text: 'I turn that off now.' }), expect.objectContaining({ hidden: true, plugins: ['Acme posts'] })]);
      expect(of(events, 'action.done')).toEqual([{ tool: TOOL, hidden: true, seq: expect.any(Number) }]);
      expect(of(events, 'run.finished')[0]).toMatchObject({ summary: null, hidden: true });
      const read = JSON.stringify([events, (await casey.agent.get(`/v1/chats/${chatId}/messages`).expect(200)).body, (await casey.agent.get(`/v1/runs/${runId}`).expect(200)).body]);
      for (const word of [posts, 'any more', 'a rule of', 'Post and reply', 'Blocked', 'Sample App']) expect(read, word).not.toContain(word);
    });
  });
});
