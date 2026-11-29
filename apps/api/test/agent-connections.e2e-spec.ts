// Agents signing in to the MCP server with OAuth (contracts/agents-anywhere.md, "Signing agents
// in"): discovery, dynamic registration, the Otterflo app's clients, the consent page's two calls,
// the access token's audience and claims, refresh with rotation, Connected agents, and what ends a
// connection. A scripted public client plays the agent: no real agent, no model.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Browser = ReturnType<TestApp['browser']>;

const API = 'http://api.otterflo.test';
const ISSUER = `${API}/api/auth`;
const DEVICE = "Alex's Mac";
const REDIRECT = 'http://127.0.0.1:52914/callback';

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const claimsOf = (jwt: string): Json => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));
const audOf = (claims: Json): string[] => (Array.isArray(claims.aud) ? claims.aud : [claims.aud]);
const workspaceResource = (id: string) => `${API}/mcp/w/${id}`;
/** Where Better Auth sends the browser next: a redirect, or the JSON its POST routes answer. */
const nextUrl = (res: request.Response): URL | null => {
  const location = res.headers.location ?? res.body?.url ?? res.body?.redirect_uri;
  return location ? new URL(location, WEB_ORIGIN) : null;
};

let addresses = 0;
const newAddress = () => {
  addresses += 1;
  return `10.88.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};

describe('Agents signing in (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  /** An agent registering itself (dynamic client registration), as a public client. */
  async function registerAgent(name = 'Cursor', redirectUris = [REDIRECT]): Promise<string> {
    const res = await request(t.url)
      .post('/api/auth/oauth2/register')
      .send({ client_name: name, redirect_uris: redirectUris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    expect(res.body.client_secret).toBeUndefined();
    return res.body.client_id as string;
  }

  /** The agent sends the person to authorize; the consent page gets the signed query. */
  async function authorize(browser: Browser, input: { clientId: string; resource: string; redirectUri?: string; scope?: string }) {
    const { verifier, challenge } = pkce();
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: input.clientId,
      redirect_uri: input.redirectUri ?? REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: randomUUID(),
      resource: input.resource,
    });
    if (input.scope !== undefined) params.set('scope', input.scope);
    const res = await browser.get(`/api/auth/oauth2/authorize?${params}`);
    const url = nextUrl(res);
    return { verifier, url, oauthQuery: url && url.origin === WEB_ORIGIN && url.pathname === '/authorize' ? url.search.slice(1) : null, state: params.get('state')! };
  }

  /** What the consent page does on Allow: prepare the connection, then Better Auth's continue and consent. */
  async function allow(browser: Browser, oauthQuery: string, body: Json = {}) {
    const prepared = await browser.post('/v1/agent-connections/consent').send({ oauthQuery, ...body });
    if (prepared.status !== 200) return { prepared };
    let url = nextUrl(await browser.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: oauthQuery }).expect(200));
    if (url && url.origin === WEB_ORIGIN && url.pathname === '/authorize') {
      url = nextUrl(await browser.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: oauthQuery }).expect(200));
    }
    return { prepared, url };
  }

  /** The agent trades its code. */
  const token = (form: Record<string, string>) => request(t.url).post('/api/auth/oauth2/token').type('form').send(form);

  /** The whole sign-in of a registered agent into a workspace. */
  async function signIn(browser: Browser, workspaceId: string, clientId: string, extra: { scope?: string; device?: string } = {}) {
    const resource = workspaceResource(workspaceId);
    const started = await authorize(browser, { clientId, resource, scope: extra.scope ?? 'workspace' });
    expect(started.oauthQuery, String(started.url)).toBeTruthy();
    const { prepared, url } = await allow(browser, started.oauthQuery!, { device: extra.device ?? DEVICE });
    expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
    expect(url?.searchParams.get('state')).toBe(started.state);
    expect(url?.searchParams.get('iss')).toBe(ISSUER);
    const code = url!.searchParams.get('code')!;
    const tokens = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: started.verifier, resource }).expect(200);
    return { connectionId: prepared.body.connectionId as string, tokens: tokens.body as Json, resource };
  }

  /** A person signed in in a browser, and the Otterflo app signed in as them on DEVICE. */
  async function withDesktop(name = 'Alex Morgan') {
    const person = await t.signUp(name);
    const { verifier, challenge } = pkce();
    const granted = await person.agent.post('/v1/desktop/grants').set('X-Forwarded-For', newAddress()).send({ challenge, device: DEVICE }).expect(201);
    const exchanged = await request(t.url)
      .post('/v1/desktop/token')
      .set('User-Agent', 'Otterflo/0.4.0 (macOS)')
      .set('X-Forwarded-For', newAddress())
      .send({ code: granted.body.code, verifier })
      .expect(200);
    return { ...person, desktop: `Bearer ${exchanged.body.token as string}` };
  }

  it('serves the discovery documents to any origin', async () => {
    const id = randomUUID();
    const prm = await request(t.url).get(`/.well-known/oauth-protected-resource/mcp/w/${id}`).set('Origin', 'https://inspector.example').expect(200);
    expect(prm.headers['access-control-allow-origin']).toBe('*');
    expect(prm.body).toEqual({
      resource: workspaceResource(id),
      authorization_servers: [ISSUER],
      scopes_supported: ['workspace'],
      bearer_methods_supported: ['header'],
      resource_name: 'Otterflo',
    });
    const mcp = await request(t.url).get('/.well-known/oauth-protected-resource/mcp').expect(200);
    expect(mcp.body.resource).toBe(`${API}/mcp`);
    await request(t.url).get('/.well-known/oauth-protected-resource/mcp/w/not-a-uuid').expect(404);

    const preflight = await request(t.url)
      .options('/.well-known/oauth-authorization-server/api/auth')
      .set('Origin', 'https://inspector.example')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'mcp-protocol-version')
      .expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('*');
    expect(preflight.headers['access-control-allow-headers']).toContain('mcp-protocol-version');

    const as = await request(t.url).get('/.well-known/oauth-authorization-server/api/auth').expect(200);
    expect(as.headers['access-control-allow-origin']).toBe('*');
    expect(as.body).toMatchObject({
      issuer: ISSUER,
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
      registration_endpoint: `${ISSUER}/oauth2/register`,
    });
    expect(as.body.token_endpoint_auth_methods_supported).toContain('none');
    expect(as.body.scopes_supported).toEqual(['workspace', 'offline_access']);
  });

  it('gives every workspace its own resource', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const { rows } = await t.db.query(`SELECT "identifier" FROM "oauth_resources" WHERE "identifier" = $1`, [workspaceResource(acme.id)]);
    expect(rows).toHaveLength(1);
  });

  it('signs a registered agent in, bound to the workspace and the connection, with a refresh token', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const clientId = await registerAgent('Cursor');

    const started = await authorize(alex.agent, { clientId, resource: workspaceResource(acme.id), scope: 'workspace' });
    const info = await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: started.oauthQuery }).expect(200);
    expect(info.body).toMatchObject({
      client: { id: clientId, name: 'Cursor', agent: { id: 'cursor' }, kind: 'registered', redirectHost: '127.0.0.1:52914', madeByAppOn: null },
      workspace: { id: acme.id, name: 'Acme' },
      workspaces: [],
      device: null,
    });

    // The person names the computer: required for a client the app didn't make.
    await alex.agent.post('/v1/agent-connections/consent').send({ oauthQuery: started.oauthQuery }).expect(400);
    const { prepared, url } = await allow(alex.agent, started.oauthQuery!, { device: DEVICE });
    expect(prepared.status).toBe(200);
    expect(url?.origin + url!.pathname).toBe('http://127.0.0.1:52914/callback');
    expect(url?.searchParams.get('iss')).toBe(ISSUER);

    const resource = workspaceResource(acme.id);
    const tokens = await token({
      grant_type: 'authorization_code',
      code: url!.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: started.verifier,
      resource,
    }).expect(200);
    expect(tokens.body.refresh_token).toEqual(expect.any(String));
    expect(tokens.body.scope.split(' ').sort()).toEqual(['offline_access', 'workspace']);
    const claims = claimsOf(tokens.body.access_token);
    expect(audOf(claims)).toContain(resource);
    expect(claims).toMatchObject({ iss: ISSUER, sub: alex.userId, azp: clientId, ofc: prepared.body.connectionId, ws: acme.id, agent: 'cursor' });
    expect(claims.exp - claims.iat).toBe(600);
  });

  it('signs a signed-out person in on the consent page, then carries on with the same query', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    await alex.agent.post('/api/auth/sign-out').send({}).expect(200);
    const clientId = await registerAgent('Cursor');

    const started = await authorize(alex.agent, { clientId, resource: workspaceResource(acme.id), scope: 'workspace' });
    expect(started.url?.origin + started.url!.pathname).toBe(`${WEB_ORIGIN}/authorize`);
    await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: started.oauthQuery }).expect(401);
    await alex.agent.post('/api/auth/sign-in/email').send({ email: alex.email, password: PASSWORD }).expect(200);

    const { prepared, url } = await allow(alex.agent, started.oauthQuery!, { device: DEVICE });
    expect(prepared.status).toBe(200);
    expect(url?.searchParams.get('code')).toEqual(expect.any(String));
    expect(url?.searchParams.get('state')).toBe(started.state);
  });

  it('sends the agent back with access_denied when the person cancels', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const started = await authorize(alex.agent, { clientId: await registerAgent('Cursor'), resource: workspaceResource(acme.id), scope: 'workspace' });
    const canceled = nextUrl(await alex.agent.post('/api/auth/oauth2/consent').send({ accept: false, oauth_query: started.oauthQuery }).expect(200));
    expect(canceled?.origin + canceled!.pathname).toBe('http://127.0.0.1:52914/callback');
    expect(canceled?.searchParams.get('error')).toBe('access_denied');
    expect(canceled?.searchParams.get('state')).toBe(started.state);
    const { rows } = await t.db.query(`SELECT 1 FROM "agent_connections" WHERE "user_id" = $1`, [alex.userId]);
    expect(rows).toHaveLength(0);
  });

  it('refreshes with rotation, and a retry within 30 seconds gets the same answer', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const clientId = await registerAgent();
    const { tokens, connectionId, resource } = await signIn(alex.agent, acme.id, clientId);

    const first = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource }).expect(200);
    expect(first.body.refresh_token).not.toBe(tokens.refresh_token);
    expect(claimsOf(first.body.access_token)).toMatchObject({ ofc: connectionId, ws: acme.id });
    const retry = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource }).expect(200);
    expect(retry.body.refresh_token).toBe(first.body.refresh_token);
    await token({ grant_type: 'refresh_token', refresh_token: first.body.refresh_token, client_id: clientId, resource }).expect(200);
  });

  it('lists, labels and revokes a connection, and its tokens end with it', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const clientId = await registerAgent();
    const { tokens, connectionId, resource } = await signIn(alex.agent, acme.id, clientId);

    const listed = await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections`).expect(200);
    expect(listed.body).toEqual([
      {
        id: connectionId,
        agent: { id: 'cursor', name: 'Cursor', logo: 'cursor' },
        device: DEVICE,
        client: { id: clientId, kind: 'registered', host: '127.0.0.1:52914' },
        mode: 'ask_before_changes',
        createdAt: expect.any(String),
        lastUsedAt: null,
        person: { userId: alex.userId, name: 'Alex Morgan' },
      },
    ]);
    const patched = await alex.agent
      .patch(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`)
      .send({ device: "Alex's MacBook Air", mode: 'accept_edits' })
      .expect(200);
    expect(patched.body).toMatchObject({ device: "Alex's MacBook Air", mode: 'accept_edits' });
    await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).send({ mode: 'everything' }).expect(400);

    await alex.agent.delete(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).expect(204);
    expect((await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections`).expect(200)).body).toEqual([]);
    const refused = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('invalid_grant');
    await alex.agent.delete(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).expect(404);
  });

  it("caps a connection's mode at the workspace's", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const { connectionId } = await signIn(alex.agent, acme.id, await registerAgent());
    await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-settings`).send({ maxRunMode: 'accept_edits' }).expect(200);
    const refused = await alex.agent.patch(`/v1/workspaces/${acme.id}/agent-connections/${connectionId}`).send({ mode: 'full_access' }).expect(403);
    expect(refused.body.error.message).toContain('Accept edits');
  });

  it('refuses an address that is no resource, and a person outside the workspace', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const clientId = await registerAgent();

    const unknown = await authorize(alex.agent, { clientId, resource: workspaceResource(randomUUID()), scope: 'workspace' });
    expect(unknown.url?.searchParams.get('error')).toBe('invalid_target');
    const slash = await authorize(alex.agent, { clientId, resource: `${workspaceResource(acme.id)}/`, scope: 'workspace' });
    expect(slash.url?.searchParams.get('error')).toBe('invalid_target');

    const sam = await t.signUp('Sam Taylor');
    const started = await authorize(sam.agent, { clientId, resource: workspaceResource(acme.id), scope: 'workspace' });
    const info = await sam.agent.get('/v1/agent-connections/consent').query({ oauthQuery: started.oauthQuery }).expect(403);
    expect(info.body.error.message).toBe("You're not in this workspace.");
    await sam.agent.post('/v1/agent-connections/consent').send({ oauthQuery: started.oauthQuery, device: 'Sam’s laptop' }).expect(403);
    await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: 'client_id=x' }).expect(400);
  });

  it('lets /mcp take the workspace picked on the consent page', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const clientId = await registerAgent('Claude');
    const started = await authorize(alex.agent, { clientId, resource: `${API}/mcp`, scope: 'workspace' });
    const info = await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: started.oauthQuery }).expect(200);
    expect(info.body.workspace).toBeNull();
    expect(info.body.workspaces.map((w: Json) => w.id)).toContain(acme.id);
    await alex.agent.post('/v1/agent-connections/consent').send({ oauthQuery: started.oauthQuery, device: DEVICE }).expect(400);
    const { prepared, url } = await allow(alex.agent, started.oauthQuery!, { device: DEVICE, workspaceId: acme.id });
    expect(prepared.status).toBe(200);
    const tokens = await token({
      grant_type: 'authorization_code',
      code: url!.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: started.verifier,
      resource: `${API}/mcp`,
    }).expect(200);
    expect(claimsOf(tokens.body.access_token)).toMatchObject({ ws: acme.id, ofc: prepared.body.connectionId });
  });

  it("makes the Otterflo app's client once per agent and device, for its desktop session only", async () => {
    const alex = await withDesktop('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const made = await request(t.url)
      .post(`/v1/workspaces/${acme.id}/agent-clients`)
      .set('Authorization', alex.desktop)
      .send({ agent: 'claude-code', device: DEVICE })
      .expect(201);
    expect(made.body).toMatchObject({ clientId: expect.any(String), agent: 'claude-code', device: DEVICE, state: 'waiting' });
    // The root .mcp.json's client: VS Code reads the same file, so its callbacks are the client's too.
    expect(made.body.redirectUris).toEqual([
      `http://localhost:${made.body.callbackPort}/callback`,
      `http://127.0.0.1:${made.body.callbackPort}/callback`,
      'http://127.0.0.1:33418/',
      'https://vscode.dev/redirect',
      'https://insiders.vscode.dev/redirect',
    ]);
    // Signing in through it at VS Code's callback, the consent page says VS Code.
    const viaVsCode = await authorize(alex.agent, { clientId: made.body.clientId, resource: workspaceResource(acme.id), redirectUri: 'http://127.0.0.1:33418/' });
    const info = await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: viaVsCode.oauthQuery }).expect(200);
    expect(info.body.client).toMatchObject({ name: 'VS Code', agent: { id: 'github-copilot', name: 'VS Code' }, kind: 'app' });
    const again = await request(t.url)
      .post(`/v1/workspaces/${acme.id}/agent-clients`)
      .set('Authorization', alex.desktop)
      .send({ agent: 'claude-code', device: DEVICE })
      .expect(200);
    expect(again.body.clientId).toBe(made.body.clientId);
    const { rows } = await t.db.query(`SELECT "name", "user_id", "token_endpoint_auth_method", "software_id" FROM "oauth_clients" WHERE "client_id" = $1`, [made.body.clientId]);
    expect(rows[0]).toEqual({ name: "Claude Code on Alex's Mac", user_id: alex.userId, token_endpoint_auth_method: 'none', software_id: 'claude-code' });

    const codex = await request(t.url).post(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).send({ agent: 'codex', device: DEVICE }).expect(201);
    expect(codex.body.redirectUris[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback\/[A-Za-z0-9_-]{12}$/);
    for (const agent of ['cursor', 'github-copilot', 'antigravity']) {
      await request(t.url).post(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).send({ agent, device: DEVICE }).expect(201);
    }

    await alex.agent.post(`/v1/workspaces/${acme.id}/agent-clients`).send({ agent: 'claude-code', device: DEVICE }).expect(403);
    await request(t.url).post(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).send({ agent: 'chatgpt', device: DEVICE }).expect(400);
    const listed = await request(t.url).get(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).expect(200);
    expect(listed.body.map((client: Json) => client.agent)).toEqual(['claude-code', 'codex', 'cursor', 'github-copilot', 'antigravity']);
  });

  it("signs the app's client in for its own person, with its device, and turning Connect off ends it", async () => {
    const alex = await withDesktop('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const made = await request(t.url).post(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).send({ agent: 'claude-code', device: DEVICE }).expect(201);
    const redirectUri = made.body.redirectUris[0] as string;
    const resource = workspaceResource(acme.id);

    // Someone else can't use Alex's client.
    const sam = await t.signUp('Sam Taylor');
    const theirs = await authorize(sam.agent, { clientId: made.body.clientId, resource, redirectUri, scope: 'workspace' });
    const refused = await sam.agent.get('/v1/agent-connections/consent').query({ oauthQuery: theirs.oauthQuery }).expect(403);
    expect(refused.body.error.message).toBe('This connection was set up for Alex Morgan.');

    const started = await authorize(alex.agent, { clientId: made.body.clientId, resource, redirectUri, scope: 'workspace' });
    const info = await alex.agent.get('/v1/agent-connections/consent').query({ oauthQuery: started.oauthQuery }).expect(200);
    expect(info.body.client).toMatchObject({ name: 'Claude Code', kind: 'app', madeByAppOn: DEVICE, agent: { id: 'claude-code' } });
    expect(info.body.device).toBe(DEVICE);
    expect(info.body.deviceSuggestions).toContain(DEVICE);
    const { prepared, url } = await allow(alex.agent, started.oauthQuery!);
    expect(prepared.status).toBe(200);
    const tokens = await token({
      grant_type: 'authorization_code',
      code: url!.searchParams.get('code')!,
      redirect_uri: redirectUri,
      client_id: made.body.clientId,
      code_verifier: started.verifier,
      resource,
    }).expect(200);
    expect(claimsOf(tokens.body.access_token)).toMatchObject({ agent: 'claude-code', ws: acme.id });
    const connections = await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections`).expect(200);
    expect(connections.body[0]).toMatchObject({ device: DEVICE, client: { kind: 'app', host: null }, agent: { id: 'claude-code', name: 'Claude Code' } });
    const listed = await request(t.url).get(`/v1/workspaces/${acme.id}/agent-clients`).set('Authorization', alex.desktop).expect(200);
    expect(listed.body[0].state).toBe('signedIn');

    await request(t.url).delete(`/v1/workspaces/${acme.id}/agent-clients/${made.body.clientId}`).set('Authorization', alex.desktop).expect(204);
    expect((await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections`).expect(200)).body).toEqual([]);
    expect((await token({ grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token, client_id: made.body.clientId, resource })).status).toBeGreaterThanOrEqual(400);
  });

  it('ends every connection when the person signs out the other devices, or leaves', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const globex = await t.createWorkspace(alex.agent, 'Globex');
    const first = await signIn(alex.agent, acme.id, await registerAgent());
    await signIn(alex.agent, globex.id, await registerAgent('Kiro'));
    await alex.agent.post('/api/auth/revoke-other-sessions').send({}).expect(200);
    const { rows } = await t.db.query(`SELECT 1 FROM "agent_connections" WHERE "user_id" = $1`, [alex.userId]);
    expect(rows).toHaveLength(0);
    await token({ grant_type: 'refresh_token', refresh_token: first.tokens.refresh_token, client_id: (claimsOf(first.tokens.access_token).azp as string), resource: first.resource }).expect(400);

    // Leaving a workspace takes its connections with the membership.
    const again = await signIn(alex.agent, acme.id, await registerAgent());
    await t.db.query(`DELETE FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [acme.id, alex.userId]);
    const left = await t.db.query(`SELECT 1 FROM "agent_connections" WHERE "id" = $1`, [again.connectionId]);
    expect(left.rows).toHaveLength(0);
  });

  it('lets only the newest sign-in in a browser finish', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const resource = workspaceResource(acme.id);
    const one = await authorize(alex.agent, { clientId: await registerAgent('Cursor'), resource, scope: 'workspace' });
    const two = await authorize(alex.agent, { clientId: await registerAgent('Kiro'), resource, scope: 'workspace' });
    await alex.agent.post('/v1/agent-connections/consent').send({ oauthQuery: one.oauthQuery, device: DEVICE }).expect(200);
    await alex.agent.post('/v1/agent-connections/consent').send({ oauthQuery: two.oauthQuery, device: DEVICE }).expect(200);
    const stale = await alex.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: one.oauthQuery });
    expect(stale.status).toBe(400);
  });

  it("lets Cancel through for another sign-in in the browser, and leaves the other's alone", async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const resource = workspaceResource(acme.id);
    const cursor = await registerAgent('Cursor');

    // Client A: allowed, and its mark stays on this browser session for 10 minutes.
    const a = await authorize(alex.agent, { clientId: cursor, resource, scope: 'workspace' });
    const allowed = await allow(alex.agent, a.oauthQuery!, { device: DEVICE });
    const code = allowed.url?.searchParams.get('code');
    expect(code).toEqual(expect.any(String));
    const marked = `SELECT "id", "pending_session_id", "pending_until" FROM "agent_connections" WHERE "user_id" = $1`;
    const before = (await t.db.query(marked, [alex.userId])).rows;
    expect(before).toHaveLength(1);
    expect(before[0].pending_session_id).not.toBeNull();

    // Client B, started after: Cancel sends it back with access_denied.
    const b = await authorize(alex.agent, { clientId: await registerAgent('Kiro'), resource, scope: 'workspace' });
    const canceled = nextUrl(await alex.agent.post('/api/auth/oauth2/consent').send({ accept: false, oauth_query: b.oauthQuery }).expect(200));
    expect(canceled?.searchParams.get('error')).toBe('access_denied');
    expect(canceled?.searchParams.get('state')).toBe(b.state);

    // A is as it was: the same connection and mark, listed, and its code still trades.
    expect((await t.db.query(marked, [alex.userId])).rows).toEqual(before);
    const listed = await alex.agent.get(`/v1/workspaces/${acme.id}/agent-connections`).expect(200);
    expect(listed.body.map((connection: { id: string }) => connection.id)).toEqual([allowed.prepared.body.connectionId]);
    await token({ grant_type: 'authorization_code', code: code!, redirect_uri: REDIRECT, client_id: cursor, code_verifier: a.verifier, resource }).expect(200);

    // Allowing B still needs its own prepared sign-in.
    expect((await alex.agent.post('/api/auth/oauth2/continue').send({ postLogin: true, oauth_query: b.oauthQuery })).status).toBe(400);
    expect((await alex.agent.post('/api/auth/oauth2/consent').send({ accept: true, oauth_query: b.oauthQuery })).status).toBe(400);
  });

  it('keeps the routes that would skip the product API closed', async () => {
    const alex = await t.signUp('Alex Morgan');
    for (const path of ['/api/auth/oauth2/get-consents', '/api/auth/oauth2/get-clients', '/api/auth/jwks', '/api/auth/token']) {
      expect((await alex.agent.get(path)).status, path).toBe(404);
    }
    expect((await alex.agent.post('/api/auth/oauth2/create-client').send({ redirect_uris: [REDIRECT] })).status).toBe(404);
    expect((await alex.agent.post('/api/auth/oauth2/delete-consent').send({ id: randomUUID() })).status).toBe(404);
    const session = await alex.agent.get('/api/auth/get-session').expect(200);
    expect(session.headers['set-auth-jwt']).toBeUndefined();
  });
});
