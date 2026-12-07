// Agents through the Otterflo app on this Mac (contracts/agents-anywhere.md, "Through the Otterflo
// app on this Mac", "The token route"): the app asks for an access token for an agent's app-made
// client, and the MCP server takes it as it takes an OAuth sign-in's. The connection is made once,
// listed under Connected agents, and shared with a later OAuth sign-in of the same client; turning
// Connect off ends the token at once. Scripted clients play the app and the agent: no real agent.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { desktop: string };

const API = 'http://api.otterflo.test';
const ISSUER = `${API}/api/auth`;
const ACCEPT = 'application/json, text/event-stream';

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const claimsOf = (jwt: string): Json => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
const nextUrl = (res: request.Response): URL | null => {
  const location = res.headers.location ?? res.body?.url ?? res.body?.redirect_uri;
  return location ? new URL(location, WEB_ORIGIN) : null;
};
const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.331' } } };

describe('agent tokens through the Otterflo app (e2e)', () => {
  let t: TestApp;
  let addresses = 0;
  /** The MCP server's copy of connections, forgotten instead of waiting out its 5 seconds. */
  let connections: { forget(connectionId: string): void };
  const newAddress = () => `10.91.${Math.floor(++addresses / 250)}.${addresses % 250}`;

  beforeAll(async () => {
    t = await startTestApp();
    const { McpConnectionsService } = await import('../src/mcp/services/mcp-connections.service.js');
    connections = t.app.get(McpConnectionsService);
  });
  afterAll(async () => {
    await t?.close();
  });

  /** Someone signed in in a browser, and the Otterflo app signed in as them on `device`. */
  async function withApp(name: string, device: string): Promise<Person> {
    const person = await t.signUp(name);
    const { verifier, challenge } = pkce();
    const granted = await person.agent.post('/v1/desktop/grants').set('X-Forwarded-For', newAddress()).send({ challenge, device }).expect(201);
    const exchanged = await request(t.url)
      .post('/v1/desktop/token')
      .set('User-Agent', 'Otterflo/0.4.0 (macOS)')
      .set('X-Forwarded-For', newAddress())
      .send({ code: granted.body.code, verifier })
      .expect(200);
    return { ...person, desktop: `Bearer ${exchanged.body.token as string}` };
  }

  const makeClient = async (who: Person, workspaceId: string, agent = 'claude-code', device = "Alex's Mac") =>
    (await request(t.url).post(`/v1/workspaces/${workspaceId}/agent-clients`).set('Authorization', who.desktop).send({ agent, device }).expect(201)).body as Json;
  const askToken = (who: Person, workspaceId: string, clientId: string) =>
    request(t.url).post(`/v1/workspaces/${workspaceId}/agent-clients/${clientId}/token`).set('Authorization', who.desktop);
  const mcp = (token: string, workspaceId: string) =>
    request(t.url).post(`/mcp/w/${workspaceId}`).set({ accept: ACCEPT, authorization: `Bearer ${token}` }).send(initialize);
  const connectionsOf = async (userId: string, clientId: string) =>
    (await t.db.query(`SELECT "id", "client_kind", "mode" FROM "agent_connections" WHERE "user_id" = $1 AND "client_id" = $2`, [userId, clientId])).rows as Json[];

  it("gives the app a token for its own client, which the workspace's MCP address takes", async () => {
    const alex = await withApp('Alex Morgan', "Alex's Mac");
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const other = await t.createWorkspace(alex.agent, 'Acme Labs');
    const client = await makeClient(alex, acme.id);
    expect(client.state).toBe('waiting');

    const before = Math.floor(Date.now() / 1000);
    const answered = await askToken(alex, acme.id, client.clientId).expect(200);
    expect(answered.body).toEqual({ accessToken: expect.any(String), expiresAt: expect.any(Number) });
    expect(answered.body.expiresAt).toBeGreaterThanOrEqual(before + 600);
    expect(answered.body.expiresAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 600);
    const [connection] = await connectionsOf(alex.userId, client.clientId);
    expect(claimsOf(answered.body.accessToken)).toMatchObject({
      iss: ISSUER,
      sub: alex.userId,
      aud: `${API}/mcp/w/${acme.id}`,
      azp: client.clientId,
      scope: 'workspace',
      exp: answered.body.expiresAt,
      ofc: connection!.id,
      ws: acme.id,
      agent: 'claude-code',
    });

    const started = await mcp(answered.body.accessToken, acme.id).expect(200);
    expect(started.text).toContain('"protocolVersion"');
    // Another workspace's address isn't the token's audience, though Alex is in it.
    await mcp(answered.body.accessToken, other.id).expect(401);

    // Listed under Connected agents, made by the app, and the app's switch reads signed in.
    const listed = await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections?scope=mine`).expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({
        id: connection!.id,
        agent: { id: 'claude-code', name: 'Claude Code', logo: expect.anything() },
        device: "Alex's Mac",
        client: { id: client.clientId, kind: 'app', host: null },
        mode: 'ask_before_changes',
      }),
    ]);
    const clients = await request(t.url).get(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).expect(200);
    expect(clients.body[0]).toMatchObject({ clientId: client.clientId, state: 'signedIn' });

    // Asking again reuses the one connection, its consent and its mode.
    await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-connections/${connection!.id}`).send({ mode: 'accept_edits' }).expect(200);
    const again = await askToken(alex, acme.id, client.clientId).expect(200);
    expect(claimsOf(again.body.accessToken).ofc).toBe(connection!.id);
    expect(await connectionsOf(alex.userId, client.clientId)).toEqual([{ id: connection!.id, client_kind: 'app', mode: 'accept_edits' }]);
    const consents = await t.db.query(`SELECT 1 FROM "oauth_consents" WHERE "reference_id" = $1`, [connection!.id]);
    expect(consents.rowCount).toBe(1);

    // Turning Connect off ends the token at once.
    await request(t.url).delete(`/v1/workspaces/${acme.id}/agent-clients/${client.clientId}`).set('Authorization', alex.desktop).expect(204);
    connections.forget(connection!.id);
    await mcp(again.body.accessToken, acme.id).expect(401);
    await askToken(alex, acme.id, client.clientId).expect(404);
    expect((await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections?scope=mine`).expect(200)).body).toEqual([]);
  });

  it('answers the app’s desktop session only, for the caller’s own client in that workspace', async () => {
    const alex = await withApp('Alex Morgan', "Alex's Mac");
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const sam = await withApp('Sam Taylor', "Sam's Mac");
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [acme.id, sam.userId]);
    const elsewhere = await t.createWorkspace(alex.agent, 'Acme Labs');
    const client = await makeClient(alex, acme.id);
    const samsClient = await makeClient(sam, acme.id, 'claude-code', "Sam's Mac");

    // The browser's session, not the app's.
    await alex.agent.post(`/v1/workspaces/${acme.id}/agent-clients/${client.clientId}/token`).expect(403);
    // Someone else's client, a client of another workspace, and one that doesn't exist.
    await askToken(alex, acme.id, samsClient.clientId).expect(404);
    await askToken(alex, elsewhere.id, client.clientId).expect(404);
    await askToken(alex, acme.id, randomUUID()).expect(404);
    // Not a member.
    const outsider = await withApp('Dana Brooks', "Dana's Mac");
    await askToken(outsider, acme.id, client.clientId).expect(404);
    expect(await connectionsOf(alex.userId, client.clientId)).toEqual([]);
  });

  it('shares the connection with a later OAuth sign-in of the same client', async () => {
    const alex = await withApp('Alex Morgan', "Alex's Mac");
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const client = await makeClient(alex, acme.id);
    const first = await askToken(alex, acme.id, client.clientId).expect(200);
    const connectionId = claimsOf(first.body.accessToken).ofc as string;

    const resource = `${API}/mcp/w/${acme.id}`;
    const redirectUri = client.redirectUris[0] as string;
    const { verifier, challenge } = pkce();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: randomUUID(),
      resource,
      scope: 'workspace',
    });
    const oauthQuery = nextUrl(await alex.agent.get(`/api/auth/oauth2/authorize?${params}`))!.search.slice(1);
    const prepared = await alex.agent.post('/v1/agent-connections/consent').send({ oauthQuery }).expect(200);
    expect(prepared.body.connectionId).toBe(connectionId);
    let url = nextUrl(await alex.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
    if (url?.pathname === '/authorize') url = nextUrl(await alex.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
    const tokens = await request(t.url)
      .post('/api/auth/oauth2/token')
      .type('form')
      .send({ grant_type: 'authorization_code', code: url!.searchParams.get('code')!, redirect_uri: redirectUri, client_id: client.clientId, code_verifier: verifier, resource })
      .expect(200);
    expect(claimsOf(tokens.body.access_token).ofc).toBe(connectionId);
    expect((await connectionsOf(alex.userId, client.clientId)).map((row) => row.id)).toEqual([connectionId]);

    // And the app's token after it is still the same connection's.
    const after = await askToken(alex, acme.id, client.clientId).expect(200);
    expect(claimsOf(after.body.accessToken).ofc).toBe(connectionId);
    await mcp(after.body.accessToken, acme.id).expect(200);
  });

  it('takes 60 a minute per client', async () => {
    const alex = await withApp('Alex Morgan', "Alex's Mac");
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const client = await makeClient(alex, acme.id);
    const other = await makeClient(alex, acme.id, 'codex');
    // Within one minute: start just after one begins, unless there is time enough left in this one.
    const intoMinute = Date.now() % 60_000;
    if (intoMinute > 45_000) await new Promise((resolve) => setTimeout(resolve, 60_500 - intoMinute));
    for (let i = 0; i < 60; i += 1) await askToken(alex, acme.id, client.clientId).expect(200);
    const refused = await askToken(alex, acme.id, client.clientId).expect(429);
    expect(refused.body.error.code).toBe('rate_limited');
    await askToken(alex, acme.id, other.clientId).expect(200);
  }, 60_000);
});
