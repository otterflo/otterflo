// People's own GitHub accounts end to end (contracts/github-accounts.md): signing in through the
// GitHub App's user authorization under each provider, the tokens (sealed, refreshed, revoked),
// who a write acts as, and the calls as a person or the App. `direct` runs against a fake GitHub
// OAuth server in this file; `fake` against the API's own fake GitHub; `cloud` through the fake
// Otterflo Cloud. No request leaves the test.
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;

const RETURN_TO = '/w/acme/settings/connected-accounts';
const CALLBACK = 'http://api.otterflo.test/v1/me/github/callback';
const ENV_KEYS = [
  'GITHUB_PROVIDER',
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY_PATH',
  'GITHUB_WEBHOOK_SECRET',
  'GITHUB_CLIENT_ID',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_URL',
  'GITHUB_API_URL',
  'OTTERFLO_CLOUD',
  'SERVER_ADMIN_EMAILS',
];

const pathOf = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};
const outcomeOf = (location: string) => Object.fromEntries(new URL(location).searchParams);

/** The services a suite drives directly: the accounts, the provider's calls, the person's event stream. */
async function servicesOf(t: TestApp) {
  const { GithubAccountsService } = await import('../src/github-accounts/services/github-accounts.service.js');
  const { GITHUB_PROVIDER } = await import('../src/github/lib/github-provider.js');
  const { callsOf, personRefusal } = await import('../src/github/lib/github-calls.js');
  const { MeEventsHub } = await import('../src/agent-files/services/me-events.hub.js');
  const provider = t.app.get(GITHUB_PROVIDER);
  return { accounts: t.app.get(GithubAccountsService), provider, calls: callsOf(provider)!, personRefusal, hub: t.app.get(MeEventsHub) };
}

/** What `github.account.updated` told a person. */
function eventsFor(hub: { subscribe(userId: string, listener: (event: { type: string; data: Json }) => void): () => void }, userId: string) {
  const seen: string[] = [];
  hub.subscribe(userId, (event) => {
    if (event.type === 'github.account.updated') seen.push(String(event.data.status));
  });
  return seen;
}

/**
 * GitHub, as much of it as people's sign-ins and their calls need: the authorize page (the person
 * picked by `nextLogin`), the token endpoint (codes checked against their PKCE challenge, refresh
 * tokens that rotate), `/user`, revoking one token, installation tokens, and one write (a comment)
 * that answers as whoever the token is, refuses single sign-on or no access per repo.
 */
class FakeGithubServer {
  server!: Server;
  base = '';
  nextLogin = 'alexmorgan';
  refuseRefresh = false;
  readonly users: Record<string, { id: number; name: string }> = { alexmorgan: { id: 583231, name: 'Alex Morgan' }, caseycarter: { id: 583232, name: 'Casey Carter' } };
  readonly codes = new Map<string, { login: string; challenge: string; redirectUri: string }>();
  readonly access = new Map<string, { login: string; revoked: boolean }>();
  readonly refresh = new Map<string, { login: string; used: boolean }>();
  readonly seen: Array<{ method: string; path: string; authorization: string | undefined; body: any }> = [];
  readonly comments: Array<{ repo: string; body: string; by: string }> = [];
  readonly sso = new Set<string>();
  readonly hidden = new Set<string>();
  private serial = 0;

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /** Ends a person's tokens on GitHub, as removing the App from their authorized apps does. */
  revokeAll(login: string): void {
    for (const token of this.access.values()) if (token.login === login) token.revoked = true;
    for (const token of this.refresh.values()) if (token.login === login) token.used = true;
  }

  private issue(login: string) {
    this.serial += 1;
    const access = `ghu_e2e${this.serial}${randomUUID().slice(0, 8)}`;
    const refresh = `ghr_e2e${this.serial}${randomUUID().slice(0, 8)}`;
    this.access.set(access, { login, revoked: false });
    this.refresh.set(refresh, { login, used: false });
    return { access_token: access, refresh_token: refresh, expires_in: 28800, refresh_token_expires_in: 15811200, token_type: 'bearer', scope: '' };
  }

