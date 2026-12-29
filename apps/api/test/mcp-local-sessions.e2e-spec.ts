// Local sessions on the MCP server (contracts/agents-anywhere.md, "The server's addresses", "A local
// session is the person's"): the 401 that says where to sign in, a workspace's own address, OAuth
// access tokens checked on every request, the person's rules for connections and keys, a form
// answered in the terminal (2026-07-28), a 2025-11-25 call that waits on the card, and
// check_approval. A scripted client plays the agent: no real agent, no model.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '2';

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Browser = ReturnType<TestApp['browser']>;

const API = 'http://api.otterflo.test';
const REDIRECT = 'http://127.0.0.1:52914/callback';
const DEVICE = "Alex's Mac";
const ACCEPT = 'application/json, text/event-stream';

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const nextUrl = (res: request.Response): URL | null => {
  const location = res.headers.location ?? res.body?.url ?? res.body?.redirect_uri;
  return location ? new URL(location, WEB_ORIGIN) : null;
};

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

/** A 2026-07-28 request: the client's `_meta` on every request, and the standard headers. */
function modern(method: string, params: Json, capabilities: Json = { elicitation: { form: {} } }) {
  return {
    body: {
      jsonrpc: '2.0',
      id: randomUUID(),
      method,
      params: {
        ...params,
        _meta: {
          ...(params._meta ?? {}),
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.332' },
          'io.modelcontextprotocol/clientCapabilities': capabilities,
        },
      },
    },
    headers: { accept: ACCEPT, 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}) },
  };
}

