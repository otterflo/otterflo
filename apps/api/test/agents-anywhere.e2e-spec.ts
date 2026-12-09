// Agents anywhere, end to end (contracts/agents-anywhere.md; stream 11, the checks that need no
// person): an agent on someone's machine finds the workspace's MCP server, registers, is allowed
// on the consent page and signs in; it lists the tools its mode gives it; a write asks, in the
// terminal for a 2026-07-28 client and on the card (with check_approval) for a 2025-11-25 one; it
// reads its instructions and asks to change the workspace's, which an owner approves, and the
// person's generated AGENTS.md follows; revoking ends it within seconds; a key follows its
// person's rules; and a run's token works as it always has. Scripted clients play the agents and
// the desktop app; GitHub is the fake one, Otterflo Cloud the fake cloud. No real agent, no model.
//
// Nothing waits out a clock: rule changes apply to the next call at once, the MCP server's copy of
// a connection is forgotten after a change instead of left to lapse, and the one call answered
// while it is held (a run's) gets a hold long enough to wait for the person, not a race with it.
// A call nobody answers is held a second, then answers `waiting`.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '1';
const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { desktop: string; key: string };

const API = 'http://api.otterflo.test';
const ISSUER = `${API}/api/auth`;
const REDIRECT = 'http://127.0.0.1:52977/callback';
const ACCEPT = 'application/json, text/event-stream';
const INSTALLATION = '7731';

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const nextUrl = (res: request.Response): URL | null => {
  const location = res.headers.location ?? res.body?.url ?? res.body?.redirect_uri;
  return location ? new URL(location, WEB_ORIGIN) : null;
};
const claimsOf = (jwt: string): Json => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

/** The JSON-RPC messages of an answer, JSON or Server-Sent Events. */
function messages(res: request.Response): Json[] {
  const type = String(res.headers['content-type'] ?? '');
  if (type.includes('text/event-stream')) {
    return res.text
      .split('\n\n')
      .map((block) => block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join(''))
      .filter(Boolean)
      .map((data) => JSON.parse(data) as Json);
  }
  return res.text ? [JSON.parse(res.text) as Json] : [];
}
const resultOf = (res: request.Response): Json => messages(res).at(-1)?.result;
const textOf = (result: Json): string => result?.content?.[0]?.text ?? '';
const jsonOf = (result: Json): Json => JSON.parse(textOf(result));
const toolNames = (res: request.Response): string[] => (resultOf(res).tools as Json[]).map((tool) => tool.name as string).sort();

/** A 2026-07-28 request: the client's `_meta` on every request, and the standard headers. */
function modern(method: string, params: Json, client: { name: string; capabilities?: Json } = { name: 'cursor' }) {
  return {
    body: {
      jsonrpc: '2.0',
      id: randomUUID(),
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: client.name, version: '1.0.0' },
          'io.modelcontextprotocol/clientCapabilities': client.capabilities ?? { elicitation: { form: {} } },
        },
      },
    },
    headers: { accept: ACCEPT, 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}) },
  };
}