  private async handle(req: IncomingMessage, res: import('node:http').ServerResponse): Promise<unknown> {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : null;
    const url = new URL(req.url ?? '/', this.base);
    this.seen.push({ method: req.method ?? '', path: url.pathname, authorization: req.headers.authorization, body });
    const send = (status: number, value?: unknown, headers: Record<string, string> = {}) =>
      res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(value === undefined ? '' : JSON.stringify(value));
    if (req.method === 'GET' && url.pathname === '/login/oauth/authorize') {
      const code = `code-${++this.serial}`;
      // As GitHub does, only to the App's registered callback.
      if (url.searchParams.get('redirect_uri') !== CALLBACK) return send(400, { error: 'redirect_uri_mismatch' });
      this.codes.set(code, { login: this.nextLogin, challenge: url.searchParams.get('code_challenge') ?? '', redirectUri: CALLBACK });
      return res.writeHead(302, { location: `${CALLBACK}?code=${code}&state=${encodeURIComponent(url.searchParams.get('state') ?? '')}` }).end();
    }
    if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') {
      if (body?.client_id !== 'Iv1.e2e' || body?.client_secret !== 'e2e-client-secret') return send(200, { error: 'incorrect_client_credentials' });
      if (body.grant_type === 'refresh_token') {
        const found = this.refresh.get(body.refresh_token);
        if (this.refuseRefresh || !found || found.used) return send(200, { error: 'bad_refresh_token' });
        found.used = true;
        return send(200, this.issue(found.login));
      }
      const found = this.codes.get(body.code);
      this.codes.delete(body.code);
      const challenge = createHash('sha256').update(String(body.code_verifier ?? '')).digest('base64url');
      if (!found || found.challenge !== challenge || found.redirectUri !== body.redirect_uri) return send(200, { error: 'bad_verification_code' });
      return send(200, this.issue(found.login));
    }
    const bearer = /^Bearer (ghu_\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    const person = bearer ? this.access.get(bearer) : undefined;
    if (req.method === 'GET' && url.pathname === '/api/user') {
      if (!person || person.revoked) return send(401, { message: 'Bad credentials' });
      const user = this.users[person.login]!;
      return send(200, { id: user.id, login: person.login, name: user.name, avatar_url: `https://avatars.example/u/${user.id}` });
    }
    if (req.method === 'DELETE' && /^\/api\/applications\/[^/]+\/(token|grant)$/.test(url.pathname)) {
      const found = this.access.get(body?.access_token);
      if (found) found.revoked = true;
      return send(204);
    }
    if (req.method === 'POST' && /^\/api\/app\/installations\/77\/access_tokens$/.test(url.pathname)) return send(201, { token: `ghs_app${++this.serial}`, expires_at: new Date(Date.now() + 3600_000).toISOString() });
    const comment = /^\/api\/repos\/(acme\/[^/]+)\/issues\/\d+\/comments$/.exec(url.pathname);
    if (req.method === 'POST' && comment) {
      const repo = comment[1]!;
      if (/^token ghs_app/.test(req.headers.authorization ?? '')) {
        this.comments.push({ repo, body: body.body, by: 'otterflo[bot]' });
        return send(201, { id: this.comments.length, user: { login: 'otterflo[bot]' } });
      }
      if (!person || person.revoked) return send(401, { message: 'Bad credentials' });
      if (this.sso.has(repo)) return send(403, { message: 'Resource protected by organization SAML enforcement.' }, { 'x-github-sso': 'required; url=https://github.com/orgs/acme/sso?authorization_request=E2E' });
      if (this.hidden.has(repo)) return send(404, { message: 'Not Found' });
      this.comments.push({ repo, body: body.body, by: person.login });
      return send(201, { id: this.comments.length, user: { login: person.login } });
    }
    return send(404, { message: 'Not Found' });
  }
}