describe('Local sessions on the MCP server (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  async function registerAgent(name = 'Cursor'): Promise<string> {
    const res = await request(t.url)
      .post('/api/auth/oauth2/register')
      .send({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    return res.body.client_id as string;
  }

  /** The whole sign-in, as the consent page and the agent do it: an access token for `resource`. */
  async function signIn(browser: Browser, clientId: string, resource: string): Promise<{ token: string; connectionId: string }> {
    const { verifier, challenge } = pkce();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: randomUUID(),
      resource,
      scope: 'workspace',
    });
    const oauthQuery = nextUrl(await browser.get(`/api/auth/oauth2/authorize?${params}`))!.search.slice(1);
    const prepared = await browser.post('/v1/agent-connections/consent').send({ oauthQuery, device: DEVICE }).expect(200);
    let url = nextUrl(await browser.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
    if (url?.pathname === '/authorize') url = nextUrl(await browser.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
    const code = url!.searchParams.get('code')!;
    const tokens = await request(t.url)
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource })
      .expect(200);
    return { token: tokens.body.access_token as string, connectionId: prepared.body.connectionId as string };
  }

  /** write_file runs by default (Auto, contracts/agent-runs.md, "Run modes"): these tests have the workspace ask for it. */
  const askForWrites = (person: { agent: Browser }, workspaceId: string) =>
    person.agent.put(`/v1/workspaces/${workspaceId}/tool-rules`).send({ tool: 'write_file', rule: 'ask' }).expect(200);

  const post = (path: string, token: string, message: { body: Json; headers: Json }) =>
    request(t.url).post(path).set(message.headers).set('authorization', `Bearer ${token}`).send(message.body);

  it('answers 401 with where to sign in, readable by browser clients; other paths are 404', async () => {
    const acme = randomUUID();
    const bare = await request(t.url).post('/mcp').set('accept', ACCEPT).set('origin', 'https://inspector.example').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    expect(bare.headers['www-authenticate']).toBe(
      `Bearer realm="otterflo", resource_metadata="${API}/.well-known/oauth-protected-resource/mcp", scope="workspace"`,
    );
    expect(bare.headers['access-control-allow-origin']).toBe('*');
    expect(bare.headers['access-control-expose-headers']).toMatch(/WWW-Authenticate/i);
    expect(bare.body.error.message).toBe('Sign in to Otterflo from your agent, or send a workspace API key: Authorization: Bearer ofk_…');

    const own = await request(t.url).post(`/mcp/w/${acme}`).set('accept', ACCEPT).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    expect(own.headers['www-authenticate']).toContain(`resource_metadata="${API}/.well-known/oauth-protected-resource/mcp/w/${acme}"`);
    const wrong = await request(t.url).post(`/mcp/w/${acme}`).set('authorization', 'Bearer aaa.bbb.ccc').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).expect(401);
    expect(wrong.headers['www-authenticate']).toContain('error="invalid_token"');

    await request(t.url).post('/mcp/w/acme').send({}).expect(404);
    await request(t.url).post(`/mcp/w/${acme}/tools`).send({}).expect(404);
  });

  it("takes a workspace's own keys on its address, and another workspace's key nowhere but its own", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const harbor = await t.createWorkspace(alex.agent, 'Harbor');
    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const listed = await post(`/mcp/w/${acme.id}`, key, modern('tools/list', {})).expect(200);
    expect(resultOf(listed).tools.map((tool: Json) => tool.name)).toContain('check_approval');
    await post(`/mcp/w/${harbor.id}`, key, modern('tools/list', {})).expect(403);
  });

  it('serves an OAuth token at its own address only, as its connection, until the connection is revoked', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const harbor = await t.createWorkspace(alex.agent, 'Harbor');
    const { token, connectionId } = await signIn(alex.agent, await registerAgent('Cursor'), `${API}/mcp/w/${acme.id}`);

    // 2026-07-28: no initialize, no session.
    const listed = await post(`/mcp/w/${acme.id}`, token, modern('tools/list', {})).expect(200);
    expect(listed.headers['mcp-session-id']).toBeUndefined();
    expect(resultOf(listed).tools.map((tool: Json) => tool.name)).toEqual(expect.arrayContaining(['read_file', 'write_file', 'check_approval']));
    const used = await t.db.query(`SELECT "last_used_at" FROM "agent_connections" WHERE "id" = $1`, [connectionId]);
    expect(used.rows[0].last_used_at).not.toBeNull();

    // Acme's token is refused at Harbor's address and at /mcp: its audience is Acme's address.
    for (const path of [`/mcp/w/${harbor.id}`, '/mcp']) {
      const refused = await post(path, token, modern('tools/list', {})).expect(401);
      expect(refused.headers['www-authenticate']).toContain('error="invalid_token"');
    }

    // Reads run as the connection: "Cursor on Alex's Mac for Alex Morgan".
    await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name: 'list_files', arguments: { path: '/' } })).expect(200);
    expect(t.storage.seenAccess.at(-1)!.author).toMatchObject({ userId: alex.userId, agent: { id: 'cursor', name: 'Cursor' }, device: DEVICE, runId: null });

    await alex.agent.delete(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).expect(204);
    // The connection is read again within 5 seconds.
    await new Promise((resolve) => setTimeout(resolve, 5_500));
    const revoked = await post(`/mcp/w/${acme.id}`, token, modern('tools/list', {})).expect(401);
    expect(revoked.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it("asks in the terminal under Ask, and the person's answer lets exactly that call through, once", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await askForWrites(alex, acme.id);
    const { token, connectionId } = await signIn(alex.agent, await registerAgent('Cursor'), `${API}/mcp/w/${acme.id}`);
    const args = { path: '/General/plan.md', content: '# Plan\n' };

    const asked = resultOf(await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name: 'write_file', arguments: args })).expect(200));
    expect(asked.resultType).toBe('input_required');
    expect(asked.inputRequests.approval.params).toMatchObject({ mode: 'form', message: 'Otterflo: Save plan.md? (write_file)' });
    const card = await t.db.query(`SELECT "status", "connection_id", "run_id", "agent" FROM "approvals" WHERE "requested_for" = $1`, [alex.userId]);
    expect(card.rows).toEqual([{ status: 'pending', connection_id: connectionId, run_id: null, agent: { id: 'cursor', name: 'Cursor', device: DEVICE } }]);
    // The Inbox lists it, with its agent.
    const inbox = await alex.agent.get(`/v1/workspaces/${acme.id}/approvals`).expect(200);
    expect(inbox.body).toEqual([expect.objectContaining({ tool: 'write_file', runId: null, run: null, agent: { id: 'cursor', name: 'Cursor', device: DEVICE } })]);

    const answer = { approval: { action: 'accept', content: { decision: 'allow_once' } } };
    // The same answer for other arguments lets nothing through.
    const other = resultOf(
      await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name: 'write_file', arguments: { ...args, content: 'Changed' }, inputResponses: answer, requestState: asked.requestState })),
    );
    expect(other.isError).toBe(true);
    const ran = resultOf(
      await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name: 'write_file', arguments: args, inputResponses: answer, requestState: asked.requestState })).expect(200),
    );
    expect(JSON.parse(textOf(ran))).toMatchObject({ path: '/General/plan.md', version: 1 });
    const again = resultOf(
      await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name: 'write_file', arguments: args, inputResponses: answer, requestState: asked.requestState })),
    );
    expect(textOf(again)).toMatch(/let one call through already/);

    // A changed requestState is refused by the server.
    const tampered = await post(
      `/mcp/w/${acme.id}`,
      token,
      modern('tools/call', { name: 'write_file', arguments: args, inputResponses: answer, requestState: `${asked.requestState}x` }),
    );
    expect(messages(tampered).at(-1)?.error?.code).toBe(-32602);
  });

  // contracts/design.md, "Agents: the design tools".
  it('asks before a whole artboard goes, on a computer in Full access too, and takes Always allow in the terminal as Allow once', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-settings`).send({ maxRunMode: 'full_access' }).expect(200);
    const { token, connectionId } = await signIn(alex.agent, await registerAgent('Cursor'), `${API}/mcp/w/${acme.id}`);
    await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).send({ mode: 'full_access' }).expect(200);
    const call = async (name: string, args: Json, more: Json = {}) => resultOf(await post(`/mcp/w/${acme.id}`, token, modern('tools/call', { name, arguments: args, ...more })).expect(200));

    const path = '/General/Social posts';
    const made = JSON.parse(textOf(await call('design_create', { path, template: 'social-posts' })));
    const story = made.artboards.at(-1).id as string;
    const args = { path, artboard: story, oids: [story] };
    const asked = await call('design_delete_nodes', args);
    expect(asked.resultType).toBe('input_required');
    expect(asked.inputRequests.approval.params.message).toBe('Otterflo: Delete the artboard “Story” from “Social posts”? (design_delete_nodes)');
    const card = await t.db.query(`SELECT "details", "status" FROM "approvals" WHERE "requested_for" = $1`, [alex.userId]);
    expect(card.rows).toEqual([
      { details: `Cursor on ${DEVICE} wants to delete the whole artboard “Story”, with everything on it, from the design “Social posts” in /General.`, status: 'pending' },
    ]);
    const answer = { inputResponses: { approval: { action: 'accept', content: { decision: 'always_allow' } } }, requestState: asked.requestState };
    // The answer for one artboard lets no other go.
    const other = made.artboards[0].id as string;
    expect((await call('design_delete_nodes', { path, artboard: other, oids: [other] }, answer)).isError).toBe(true);
    expect(JSON.parse(textOf(await call('design_delete_nodes', args, answer)))).toEqual({ deleted: [story], missing: [] });
    const decided = await t.db.query(`SELECT "decision" FROM "approvals" WHERE "requested_for" = $1`, [alex.userId]);
    expect(decided.rows).toEqual([{ decision: 'allow_once' }]);
    expect((await t.db.query(`SELECT 1 FROM "tool_rules" WHERE "workspace_id" = $1`, [acme.id])).rowCount).toBe(0);
    // The next one asks again.
    expect((await call('design_delete_nodes', { path, artboard: other, oids: [other] })).resultType).toBe('input_required');
  });

  it('holds a 2025-11-25 call on the card, answers waiting, and check_approval runs it once the person allows', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await askForWrites(alex, acme.id);
    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const legacy = (body: Json) => request(t.url).post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${key}` }).send({ jsonrpc: '2.0', id: randomUUID(), ...body });
    await legacy({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'opencode', version: '1.18.9' } } }).expect(200);

    // A key follows its person's rules too: write_file asks, and the hold (2 seconds here) ends unanswered.
    const waited = resultOf(await legacy({ method: 'tools/call', params: { name: 'write_file', arguments: { path: '/General/notes.md', content: 'Hi' } } }).expect(200));
    const waiting = JSON.parse(textOf(waited));
    expect(waiting).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
    expect(waiting.message).toMatch(/^Alex Morgan hasn't answered yet\. The card waits in their Inbox for 10 minutes\. Call check_approval/);

    // Still unanswered: waiting again.
    const still = JSON.parse(textOf(resultOf(await legacy({ method: 'tools/call', params: { name: 'check_approval', arguments: { approvalId: waiting.approvalId } } }))));
    expect(still.status).toBe('waiting');

    // The person allows it, signed in; an API key can't.
    await request(t.url).post(`/v1/approvals/${waiting.approvalId}`).set('authorization', `Bearer ${key}`).send({ decision: 'allow_once' }).expect(403);
    await alex.agent.post(`/v1/approvals/${waiting.approvalId}`).send({ decision: 'allow_once' }).expect(200);
    const ran = resultOf(await legacy({ method: 'tools/call', params: { name: 'check_approval', arguments: { approvalId: waiting.approvalId } } }).expect(200));
    expect(JSON.parse(textOf(ran))).toMatchObject({ path: '/General/notes.md', version: 1, created: true });
    // Once.
    const twice = resultOf(await legacy({ method: 'tools/call', params: { name: 'check_approval', arguments: { approvalId: waiting.approvalId } } }));
    expect(textOf(twice)).toMatch(/ran already/);
  });

  it("keeps a large call's digest only, never the call: check_approval says to call it again (contracts/agent-runs.md, \"Files as base64\")", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await askForWrites(alex, acme.id);
    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const legacy = (body: Json) => request(t.url).post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${key}` }).send({ jsonrpc: '2.0', id: randomUUID(), ...body });
    await legacy({ method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'opencode', version: '1.18.9' } } }).expect(200);

    // A 2 MB chart as base64, over what a card keeps beside it (1 MB): the card shows its name, size, type and hash.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024, 7)]);
    const waited = resultOf(await legacy({ method: 'tools/call', params: { name: 'write_file', arguments: { path: '/General/chart.png', contentBase64: png.toString('base64') } } }).expect(200));
    const waiting = JSON.parse(textOf(waited));
    expect(waiting).toMatchObject({ status: 'waiting', approvalId: expect.any(String) });
    const card = (await alex.agent.get(`/v1/approvals/${waiting.approvalId}`).expect(200)).body as Json;
    expect(card.input).toEqual({ path: '/General/chart.png', contentBase64: expect.stringMatching(/^\[a binary file: chart\.png, 2\.0 MB, image\/png, sha256 [0-9a-f]{12}\]$/) });
    // Only the digest is kept beside it: never the 2 MB call.
    const kept = await t.redis.get(`otterflo:mcp:local-call:${waiting.approvalId}`);
    expect(kept!.length).toBeLessThan(200);

    // Allowed, but the call wasn't kept: check_approval can't run it, and says to call again.
    await alex.agent.post(`/v1/approvals/${waiting.approvalId}`).send({ decision: 'allow_once' }).expect(200);
    const ran = resultOf(await legacy({ method: 'tools/call', params: { name: 'check_approval', arguments: { approvalId: waiting.approvalId } } }).expect(200));
    expect(ran.isError).toBe(true);
    expect(textOf(ran)).toBe("That write_file call was too large for Otterflo to keep, so check_approval can't run it. Call write_file again as it was: the person's answer to a new card lets it through.");
  });

  it("answers at once for 15 minutes after two of a session's cards expire in a row", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await askForWrites(alex, acme.id);
    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    const call = (name: string, args: Json) =>
      request(t.url).post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${key}` }).send({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } });
    for (const path of ['/General/a.md', '/General/b.md']) {
      const { approvalId } = JSON.parse(textOf(resultOf(await call('write_file', { path, content: 'x' }))));
      // The card's 10 minutes pass.
      await t.db.query(`UPDATE "approvals" SET "expires_at" = now() - interval '1 second' WHERE "id" = $1`, [approvalId]);
      const expired = resultOf(await call('check_approval', { approvalId }));
      expect(textOf(expired)).toBe('Nobody answered the approval for write_file within 10 minutes, so it did not run.');
    }
    const quiet = resultOf(await call('write_file', { path: '/General/c.md', content: 'x' }));
    expect(textOf(quiet)).toMatch(/^Nobody is answering approvals for .* right now, so write_file did not run\.$/);
  });
});