describe('agents anywhere, end to end (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let slug: string;
  let alex: Person;
  let sam: Person;
  let marketing: Json;
  let address: string;
  /** Sam's Cursor, signed in. */
  let cursor: { token: string; refresh: string; connectionId: string; clientId: string };
  const clients: Client[] = [];
  let addresses = 0;
  /** The MCP server's own services, for the copies it keeps (read after the app starts). */
  let connections: { forget(connectionId: string): void };
  let approvals: { timeoutSeconds: number };

  const newAddress = () => `10.77.${Math.floor(++addresses / 250)}.${addresses % 250}`;
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  /** The Otterflo app signed in as someone on `device`. */
  async function withApp(someone: Awaited<ReturnType<TestApp['signUp']>>, device: string): Promise<Person> {
    const { verifier, challenge } = pkce();
    const granted = await someone.agent.post('/v1/desktop/grants').set('X-Forwarded-For', newAddress()).send({ challenge, device }).expect(201);
    const desktop = await request(t.url)
      .post('/v1/desktop/token')
      .set('User-Agent', 'Otterflo/0.4.0 (macOS)')
      .set('X-Forwarded-For', newAddress())
      .send({ code: granted.body.code, verifier })
      .expect(200);
    return { ...someone, desktop: desktop.body.token as string, key: '' };
  }

  /** The consent page's sign-in, as the agent and the person do it, up to the tokens. */
  async function signIn(who: Person, clientId: string, options: { redirectUri?: string; device?: string; expectName?: string } = {}) {
    const redirectUri = options.redirectUri ?? REDIRECT;
    const { verifier, challenge } = pkce();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: randomUUID(),
      resource: address,
      scope: 'workspace',
    });
    const oauthQuery = nextUrl(await who.agent.get(`/api/auth/oauth2/authorize?${params}`))!.search.slice(1);
    // The consent page names the agent.
    const info = await who.agent.get('/v1/agent-connections/consent').query({ oauthQuery }).expect(200);
    if (options.expectName) expect(info.body.client.name).toBe(options.expectName);
    const prepared = await who.agent.post('/v1/agent-connections/consent').send({ oauthQuery, ...(options.device ? { device: options.device } : {}) }).expect(200);
    let url = nextUrl(await who.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
    if (url?.pathname === '/authorize') url = nextUrl(await who.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
    expect(url?.searchParams.get('iss')).toBe(ISSUER);
    const tokens = await request(t.url)
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ grant_type: 'authorization_code', code: url!.searchParams.get('code')!, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: address })
      .expect(200);
    return { token: tokens.body.access_token as string, refresh: tokens.body.refresh_token as string, connectionId: prepared.body.connectionId as string, info: info.body as Json };
  }

  const mcp = (token: string, message: { body: Json; headers: Json }, path = `/mcp/w/${ws}`) =>
    request(t.url).post(path).set(message.headers).set(bearer(token)).send(message.body);
  const call = (token: string, name: string, args: Json, client?: { name: string; capabilities?: Json }) => mcp(token, modern('tools/call', { name, arguments: args }, client));
  /** A 2025-11-25 client, with a session as that era has. */
  async function legacyClient(token: string, name = 'opencode') {
    const send = (body: Json, session?: string) =>
      request(t.url)
        .post(`/mcp/w/${ws}`)
        .set({ accept: ACCEPT, ...bearer(token), ...(session ? { 'mcp-session-id': session } : {}) })
        .send({ jsonrpc: '2.0', id: randomUUID(), ...body });
    const started = await send({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1.18.9' } } }).expect(200);
    const session = started.headers['mcp-session-id'] as string | undefined;
    return (name: string, args: Json) => send({ method: 'tools/call', params: { name, arguments: args } }, session);
  }
  const agentFiles = (who: Person, etag?: string) => {
    const req = request(t.url).get(`/v1/workspaces/${ws}/agent-files?target=folder&device=${encodeURIComponent("Sam's Mac")}`).set(bearer(who.desktop));
    return etag ? req.set('if-none-match', etag) : req;
  };
  /**
   * The MCP server keeps a connection (its mode, whether it's revoked) for up to 5 seconds
   * (McpConnectionsService); the test makes it read the connection again instead of waiting.
   */
  const forgetConnection = () => {
    if (cursor) connections.forget(cursor.connectionId);
  };
  const setMode = async (mode: string) => {
    await sam.agent.patch(`/v1/workspaces/${ws}/agent-connections/${cursor.connectionId}`).send({ mode }).expect(200);
    forgetConnection();
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', IMAP_PLUGIN: 'fake', OTTERFLO_CLOUD: 'fake' } });
    const { McpConnectionsService } = await import('../src/mcp/services/mcp-connections.service.js');
    const { McpApprovalsService } = await import('../src/mcp/services/mcp-approvals.service.js');
    connections = t.app.get(McpConnectionsService);
    approvals = t.app.get(McpApprovalsService);
    const owner = await t.signUp('Alex Morgan');
    const created = await t.createWorkspace(owner.agent, 'Acme');
    ws = created.id;
    slug = created.slug;
    address = `${API}/mcp/w/${ws}`;
    alex = await withApp(owner, "Alex's Mac");
    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, member.userId]);
    sam = await withApp(member, "Sam's Mac");
    sam.key = (await sam.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key as string;
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'full_access' }).expect(200);
  });
  // Each test starts from the same place, even after one failed or timed out: no tool rules, Sam's
  // Cursor on Ask before changes, the usual hold, and no card waiting. Through the API, so the MCP
  // server's copies of the rules follow at once; a rule or a connection already gone is a 404.
  afterEach(async () => {
    if (!ws || !sam) return;
    approvals.timeoutSeconds = 1;
    for (const tool of ['list_versions', 'write_file']) await alex.agent.delete(`/v1/workspaces/${ws}/tool-rules/${tool}?personal=false`);
    await sam.agent.delete(`/v1/workspaces/${ws}/tool-rules/write_file?personal=true`);
    if (cursor) await sam.agent.patch(`/v1/workspaces/${ws}/agent-connections/${cursor.connectionId}`).send({ mode: 'ask_before_changes' });
    forgetConnection();
    await t.db.query(`UPDATE approvals SET status = 'denied', decided_at = now() WHERE requested_for = $1 AND status = 'pending'`, [sam.userId]);
  });
  afterAll(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await t?.close();
  });

  it('finds the server, registers, is allowed on the consent page and signs in to the workspace only', async () => {
    // A 401 says where to sign in; the documents say how.
    const bare = await request(t.url).post(`/mcp/w/${ws}`).set('accept', ACCEPT).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    expect(bare.headers['www-authenticate']).toContain(`resource_metadata="${API}/.well-known/oauth-protected-resource/mcp/w/${ws}"`);
    const resource = await request(t.url).get(`/.well-known/oauth-protected-resource/mcp/w/${ws}`).expect(200);
    expect(resource.body).toMatchObject({ resource: address, authorization_servers: [ISSUER], scopes_supported: ['workspace'] });
    const server = await request(t.url).get('/.well-known/oauth-authorization-server/api/auth').expect(200);
    expect(server.body).toMatchObject({ issuer: ISSUER, registration_endpoint: `${ISSUER}/oauth2/register`, code_challenge_methods_supported: ['S256'] });

    // Dynamic registration, as Cursor does with no pointer file.
    const registered = await request(t.url)
      .post('/api/auth/oauth2/register')
      .send({ client_name: 'Cursor', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    const signed = await signIn(sam, registered.body.client_id, { device: "Sam's Mac", expectName: 'Cursor' });
    cursor = { token: signed.token, refresh: signed.refresh, connectionId: signed.connectionId, clientId: registered.body.client_id };
    expect(claimsOf(cursor.token)).toMatchObject({ aud: address, ws });

    const listed = await mcp(cursor.token, modern('tools/list', {})).expect(200);
    expect(listed.headers['mcp-session-id']).toBeUndefined();
    expect(toolNames(listed)).toEqual(expect.arrayContaining(['read_file', 'write_file', 'get_instructions', 'update_instructions', 'check_approval']));
    // Only at its own address.
    await mcp(cursor.token, modern('tools/list', {}), '/mcp').expect(401);

    // The Otterflo app's client for Alex's Claude Code: the consent page says it was set up by the app.
    const made = await request(t.url).post(`/v1/workspaces/${ws}/agent-clients`).set(bearer(alex.desktop)).send({ agent: 'claude-code', device: "Alex's Mac" }).expect(201);
    const claude = await signIn(alex, made.body.clientId, { redirectUri: made.body.redirectUris[0] as string, expectName: 'Claude Code' });
    expect(claude.info.client).toMatchObject({ kind: 'app', madeByAppOn: "Alex's Mac", agent: { id: 'claude-code' } });
    expect(claimsOf(claude.token)).toMatchObject({ agent: 'claude-code', ws });
    const state = await request(t.url).get(`/v1/workspaces/${ws}/agent-clients`).set(bearer(alex.desktop)).expect(200);
    expect(state.body[0]).toMatchObject({ agent: 'claude-code', state: 'signedIn' });
    const connections = await sam.agent.get(`/v1/workspaces/${ws}/agent-connections`).expect(200);
    // A new connection works in Auto (contracts/agent-runs.md, "Run modes"); the tests below put it in Ask before changes.
    expect(connections.body).toEqual([expect.objectContaining({ id: cursor.connectionId, device: "Sam's Mac", mode: 'auto', agent: expect.objectContaining({ id: 'cursor', name: 'Cursor' }) })]);
    await setMode('ask_before_changes');
  });

  it("lists the same tools in every mode, never one the workspace turned off, and each mode lets more run", async () => {
    // A rule change applies to the next call (RuleChangesService).
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'list_versions', rule: 'off' }).expect(200);
    const lists: Record<string, string[]> = {};
    for (const mode of ['ask_before_changes', 'accept_edits', 'auto', 'full_access']) {
      if (mode !== 'ask_before_changes') await setMode(mode);
      lists[mode] = toolNames(await mcp(cursor.token, modern('tools/list', {})).expect(200));
      expect(lists[mode], mode).not.toContain('list_versions');
      if (mode === 'ask_before_changes') {
        expect(resultOf(await call(cursor.token, 'write_file', { path: '/Marketing/modes.md', content: 'Ask' })).resultType).toBe('input_required');
      } else if (mode === 'accept_edits') {
        // An edit runs; a restore still asks.
        expect(jsonOf(resultOf(await call(cursor.token, 'write_file', { path: '/Marketing/modes.md', content: 'One' }).expect(200)))).toMatchObject({ version: 1 });
        await call(cursor.token, 'write_file', { path: '/Marketing/modes.md', content: 'Two' }).expect(200);
        expect(resultOf(await call(cursor.token, 'restore_version', { path: '/Marketing/modes.md', version: 1 })).resultType).toBe('input_required');
      } else if (mode === 'auto') {
        // Changes that can be undone run: a write and a restore.
        await call(cursor.token, 'write_file', { path: '/Marketing/modes.md', content: 'Three' }).expect(200);
        expect(resultOf(await call(cursor.token, 'restore_version', { path: '/Marketing/modes.md', version: 2 }).expect(200)).resultType).not.toBe('input_required');
      } else {
        expect(resultOf(await call(cursor.token, 'restore_version', { path: '/Marketing/modes.md', version: 1 }).expect(200)).resultType).not.toBe('input_required');
      }
    }
    expect(lists.accept_edits).toEqual(lists.ask_before_changes);
    expect(lists.auto).toEqual(lists.ask_before_changes);
    expect(lists.full_access).toEqual(lists.ask_before_changes);
  });

  it('asks in the terminal for a 2026-07-28 client, and on the card, with check_approval, for a 2025-11-25 one', async () => {
    // Form elicitation: the answer lets exactly that call through, once.
    const args = { path: '/Marketing/plan.md', content: '# Plan\n' };
    const asked = resultOf(await call(cursor.token, 'write_file', args).expect(200));
    expect(asked.resultType).toBe('input_required');
    expect(asked.inputRequests.approval.params).toMatchObject({ mode: 'form', message: 'Otterflo: Save plan.md? (write_file)' });
    const answer = { approval: { action: 'accept', content: { decision: 'allow_once' } } };
    const ran = resultOf(await mcp(cursor.token, modern('tools/call', { name: 'write_file', arguments: args, inputResponses: answer, requestState: asked.requestState })).expect(200));
    expect(jsonOf(ran)).toMatchObject({ path: '/Marketing/plan.md', version: 1 });
    expect(t.storage.seenAccess.at(-1)!.author).toMatchObject({ userId: sam.userId, agent: { id: 'cursor', name: 'Cursor' }, device: "Sam's Mac" });

    // URL elicitation: the card's own page, which only Sam may read.
    const viaPage = resultOf(await call(cursor.token, 'write_file', { path: '/Marketing/page.md', content: 'x' }, { name: 'cursor', capabilities: { elicitation: { url: {} } } }));
    expect(viaPage.resultType).toBe('input_required');
    expect(viaPage.inputRequests.card.params).toMatchObject({ mode: 'url', message: 'Otterflo needs you to approve this on the card.' });
    const link = new URL(viaPage.inputRequests.card.params.url as string);
    expect(link.pathname).toMatch(new RegExp(`^/w/${slug}/approvals/[0-9a-f-]{36}$`));
    const pageCard = link.pathname.split('/').pop()!;
    expect((await sam.agent.get(`/v1/approvals/${pageCard}`).expect(200)).body).toMatchObject({ runId: null, agent: { id: 'cursor', name: 'Cursor', device: "Sam's Mac" } });
    await alex.agent.get(`/v1/approvals/${pageCard}`).expect(404);
    await sam.agent.post(`/v1/approvals/${pageCard}`).send({ decision: 'deny', message: 'Not this one.' }).expect(200);

    // A 2025-11-25 client: the call waits on the card, then check_approval runs it once Sam allows.
    const legacy = await legacyClient(cursor.token);
    const waited = jsonOf(resultOf(await legacy('write_file', { path: '/Marketing/notes.md', content: 'Notes' }).expect(200)));
    expect(waited).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
    const inbox = await sam.agent.get(`/v1/workspaces/${ws}/approvals`).expect(200);
    expect(inbox.body).toEqual([expect.objectContaining({ id: waited.approvalId, tool: 'write_file', run: null, agent: { id: 'cursor', name: 'Cursor', device: "Sam's Mac" } })]);
    await sam.agent.post(`/v1/approvals/${waited.approvalId}`).send({ decision: 'allow_once' }).expect(200);
    expect(jsonOf(resultOf(await legacy('check_approval', { approvalId: waited.approvalId }).expect(200)))).toMatchObject({ path: '/Marketing/notes.md', created: true });
    expect(textOf(resultOf(await legacy('check_approval', { approvalId: waited.approvalId })))).toMatch(/ran already/);
  });

  it("reads its instructions, asks to change the workspace's, and once an owner approves, the person's AGENTS.md follows", async () => {
    await alex.agent.put(`/v1/workspaces/${ws}/instructions/workspace`).send({ content: 'Write in American English.' }).expect(200);
    const before = await agentFiles(sam).expect(200);
    const etag = before.headers.etag as string;
    await agentFiles(sam, etag).expect(304);

    const layers = jsonOf(resultOf(await call(cursor.token, 'get_instructions', {}).expect(200))).layers as Json[];
    expect(layers.map((layer) => [layer.scope === 'team' ? `team:${layer.team.name}` : layer.scope, layer.change])).toEqual([
      ['workspace', 'asks'],
      ['team:General', 'asks'],
      ['team:Marketing', 'asks'],
      ['personal', 'now'],
    ]);

    // A member's change to the workspace's waits for the owners and admins.
    const waiting = jsonOf(
      resultOf(await call(cursor.token, 'update_instructions', { scope: 'workspace', patch: [{ find: 'American English.', replace: 'American English. Use metric units.' }], reason: 'Our customers are in Europe.' }).expect(200)),
    );
    expect(waiting).toMatchObject({ status: 'waiting', requestId: expect.any(String) });
    expect(waiting.message).toBe("Alex Morgan approves changes to the workspace's instructions. It waits in their Inbox; carry on.");
    const asked = ((await alex.agent.get(`/v1/workspaces/${ws}/inbox/instructions?status=open`).expect(200)).body as Json[]).find((item) => item.id === waiting.requestId)!;
    expect(asked).toMatchObject({ kind: 'instructions_request', asker: { person: { name: 'Sam Taylor' }, agent: { id: 'cursor', name: 'Cursor' } } });
    expect(asked.diff).toContain('+ Write in American English. Use metric units.');
    await alex.agent.post(`/v1/workspaces/${ws}/instructions/requests/${waiting.requestId}/approve`).send({ message: 'Yes.' }).expect(200);
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/inbox/instructions?status=open`).expect(200)).body as Json[])[0]).toMatchObject({ status: 'approved', message: 'Yes.' });

    // Their own, at once.
    expect(jsonOf(resultOf(await call(cursor.token, 'update_instructions', { scope: 'personal', content: 'Explain SQL before running it.', reason: 'Habit.' }).expect(200)))).toMatchObject({ status: 'done' });

    // The generated AGENTS.md has both: the ETag moved on.
    const after = await eventually(async () => {
      const res = await agentFiles(sam, etag);
      return res.status === 200 ? res : undefined;
    });
    const agentsMd = (after.body.files as Json[]).find((file) => file.path === 'AGENTS.md')!.content as string;
    expect(agentsMd).toContain('Write in American English. Use metric units.');
    expect(agentsMd).toContain('Explain SQL before running it.');
    // Alex's has the workspace's change, never Sam's own.
    const alexMd = ((await agentFiles(alex).expect(200)).body.files as Json[]).find((file) => file.path === 'AGENTS.md')!.content as string;
    expect(alexMd).toContain('Use metric units.');
    expect(alexMd).not.toContain('Explain SQL');
  });

  it("shows a repo mounted from the fake GitHub in the person's Your access", async () => {
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/site', { defaultBranch: 'main' });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/site', path: '/Marketing/site' }).expect(201);
    const files = await eventually(async () => {
      const res = await agentFiles(sam).expect(200);
      const text = (res.body.files as Json[])[0]!.content as string;
      return text.includes('acme/site') ? text : undefined;
    });
    expect(files).toContain('- Repos: /Marketing/site · acme/site (main)');
  });

  it("follows the person's rules with a key, as it does with a connection", async () => {
    const legacy = (name: string, args: Json) =>
      request(t.url).post(`/mcp/w/${ws}`).set({ accept: ACCEPT, ...bearer(sam.key) }).send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } });
    // A key works in Auto: its write runs at once (contracts/agent-runs.md, "Run modes").
    expect(jsonOf(resultOf(await legacy('write_file', { path: '/Marketing/key.md', content: 'w' }).expect(200)))).toMatchObject({ path: '/Marketing/key.md' });
    // Sam sets write_file to Ask for themselves: the key's write waits on the card.
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'ask', personal: true }).expect(200);
    expect(jsonOf(resultOf(await legacy('write_file', { path: '/Marketing/key.md', content: 'x' })))).toMatchObject({ status: 'waiting' });
    // Sam allows write_file for themselves: the key writes at once.
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'allowed', personal: true }).expect(200);
    expect(jsonOf(resultOf(await legacy('write_file', { path: '/Marketing/key.md', content: 'y' }).expect(200)))).toMatchObject({ path: '/Marketing/key.md' });
    // The workspace's Off holds over theirs, for the key and the connection alike.
    await alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'off' }).expect(200);
    const listed = await request(t.url).post(`/mcp/w/${ws}`).set({ accept: ACCEPT, ...bearer(sam.key) }).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(200);
    expect(toolNames(listed)).not.toContain('write_file');
    expect(toolNames(await mcp(cursor.token, modern('tools/list', {})).expect(200))).not.toContain('write_file');
  });

  it("works through a run's token as before: its own MCP address, the same rules, and the person's instructions", async () => {
    const chat = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Plans' }).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Tidy the plan', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: bearer(AGENTS_TOKEN) })).json()) as Json;
    expect((context.agentFiles.files[0].content as string)).toContain('Explain SQL before running it.');
    await t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', 'run.started', 'data', '{}');
    await eventually(async () => ((await sam.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'running' ? true : undefined));

    const client = new Client({ name: 'otterflo-agent', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: bearer(context.mcp.token as string) } }));
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['write_file', 'get_instructions', 'update_instructions']));
    const layers = JSON.parse(((await client.callTool({ name: 'get_instructions', arguments: { scope: 'personal' } })) as Json).content[0].text).layers as Json[];
    expect(layers[0]).toMatchObject({ scope: 'personal', content: 'Explain SQL before running it.' });

    // A write runs by default (Auto); with Sam's own Ask it asks on the run's card, which Sam answers as ever. The call
    // is held until Sam does (a minute at most here; afterEach puts the usual second back, and drops Sam's rule).
    await sam.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool: 'write_file', rule: 'ask', personal: true }).expect(200);
    approvals.timeoutSeconds = 60;
    const held = client.callTool({ name: 'write_file', arguments: { path: '/Marketing/run.md', content: 'From the run' } });
    const card = await eventually(async () =>
      ((await sam.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === runId),
    );
    expect(card).toMatchObject({ tool: 'write_file', agent: null });
    await sam.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
    const done = (await held) as Json;
    expect(done.isError).toBeFalsy();
    // A run's token never works at the public addresses.
    await request(t.url).post(`/mcp/w/${ws}`).set({ accept: ACCEPT, ...bearer(context.mcp.token as string) }).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(403);
  });

  it('ends access within seconds of revoking, and the refresh token with it', async () => {
    await mcp(cursor.token, modern('tools/list', {})).expect(200);
    await sam.agent.delete(`/v1/workspaces/${ws}/agent-connections/${cursor.connectionId}`).expect(204);
    // Within 5 seconds, when the MCP server reads the connection again; here at once.
    forgetConnection();
    const refused = await mcp(cursor.token, modern('tools/list', {})).expect(401);
    expect(refused.headers['www-authenticate']).toContain('error="invalid_token"');
    const refreshed = await request(t.url).post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: cursor.refresh, client_id: cursor.clientId, resource: address });
    expect(refreshed.status).toBeGreaterThanOrEqual(400);
  });
});