describe('direct: a self-hosted App, its OAuth client, and GitHub (e2e)', () => {
  const github = new FakeGithubServer();
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let casey: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let s: Awaited<ReturnType<typeof servicesOf>>;
  let alexEvents: string[];

  /** Connect GitHub, GitHub's page, and the callback; returns where the browser lands. */
  const signIn = async (starter = alex.agent, returner = starter, login = 'alexmorgan') => {
    const { url } = (await starter.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    github.nextLogin = login;
    const page = await fetch(url, { redirect: 'manual' });
    const back = page.headers.get('location')!;
    expect(back.startsWith(CALLBACK)).toBe(true);
    return (await returner.get(pathOf(back)).expect(302)).headers.location as string;
  };
  const account = async (agent = alex.agent) => (await agent.get('/v1/me/github').expect(200)).body as Json;
  const linkRow = async (userId: string) => (await t.db.query(`SELECT * FROM "github_person_links" WHERE "user_id" = $1`, [userId])).rows[0] as Json | undefined;
  const actorOf = (action: 'comment' | 'approve' | 'merge' = 'comment', prefer?: 'app') =>
    s.accounts.actorFor({ user: { userId: alex.userId, name: 'Alex Morgan' }, workspaceId: ws, action, conversationPersonId: null, ...(prefer ? { prefer } : {}) });
  const comment = (actor: Awaited<ReturnType<typeof actorOf>>, repo = 'acme/app', text = 'Looks good.') =>
    s.calls.call<Json>({ installationId: '77', workspaceId: ws }, actor, { method: 'POST', path: `/repos/${repo}/issues/1/comments`, body: { body: text }, permissions: { issues: 'write' } });

  beforeAll(async () => {
    await github.start();
    const dir = mkdtempSync(join(tmpdir(), 'otterflo-github-accounts-'));
    const keyPath = join(dir, 'app.pem');
    writeFileSync(keyPath, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }));
    t = await startTestApp({
      env: {
        GITHUB_PROVIDER: 'direct',
        OTTERFLO_CLOUD: 'off',
        GITHUB_APP_ID: '4242',
        GITHUB_APP_PRIVATE_KEY_PATH: keyPath,
        GITHUB_WEBHOOK_SECRET: 'e2e-webhook-secret-0123456789',
        GITHUB_CLIENT_ID: 'Iv1.e2e',
        GITHUB_CLIENT_SECRET: 'e2e-client-secret',
        GITHUB_URL: github.base,
        GITHUB_API_URL: `${github.base}/api`,
      },
    });
    s = await servicesOf(t);
    alex = await t.signUp('Alex Morgan');
    casey = await t.signUp('Casey Carter');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
    alexEvents = eventsFor(s.hub, alex.userId);
  });
  afterAll(async () => {
    await t?.close();
    await github.stop();
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it('says sign-in is available and nobody is connected yet', async () => {
    expect(await account()).toEqual({ available: true, reason: null, provider: 'direct', connection: null });
  });

  it("refuses a returnTo that isn't a path of the web app, and API keys", async () => {
    for (const returnTo of ['https://evil.example/w/acme', '//evil.example', '/settings', '/w//x']) {
      await alex.agent.post('/v1/me/github/connect').send({ returnTo }).expect(400);
    }
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'CI' }).expect(201)).body.key as string;
    await t.browser().get('/v1/me/github').set('authorization', `Bearer ${key}`).expect(403);
  });

  it("connects through GitHub's page with PKCE, and keeps the tokens sealed", async () => {
    const { url } = (await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    const asked = new URL(url);
    expect(`${asked.origin}${asked.pathname}`).toBe(`${github.base}/login/oauth/authorize`);
    expect(Object.fromEntries(asked.searchParams)).toEqual({
      client_id: 'Iv1.e2e',
      redirect_uri: CALLBACK,
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: 'S256',
      allow_signup: 'false',
      prompt: 'select_account',
    });
    // The state waits sealed in Redis, never the verifier in the clear.
    const kept = await t.redis.get(`otterflo:github:person-auth:${asked.searchParams.get('state')}`);
    expect(kept).toMatch(/^v1\./);
    expect(await t.redis.ttl(`otterflo:github:person-auth:${asked.searchParams.get('state')}`)).toBeGreaterThan(590);

    github.nextLogin = 'alexmorgan';
    const back = (await fetch(url, { redirect: 'manual' })).headers.get('location')!;
    const done = await alex.agent.get(pathOf(back)).expect(302);
    expect(done.headers.location).toBe(`${WEB_ORIGIN}${RETURN_TO}?github_account=connected`);
    expect(done.headers['cache-control']).toBe('no-store');
    // The exchange sent the verifier GitHub checked against the challenge.
    const exchange = github.seen.find((call) => call.path === '/login/oauth/access_token' && call.body?.code)!;
    expect(createHash('sha256').update(exchange.body.code_verifier).digest('base64url')).toBe(asked.searchParams.get('code_challenge'));
    expect(exchange.body.redirect_uri).toBe(CALLBACK);

    expect(await account()).toEqual({
      available: true,
      reason: null,
      provider: 'direct',
      connection: {
        login: 'alexmorgan',
        name: 'Alex Morgan',
        avatarUrl: 'https://avatars.example/u/583231',
        githubUserId: '583231',
        connectedAt: expect.any(String),
        status: 'active',
        statusReason: null,
      },
    });
    const row = (await linkRow(alex.userId))!;
    const token = [...github.access.keys()].at(-1)!;
    expect(row.access_token_sealed).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.refresh_token_sealed).toMatch(/^v1\./);
    expect(row.access_expires_at).toBeInstanceOf(Date);
    // No answer carries a token.
    expect(JSON.stringify(await account())).not.toMatch(/gh[ur]_/);
    await eventually(async () => (alexEvents.includes('connected') ? true : undefined));
  });

  it('reads the state once: the same return again has expired', async () => {
    const { url } = (await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    const back = (await fetch(url, { redirect: 'manual' })).headers.get('location')!;
    await alex.agent.get(pathOf(back)).expect(302);
    const again = await alex.agent.get(pathOf(back)).expect(302);
    expect(outcomeOf(again.headers.location)).toEqual({ github_account: 'error', code: 'expired' });
    const made = await alex.agent.get(`/v1/me/github/callback?code=x&state=${'a'.repeat(43)}`).expect(302);
    expect(outcomeOf(made.headers.location)).toEqual({ github_account: 'error', code: 'expired' });
  });

  it('says denied when the person cancels on GitHub', async () => {
    const { url } = (await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    const state = new URL(url).searchParams.get('state')!;
    const done = await alex.agent.get(`/v1/me/github/callback?error=access_denied&state=${state}`).expect(302);
    expect(done.headers.location).toBe(`${WEB_ORIGIN}${RETURN_TO}?github_account=error&code=denied`);
  });

  it('refuses a return in someone else’s browser (wrong_person), and exchanges nothing', async () => {
    const exchanges = github.seen.filter((call) => call.path === '/login/oauth/access_token').length;
    expect(outcomeOf(await signIn(alex.agent, casey.agent))).toEqual({ github_account: 'error', code: 'wrong_person' });
    expect(github.seen.filter((call) => call.path === '/login/oauth/access_token').length).toBe(exchanges);
    expect((await account(casey.agent)).connection).toBeNull();
  });

  it("refuses a GitHub account another person here has, and revokes the token it got", async () => {
    expect(outcomeOf(await signIn(casey.agent, casey.agent, 'alexmorgan'))).toEqual({ github_account: 'error', code: 'github_account_in_use' });
    const revoke = github.seen.filter((call) => call.path === '/api/applications/Iv1.e2e/token').at(-1)!;
    expect(github.access.get(revoke.body.access_token)).toMatchObject({ login: 'alexmorgan', revoked: true });
    expect((await account(casey.agent)).connection).toBeNull();
    expect((await account()).connection.status).toBe('active');
  });

  it("acts as the person with their own token, and as the App with an installation token", async () => {
    const person = await actorOf();
    expect(person).toEqual({ kind: 'person', userId: alex.userId, name: 'Alex Morgan', login: 'alexmorgan', linkId: (await linkRow(alex.userId))!.id });
    expect((await comment(person)).status).toBe(201);
    expect(github.comments.at(-1)).toEqual({ repo: 'acme/app', body: 'Looks good.', by: 'alexmorgan' });
    // The pull request page names GitHub logins as the workspace's people.
    expect(await s.accounts.peopleByLogin(ws, ['AlexMorgan', 'caseycarter', 'nobody'])).toEqual(new Map([['AlexMorgan', { userId: alex.userId, name: 'Alex Morgan' }]]));
    expect((await s.accounts.peopleByLogin(randomUUID(), ['alexmorgan'])).size).toBe(0);
    expect(github.seen.at(-1)!.authorization).toMatch(/^Bearer ghu_/);

    const app = await actorOf('comment', 'app');
    expect(app).toEqual({ kind: 'app', userId: alex.userId, name: 'Alex Morgan', attribution: 'Alex Morgan via Otterflo', runId: null });
    const { withAttribution } = await import('../src/github/lib/github-actor.js');
    await comment(app, 'acme/app', withAttribution('Through the App.', app));
    expect(github.comments.at(-1)).toEqual({ repo: 'acme/app', body: 'Through the App.\n\n---\nAlex Morgan via Otterflo', by: 'otterflo[bot]' });

    await expect(s.calls.call({ installationId: '77', workspaceId: ws }, { kind: 'none', userId: alex.userId }, { method: 'GET', path: '/user', permissions: {} })).rejects.toThrow(/never reaches GitHub/);
    await expect(s.calls.graphql({ installationId: '77', workspaceId: ws }, app, 'acme/app', { name: 'MarkFileAsViewed', query: 'mutation {}', permissions: {}, personOnly: true }, {})).rejects.toThrow(/person's own/);
  });

  it('refreshes a token with less than 5 minutes left before the call', async () => {
    await t.db.query(`UPDATE "github_person_links" SET "access_expires_at" = now() + interval '1 minute' WHERE "user_id" = $1`, [alex.userId]);
    const before = github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length;
    await comment(await actorOf());
    expect(github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length).toBe(before + 1);
    const row = (await linkRow(alex.userId))!;
    expect(row.refreshed_at).toBeInstanceOf(Date);
    expect(new Date(row.access_expires_at).getTime()).toBeGreaterThan(Date.now() + 7 * 3600_000);
  });

  it("refreshes once after GitHub's 401, and calls again", async () => {
    // GitHub ended the access token alone (the refresh token still works).
    for (const token of github.access.values()) if (token.login === 'alexmorgan') token.revoked = true;
    const before = github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length;
    expect((await comment(await actorOf())).status).toBe(201);
    expect(github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length).toBe(before + 1);
    expect(github.comments.at(-1)!.by).toBe('alexmorgan');
  });

  it("refreshes once when two calls find it refused at once", async () => {
    for (const token of github.access.values()) if (token.login === 'alexmorgan') token.revoked = true;
    const before = github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length;
    const actor = await actorOf();
    const [first, second] = await Promise.all([comment(actor), comment(actor)]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(github.seen.filter((call) => call.body?.grant_type === 'refresh_token').length).toBe(before + 1);
  });

  it("words GitHub's refusals of a person: single sign-on and no access", async () => {
    github.sso.add('acme/sso');
    github.hidden.add('acme/hidden');
    const actor = await actorOf('merge');
    const sso = await comment(actor, 'acme/sso').catch((error: unknown) => error);
    let thrown: any;
    try {
      s.personRefusal(sso, actor, 'acme/sso');
    } catch (error) {
      thrown = error;
    }
    expect(thrown.getResponse()).toEqual({
      error: {
        code: 'github_sso_required',
        message: 'acme requires single sign-on. Open GitHub to authorize your session for acme, then try again.',
        details: { url: 'https://github.com/orgs/acme/sso?authorization_request=E2E', organization: 'acme' },
      },
    });
    const hidden = await comment(actor, 'acme/hidden').catch((error: unknown) => error);
    try {
      s.personRefusal(hidden, actor, 'acme/hidden', { action: 'merge', appAllowed: true });
    } catch (error) {
      thrown = error;
    }
    expect(thrown.getResponse()).toEqual({ error: { code: 'github_no_access', message: "Your GitHub account alexmorgan can't merge in acme/hidden.", details: { login: 'alexmorgan', appAllowed: true } } });
    // Still connected: GitHub refused the repo, not the sign-in.
    expect((await account()).connection.status).toBe('active');
  });

  it('needs reconnecting once GitHub refuses the refresh, and never falls back to the App by itself', async () => {
    github.revokeAll('alexmorgan');
    const ended = await comment(await actorOf()).catch((error: unknown) => error);
    expect(ended).toMatchObject({ status: 401, problem: { code: 'github_reconnect' } });
    expect((await account()).connection).toMatchObject({ status: 'needs_reconnect', statusReason: 'refresh_failed' });
    const row = (await linkRow(alex.userId))!;
    expect(row.access_token_sealed).toBeNull();
    expect(row.refresh_token_sealed).toBeNull();
    await expect(actorOf('comment')).rejects.toMatchObject({ code: 'github_reconnect' });
    expect(await actorOf('comment', 'app')).toMatchObject({ kind: 'app', attribution: 'Alex Morgan via Otterflo' });
    await expect(actorOf('approve', 'app')).rejects.toMatchObject({ code: 'github_account_required' });
    await eventually(async () => (alexEvents.includes('needs_reconnect') ? true : undefined));
  });

  it("takes GitHub's revoke (github_app_authorization) for the person's GitHub account", async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    expect((await account()).connection.status).toBe('active');
    await s.accounts.authorizationRevoked('583231');
    expect((await account()).connection).toMatchObject({ status: 'needs_reconnect', statusReason: 'revoked' });
  });

  it('connects again over the old link, and Disconnect revokes the token, never the grant', async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    const token = [...github.access.entries()].filter(([, value]) => value.login === 'alexmorgan' && !value.revoked).at(-1)![0];
    await alex.agent.delete('/v1/me/github').expect(204);
    const revokes = github.seen.filter((call) => call.method === 'DELETE' && call.path.startsWith('/api/applications/'));
    expect(revokes.at(-1)).toEqual({
      method: 'DELETE',
      path: '/api/applications/Iv1.e2e/token',
      authorization: `Basic ${Buffer.from('Iv1.e2e:e2e-client-secret').toString('base64')}`,
      body: { access_token: token },
    });
    expect(github.seen.some((call) => call.path.endsWith('/grant'))).toBe(false);
    expect(await linkRow(alex.userId)).toBeUndefined();
    expect((await account()).connection).toBeNull();
    await alex.agent.delete('/v1/me/github').expect(204);
    await eventually(async () => (alexEvents.includes('disconnected') ? true : undefined));
    await expect(actorOf('approve')).rejects.toMatchObject({ code: 'github_account_required' });
  });

  it('`keys reseal` seals the tokens again with the newest key', async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    const { resealAll, SEALED_COLUMNS } = await import('../src/encryption/lib/reseal.js');
    const { Keyring } = await import('../src/encryption/lib/keyring.js');
    const keyring = new Keyring([{ kid: 'k1', key: Buffer.alloc(32, 9) }], 'e2e-secret-e2e-secret-e2e-secret-e2e-secret');
    // The suites after this one run with no keyring: everything else resealed goes back as it was.
    const before: Array<{ table: string; column: string; id: string; value: string }> = [];
    for (const { table, column } of SEALED_COLUMNS) {
      if (table === 'github_person_links') continue;
      for (const row of (await t.db.query(`SELECT "id"::text AS "id", "${column}" AS "value" FROM "${table}" WHERE "${column}" IS NOT NULL`)).rows) before.push({ table, column, id: row.id, value: row.value });
    }
    const report = await resealAll((sql, params) => t.db.query(sql, params).then((result) => result.rows), keyring);
    for (const { table, column, id, value } of before) await t.db.query(`UPDATE "${table}" SET "${column}" = $1 WHERE "id"::text = $2`, [value, id]);
    const columns = report.columns.filter((column) => column.table === 'github_person_links');
    expect(columns.map((column) => [column.column, column.resealed])).toEqual([
      ['access_token_sealed', 1],
      ['refresh_token_sealed', 1],
    ]);
    const row = (await linkRow(alex.userId))!;
    expect(row.access_token_sealed).toMatch(/^v2\.k1\./);
    const token = keyring.sealer('github-user-token').openText(row.access_token_sealed, `github-user-token:${row.id}:access`);
    expect(github.access.get(token)).toMatchObject({ login: 'alexmorgan', revoked: false });
  });
});

describe('fake: the API’s own fake GitHub (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let s: Awaited<ReturnType<typeof servicesOf>>;
  let fake: import('../src/github/services/fake-github.provider.js').FakeGithubProvider;

  beforeAll(async () => {
    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake', OTTERFLO_CLOUD: 'off' } });
    s = await servicesOf(t);
    fake = s.provider as typeof fake;
    fake.addInstallation('88', 'acme');
    fake.addRepo('88', 'acme/app');
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await t?.close();
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it('signs in through the fake authorize page, straight back with a code', async () => {
    expect((await alex.agent.get('/v1/me/github').expect(200)).body).toMatchObject({ available: true, provider: 'fake', connection: null });
    const { url } = (await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    expect(url).toMatch(/^http:\/\/api\.otterflo\.test\/v1\/github\/fake\/authorize\?/);
    expect(new URL(url).searchParams.get('login')).toBe('alexmorgan');
    const page = await t.browser().get(pathOf(url)).expect(302);
    const done = await alex.agent.get(page.headers.location).expect(302);
    expect(done.headers.location).toBe(`${WEB_ORIGIN}${RETURN_TO}?github_account=connected`);
    expect((await alex.agent.get('/v1/me/github').expect(200)).body.connection).toMatchObject({ login: 'alexmorgan', status: 'active' });
    expect(fake.people.exchanges).toEqual(['alexmorgan']);
  });

  it('records each write by who made it, and refuses as GitHub would', async () => {
    const link = { installationId: '88', workspaceId: ws };
    const person = await s.accounts.actorFor({ user: { userId: alex.userId, name: 'Alex Morgan' }, workspaceId: ws, action: 'comment', conversationPersonId: null });
    const app = await s.accounts.actorFor({ user: { userId: alex.userId, name: 'Alex Morgan' }, workspaceId: ws, action: 'comment', conversationPersonId: null, prefer: 'app' });
    await s.calls.call(link, person, { method: 'POST', path: '/repos/acme/app/issues/1/comments', body: { body: 'Mine.' }, permissions: {} });
    await s.calls.call(link, app, { method: 'POST', path: '/repos/acme/app/issues/1/comments', body: { body: 'Via the App.' }, permissions: {} });
    expect(fake.callLog.map((call) => call.by)).toEqual(['alexmorgan', 'app']);
    expect((await s.calls.call<Json>(link, person, { method: 'GET', path: '/user', permissions: {} })).body).toMatchObject({ login: 'alexmorgan' });
    fake.personRefusals.set('alexmorgan acme/app', 'sso');
    await expect(s.calls.call(link, person, { method: 'POST', path: '/repos/acme/app/issues/1/comments', body: { body: 'x' }, permissions: {} })).rejects.toMatchObject({
      status: 403,
      problem: { code: 'github_sso_required' },
    });
    fake.personRefusals.set('alexmorgan acme/app', 'no_access');
    await expect(s.calls.call(link, person, { method: 'POST', path: '/repos/acme/app/issues/1/comments', body: { body: 'x' }, permissions: {} })).rejects.toMatchObject({
      status: 404,
      problem: { code: 'github_no_access' },
    });
    fake.personRefusals.clear();
  });

  it('says denied from the fake page, and revokes on Disconnect', async () => {
    const { url } = (await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    const page = await t.browser().get(`${pathOf(url)}&deny=1`).expect(302);
    expect(outcomeOf((await alex.agent.get(page.headers.location).expect(302)).headers.location)).toEqual({ github_account: 'error', code: 'denied' });
    const token = [...fake.people.accessTokens.keys()].at(-1)!;
    await alex.agent.delete('/v1/me/github').expect(204);
    expect(fake.people.revoked).toEqual([token]);
  });
});

describe('cloud: through Otterflo Cloud’s connect service (e2e)', () => {
  const ADMIN_EMAIL = serverAdminEmail();
  const INSTALLATION = '9201';
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let fake: NonNullable<import('../src/github/services/cloud-github.provider.js').CloudGithubProvider['fake']>;
  let alex: Awaited<ReturnType<typeof signUpWith>>;
  let casey: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let s: Awaited<ReturnType<typeof servicesOf>>;

  /** Connect GitHub, the cloud's confirmation page and GitHub's (as `login`), and the callback. */
  const signIn = async (starter: typeof alex.agent = alex.agent, returner = starter, login = 'alexmorgan') => {
    const { url } = (await starter.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(200)).body as { url: string };
    expect(url).toMatch(/^http:\/\/api\.otterflo\.test\/v1\/github\/cloud\/fake\/people\/gps_/);
    const page = await t.browser().get(`${pathOf(url)}?login=${login}`).expect(302);
    const back = page.headers.location as string;
    expect(back.startsWith(`${CALLBACK}?`)).toBe(true);
    expect(new URL(back).searchParams.get('github_session')).toMatch(/^gps_/);
    return (await returner.get(pathOf(back)).expect(302)).headers.location as string;
  };
  const account = async (agent = alex.agent) => (await agent.get('/v1/me/github').expect(200)).body as Json;
  const link = () => ({ installationId: INSTALLATION, workspaceId: ws });
  const comment = async (prefer?: 'app') => {
    const actor = await s.accounts.actorFor({ user: { userId: alex.userId, name: 'Alex Morgan' }, workspaceId: ws, action: 'comment', conversationPersonId: null, ...(prefer ? { prefer } : {}) });
    return s.calls.call<Json>(link(), actor, { method: 'POST', path: '/repos/acme/app/issues/1/comments', body: { body: 'Hello' }, permissions: { issues: 'write' } });
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL, GITHUB_PROVIDER: 'auto' } });
    cloud = await cloudOf(t);
    await resetCloud(t);
    s = await servicesOf(t);
    fake = (s.provider as import('../src/github/services/cloud-github.provider.js').CloudGithubProvider).fake!;
    fake.reset();
    fake.github.addInstallation(INSTALLATION, 'acme');
    fake.github.addRepo(INSTALLATION, 'acme/app');
    alex = await signUpWith(t, 'Alex Morgan', ADMIN_EMAIL);
    casey = await t.signUp('Casey Carter');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, casey.userId]);
  });
  afterAll(async () => {
    await cloud?.events.stop();
    await t?.close();
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it("isn't available until the server is linked with GitHub on", async () => {
    expect(await account()).toEqual({ available: false, reason: 'github_not_set_up', provider: null, connection: null });
    const refused = await alex.agent.post('/v1/me/github/connect').send({ returnTo: RETURN_TO }).expect(503);
    expect(refused.body.error).toMatchObject({ code: 'unavailable', details: { reason: 'github_not_set_up' } });
    await linkWithKey(alex, 'ofck_test_people_0001abcd');
    expect(await account()).toEqual({ available: true, reason: null, provider: 'cloud', connection: null });
  });

  it("connects through the cloud's confirmation page; the tokens stay at the cloud", async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    const session = [...fake.personSessions.values()].at(-1)!;
    expect(session).toMatchObject({ serverUserId: alex.userId, returnUrl: CALLBACK, requestedBy: { name: 'Alex Morgan', email: ADMIN_EMAIL }, status: 'connected' });
    expect((await account()).connection).toMatchObject({ login: 'alexmorgan', status: 'active' });
    const row = (await t.db.query(`SELECT * FROM "github_person_links" WHERE "user_id" = $1`, [alex.userId])).rows[0];
    expect(row).toMatchObject({ provider: 'cloud', cloud_connection_id: session.connectionId, access_token_sealed: null, refresh_token_sealed: null });
  });

  it("refuses someone else's return, and the cloud's connection it didn't ask for goes", async () => {
    expect(outcomeOf(await signIn(casey.agent, alex.agent, 'caseycarter'))).toEqual({ github_account: 'error', code: 'wrong_person' });
    const session = [...fake.personSessions.values()].at(-1)!;
    expect(fake.personConnections.has(session.connectionId!)).toBe(false);
    expect((await account(casey.agent)).connection).toBeNull();
  });

  it('says github_account_in_use for a GitHub account another person here has', async () => {
    expect(outcomeOf(await signIn(casey.agent, casey.agent, 'alexmorgan'))).toEqual({ github_account: 'error', code: 'github_account_in_use' });
    expect((await account(casey.agent)).connection).toBeNull();
  });

  it("calls as the person through the pass-through (Otterflo-As-Person), and as the App without it", async () => {
    // Acme's installation, bound to this workspace at the cloud.
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body as { url: string };
    const page = new URL(url);
    page.searchParams.set('installation_id', INSTALLATION);
    await alex.agent.get(pathOf((await t.browser().get(pathOf(page.toString())).expect(302)).headers.location)).expect(302);
    expect(fake.bindings.get(INSTALLATION)).toMatchObject({ workspaceId: ws });

    expect((await comment()).body).toMatchObject({ user: { login: 'alexmorgan' } });
    const connectionId = (await t.db.query(`SELECT "cloud_connection_id" FROM "github_person_links" WHERE "user_id" = $1`, [alex.userId])).rows[0].cloud_connection_id;
    expect(fake.personCalls).toEqual([`POST /repos/acme/app/issues/1/comments ${connectionId}`]);
    expect((await comment('app')).body).toMatchObject({ body: 'Hello' });
    expect(fake.github.callLog.map((call) => call.by)).toEqual(['alexmorgan']);
    expect(fake.calls.at(-1)).toBe('POST /repos/acme/app/issues/1/comments');
  });

  it("needs reconnecting when the cloud says the person's sign-in ended (person_revoked)", async () => {
    fake.github.people.revokeAll('alexmorgan');
    await expect(comment()).rejects.toMatchObject({ status: 401, problem: { code: 'github_reconnect' } });
    expect((await account()).connection).toMatchObject({ status: 'needs_reconnect', statusReason: 'revoked' });
  });

  it('takes github.person_revoked from the events reader', async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    const githubUserId = (await account()).connection.githubUserId as string;
    expect(fake.revokePerson(githubUserId)).toHaveLength(1);
    await cloud.events.pollOnce();
    expect((await account()).connection).toMatchObject({ status: 'needs_reconnect', statusReason: 'revoked' });
  });

  it('Disconnect deletes the connection at the cloud', async () => {
    expect(outcomeOf(await signIn())).toEqual({ github_account: 'connected' });
    const connectionId = (await t.db.query(`SELECT "cloud_connection_id" FROM "github_person_links" WHERE "user_id" = $1`, [alex.userId])).rows[0].cloud_connection_id;
    const token = fake.personConnections.get(connectionId)!.accessToken;
    await alex.agent.delete('/v1/me/github').expect(204);
    expect(fake.personConnections.has(connectionId)).toBe(false);
    expect(fake.github.people.revoked).toContain(token);
    expect((await account()).connection).toBeNull();
  });
});
