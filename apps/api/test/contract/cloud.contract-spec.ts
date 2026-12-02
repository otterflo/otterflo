// The server's clients of Otterflo Cloud against the real cloud services (contracts/cloud-services.md;
// docs/development.md, "Contract tests with Otterflo Cloud"): CloudLink (the link's sign-in and return
// with PKCE, the services' approval and its return), the live ConnectClient (Notion's sign-in through
// the sign-in page, a read, a key refused for a provider that signs in), the events reader, the storage
// service's credentials, and GitHub through
// Otterflo's App (an install session, the pass-through, a run's git token, git through the git proxy).
// GitHub's owner here is `globex` (the cloud's scripts/contract/git-fixtures.sh), so the cloud's own
// check, on `acme`, never holds it; the suite lets it go at the end. Billing (stream B2): the plan as the link
// reads it, and editors reported as seat records.
//
// It runs the whole API, as the e2e suites do, with OTTERFLO_CLOUD=live pointed at otterflo-cloud's
// contract stack (`make contract-up` there): Notion on the stack's fake sign-in service (contracts/cloud-services.md),
// GitHub the mock over the cloud's .git-mock/, the model
// provider a fake. Nothing reaches a provider, a model or GitHub. It
// must run on the product's Docker network (`make contract` here), where the cloud's services have
// their contract names. The suite plays the browser: app.otterflo.com's pages through their own API,
// the cloud's sign-in and install pages, and this server's returns.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serverAdminEmail, signUpWith } from '../setup/cloud.js';
import { startTestApp, type TestApp } from '../setup/test-app.js';
import { SERVICE_TOKEN, WEB_ORIGIN } from '../setup/test-env.js';

/** The contract stack's names on the product's network (otterflo-cloud's .docker/docker-compose.contract.yml). */
const CLOUD = process.env.CONTRACT_CLOUD_URL ?? 'http://cloud.otterflo.test:4400';
const CLOUD_WEB = process.env.CONTRACT_CLOUD_WEB_URL ?? 'http://app.otterflo.test:4405';
/** This server's address as the cloud knows it: only `*.localhost` returns are allowed outside production. */
const API_PUBLIC_URL = 'http://api.otterflo.localhost:4399';
/** The account pages' faked product sign-in takes this code. */
const SIGN_IN_CODE = '424242';
const AGENTS_TOKEN = 'contract-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/**
 * A browser for the cloud's pages: cookies by host (names and values only), redirects by hand. Its
 * hops to this server go through the person's own agent, so the returns see who is signed in here.
 */
const unescapeHtml = (text: string) => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

class CloudBrowser {
  private readonly jar = new Map<string, Map<string, string>>();
  /** The cloud's confirmation pages this browser was shown, as HTML, newest last. */
  readonly confirmations: string[] = [];
  /** Who the person is at the provider, on the fake sign-in service's consent (`<account>@acme.example`). */
  account: string | null = null;

  constructor(private readonly here: request.Agent) {}

  async fetch(method: string, url: string, body?: unknown, form?: URLSearchParams): Promise<{ status: number; location: string | null; json: Json | null; text: string }> {
    const host = new URL(url).host;
    const cookie = [...(this.jar.get(host) ?? new Map()).entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    const res = await fetch(url, {
      method,
      redirect: 'manual',
      headers: {
        ...(cookie ? { cookie } : {}),
        // The account pages' API takes a browser's same-origin requests only.
        ...(url.startsWith(CLOUD_WEB) ? { origin: CLOUD_WEB } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? form.toString() : body === undefined ? undefined : JSON.stringify(body),
    });
    const kept = this.jar.get(host) ?? new Map<string, string>();
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      if (at > 0) kept.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
    this.jar.set(host, kept);
    const text = await res.text();
    let json: Json | null = null;
    try {
      json = text ? (JSON.parse(text) as Json) : null;
    } catch {
      json = null;
    }
    return { status: res.status, location: res.headers.get('location'), json, text };
  }

  /**
   * The cloud's confirmation page (a sign-in or an install link): what a person reads, then Continue, a form POST with the
   * page's hidden fields and its cookie. Answers where that sends the browser; null for any other page.
   */
  private async confirm(at: string, page: { status: number; text: string }): Promise<string | null> {
    const action = /<form method="post" action="([^"]*)">/.exec(page.text)?.[1];
    if (page.status !== 200 || !action) return null;
    this.confirmations.push(page.text);
    const unescape = unescapeHtml;
    const form = new URLSearchParams();
    for (const field of page.text.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) form.set(unescape(field[1]!), unescape(field[2]!));
    // The page names the cloud's public address; the stack answers at the one this browser reached.
    const posted = new URL(unescape(action), at);
    const answer = await this.fetch('POST', `${new URL(at).origin}${posted.pathname}${posted.search}`, undefined, form);
    // A sign-in through the popup: Continue answers the page that opens the provider's consent.
    if (!answer.location && answer.status === 200 && /data-token="/.test(answer.text)) return this.popupSignIn(at, answer.text);
    if (!answer.location) throw new Error(`The cloud's confirmation answered ${answer.status} at ${posted.pathname}`);
    return answer.location;
  }

  /**
   * The page that opens the consent popup (contracts/cloud-services.md): what the popup
   * does, the fake sign-in service's consent at `<data-host>/oauth/connect/<provider>?connect_session_token=<data-token>`,
   * which connects at once and sends the creation webhook; then the page's own form, `POST /v1/sign-in/<code>/done` with
   * its `state` and `outcome=connected`, sent with the page's `otterflo_sign_in` cookie. Answers where that sends the browser.
   */
  private async popupSignIn(at: string, html: string): Promise<string> {
    const data = (name: string) => unescapeHtml(new RegExp(`data-${name}="([^"]*)"`).exec(html)?.[1] ?? '');
    const consent = new URL(`${data('host').replace(/\/+$/, '')}/oauth/connect/${encodeURIComponent(data('provider'))}`);
    consent.searchParams.set('connect_session_token', data('token'));
    if (this.account) consent.searchParams.set('account', this.account);
    const consented = await this.fetch('GET', consent.toString());
    if (consented.status !== 200) throw new Error(`The fake consent answered ${consented.status}`);
    const action = /<form id="done" method="post" action="([^"]*)">/.exec(html)?.[1];
    const state = /<input type="hidden" name="state" value="([^"]*)">/.exec(html)?.[1];
    if (!action || state === undefined) throw new Error('The sign-in page has no done form.');
    const posted = new URL(unescapeHtml(action), at);
    const done = await this.fetch('POST', `${new URL(at).origin}${posted.pathname}${posted.search}`, undefined, new URLSearchParams({ state: unescapeHtml(state), outcome: 'connected', error: '' }));
    if (!done.location) throw new Error(`The sign-in's done answered ${done.status}`);
    return done.location;
  }

  /** Follows redirects, this server's returns included, until the browser lands in the web app (or on a page). */
  async go(start: string): Promise<string> {
    let at = start;
    for (let hop = 0; hop < 12; hop++) {
      if (at.startsWith(WEB_ORIGIN)) return at;
      let next: string | null;
      if (at.startsWith(API_PUBLIC_URL)) {
        const res = await this.here.get(at.slice(API_PUBLIC_URL.length));
        next = typeof res.headers.location === 'string' ? res.headers.location : null;
        if (!next) throw new Error(`This server answered ${res.status} at ${new URL(at).pathname}`);
      } else {
        const page = await this.fetch('GET', at);
        next = page.location ?? (await this.confirm(at, page));
        if (!next) return at;
      }
      at = new URL(next, at).toString();
    }
    throw new Error(`Too many redirects from ${new URL(start).pathname}`);
  }
}

// --- SigV4, as the storage service signs its requests to the storage gateway ----------------------
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');
const enc = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
function s3(method: 'PUT' | 'GET', credentials: Json, key: string, body?: string): Promise<Response> {
  const url = new URL(`${String(credentials.endpoint).replace(/\/+$/, '')}/${credentials.bucket}/${key}`);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payload = sha256(body ?? '');
  const signed: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payload, 'x-amz-date': amzDate, ...(credentials.sessionToken ? { 'x-amz-security-token': String(credentials.sessionToken) } : {}) };
  const names = Object.keys(signed).sort();
  const path = url.pathname
    .split('/')
    .map((part) => enc(decodeURIComponent(part)))
    .join('/');
  const canonical = [method, path, '', names.map((name) => `${name}:${signed[name]}\n`).join(''), names.join(';'), payload].join('\n');
  const scope = `${day}/${credentials.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  let signingKey: Buffer = createHmac('sha256', `AWS4${credentials.secretAccessKey}`).update(day).digest();
  for (const part of [credentials.region, 's3', 'aws4_request']) signingKey = createHmac('sha256', signingKey).update(String(part)).digest();
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex');
  const { host: _host, ...headers } = signed;
  return fetch(url, {
    method,
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
    body,
  });
}

describe('Otterflo Cloud, for real: the link, the connect service, events, storage and GitHub (contract)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<typeof signUpWith>>;
  let browser: CloudBrowser;
  let ws: string;
  let slug: string;
  let events: import('../../src/cloud/services/cloud-events.service.js').CloudEventsService;
  let notion: Json;
  let approveUrl: URL;
  const clients: Client[] = [];

  beforeAll(async () => {
    const health = await fetch(`${CLOUD}/health`).catch((error: unknown) => error);
    if (!(health instanceof Response) || !health.ok) {
      throw new Error(`Otterflo Cloud's contract stack doesn't answer at ${CLOUD}: run \`make contract-up\` in otterflo-cloud, and this suite on the product's network (\`make contract\`). (${health instanceof Response ? health.status : String(health)})`);
    }
    t = await startTestApp({
      env: {
        OTTERFLO_CLOUD: 'live',
        OTTERFLO_CLOUD_URL: CLOUD,
        OTTERFLO_CLOUD_WEB_URL: CLOUD_WEB,
        // Nothing from the container's own settings: a key or a hosted token would change the mode.
        OTTERFLO_CLOUD_KEY: '',
        OTTERFLO_CLOUD_SERVICE_TOKEN: '',
        OTTERFLO_CLOUD_FAKE_SEED: '',
        API_PUBLIC_URL,
        SERVER_ADMIN_EMAILS: ADMIN_EMAIL,
        IMAP_PLUGIN: 'fake',
        GITHUB_PROVIDER: 'auto',
        GITHUB_APP_ID: '',
        GITHUB_APP_PRIVATE_KEY_PATH: '',
        GITHUB_WEBHOOK_SECRET: '',
      },
    });
    const { CloudEventsService } = await import('../../src/cloud/services/cloud-events.service.js');
    events = t.app.get(CloudEventsService);
    alex = await signUpWith(t, 'Alex Morgan', ADMIN_EMAIL);
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    slug = (await alex.agent.get(`/v1/workspaces/${ws}`).expect(200)).body.slug;
    browser = new CloudBrowser(alex.agent);
    // Alex's account on app.otterflo.com: the account pages' faked product sign-in.
    const email = `alex.${randomBytes(4).toString('hex')}@acme.example`;
    await browser.fetch('POST', `${CLOUD_WEB}/_fake/product/api/auth/email-otp/send-verification-otp`, { email, type: 'sign-in' });
    const signedIn = await browser.fetch('POST', `${CLOUD_WEB}/_fake/product/api/auth/sign-in/email-otp`, { email, otp: SIGN_IN_CODE, name: 'Alex Morgan' });
    expect(signedIn.status).toBe(200);
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    // The installation goes back, so the next run can install it again.
    if (ws) await alex.agent.delete(`/v1/workspaces/${ws}/plugins/github`).catch(() => undefined);
    await t?.close();
  });

  describe('CloudLink', () => {
    it('links the server on app.otterflo.com and back, with PKCE', async () => {
      const started = (await alex.agent.post('/v1/server/cloud/link').set('Origin', WEB_ORIGIN).send({ services: ['plugins', 'github', 'storage'] }).expect(201)).body as Json;
      const page = new URL(started.url);
      expect(page.origin + page.pathname).toBe(`${CLOUD_WEB}/link`);
      expect(page.searchParams.get('return')).toBe(`${API_PUBLIC_URL}/v1/server/cloud/link/return`);
      // The link page: the request, then Approve, which answers where the browser goes.
      const made = await browser.fetch('POST', `${CLOUD_WEB}/account/api/link-requests`, { params: Object.fromEntries(page.searchParams) });
      expect(made.status).toBe(201);
      const approved = await browser.fetch('POST', `${CLOUD_WEB}/account/api/link-requests/${made.json!.request.id}/approve`, { services: ['plugins', 'github', 'storage'], return: page.searchParams.get('return') });
      expect(approved.status).toBe(200);
      expect(await browser.go(approved.json!.redirectUrl)).toBe(`${WEB_ORIGIN}/link-done?status=linked`);
      expect((await alex.agent.get(`/v1/server/cloud/link/${started.id}`).expect(200)).body).toMatchObject({ status: 'linked' });

      const view = (await alex.agent.get('/v1/server/cloud').expect(200)).body as Json;
      expect(view).toMatchObject({ mode: 'self_hosted', status: 'linked', canManage: true, key: { source: 'link' } });
      expect(view.services).toMatchObject({ plugins: { on: true, approved: true }, github: { on: true, approved: true }, storage: { on: true, approved: true }, models: { approved: false } });
      // Never the key itself.
      expect(JSON.stringify(view)).not.toMatch(/ofck_(live|test)_/);
    });

    it('asks app.otterflo.com to approve a further service, and comes back on a "no" and on a "yes"', async () => {
      const asked = await alex.agent.patch('/v1/server/cloud').set('Origin', WEB_ORIGIN).send({ services: { models: true } }).expect(202);
      approveUrl = new URL(asked.body.url);
      expect(approveUrl.origin + approveUrl.pathname).toBe(`${CLOUD_WEB}/link`);
      expect(approveUrl.searchParams.get('approve')).toBe('1');
      expect(approveUrl.searchParams.get('return')).toBe(`${API_PUBLIC_URL}/v1/server/cloud/approve/return`);
      const which = { instanceId: approveUrl.searchParams.get('instance'), serverId: approveUrl.searchParams.get('server'), return: approveUrl.searchParams.get('return') };

      // No: the page sends the browser to this server's return, which says nothing changed.
      const no = await browser.fetch('POST', `${CLOUD_WEB}/account/api/approvals/deny`, which);
      expect(no.status).toBe(200);
      expect(no.json!.redirectUrl).toMatch(/^http:\/\/api\.otterflo\.localhost:4399\/v1\/server\/cloud\/approve\/return\?/);
      expect(await browser.go(no.json!.redirectUrl)).toBe(`${WEB_ORIGIN}/link-done?status=not_approved&reason=access_denied`);

      // Yes, from the same page.
      const yes = await browser.fetch('POST', `${CLOUD_WEB}/account/api/approvals`, { ...which, services: approveUrl.searchParams.get('services')!.split(',') });
      expect(yes.status).toBe(200);
      expect(await browser.go(yes.json!.redirectUrl)).toBe(`${WEB_ORIGIN}/link-done?status=approved`);
      expect((await alex.agent.get('/v1/server/cloud').expect(200)).body.services.models).toMatchObject({ on: true, approved: true });
    });

    it('never sends the browser to a return that isn’t this server’s', async () => {
      const elsewhere = await browser.fetch('POST', `${CLOUD_WEB}/account/api/approvals`, {
        instanceId: approveUrl.searchParams.get('instance'),
        serverId: approveUrl.searchParams.get('server'),
        services: ['models'],
        return: 'https://attacker.example/v1/server/cloud/approve/return',
      });
      expect(elsewhere.status).toBe(200);
      expect(elsewhere.json!.redirectUrl).toBeNull();
    });
  });

  describe('the connect service (ConnectClient)', () => {
    it('lists what the cloud can connect: Notion, and none of the removed connectors', async () => {
      const catalog = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body as Json;
      expect(catalog.entries.find((entry: Json) => entry.provider === 'notion')).toMatchObject({ name: 'Notion', available: true, authMethods: ['oauth'] });
      for (const gone of ['gmail', 'microsoft', 'slack', 'stripe', 'shopify']) expect(catalog.entries.find((entry: Json) => entry.provider === gone)).toBeUndefined();
      expect(catalog.entries.flatMap((entry: Json) => entry.authMethods)).not.toContain('client_credentials');
    });

    it('connects your own Notion through the cloud’s sign-in, and back', async () => {
      const flow = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send({ provider: 'notion', owner: 'me' }).expect(201)).body as Json;
      expect(flow.url.startsWith(`${CLOUD}/v1/sign-in/`)).toBe(true);
      // The fake consent signs in as alex@acme.example.
      browser.account = 'alex';
      const landed = new URL(await browser.go(flow.url));
      // Before the provider's consent, the cloud named this server, the workspace and who asked: Alex.
      expect(browser.confirmations.at(-1)).toContain('Alex Morgan');
      expect(landed.pathname).toBe('/plugins/connected');
      expect(Object.fromEntries(landed.searchParams)).toMatchObject({ flow: flow.id, status: 'connected', provider: 'notion', workspace: slug });
      const done = (await alex.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body as Json;
      expect(done).toMatchObject({ status: 'connected', error: null });
      // The owner check passed: the cloud answered the account with Alex's tag in this workspace.
      notion = (await alex.agent.get(`/v1/plugins/accounts/${done.account.id}`).expect(200)).body as Json;
      expect(notion).toMatchObject({ provider: 'notion', providerName: 'Notion', handle: 'alex@acme.example', owner: { kind: 'person', userId: alex.userId }, status: 'connected', via: 'cloud' });
      // Its rules come from the catalog's labels: Notion's reads and its writes.
      expect(notion.abilities.map((ability: Json) => ability.id)).toEqual(['read', 'change']);
    });

    it('runs a read on it from an agent’s tools, answered by the stack’s fake from the catalog’s examples', async () => {
      const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Contract' }).expect(201)).body.key as string;
      const client = new Client({ name: 'claude-code', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
      clients.push(client);
      const result = (await client.callTool({ name: 'run_plugin_api', arguments: { api: 'notion.search', plugin: notion.id, input: { query: 'invoice' } } })) as ToolResult;
      expect(result.isError ?? false).toBe(false);
      const body = JSON.parse(result.content[0]!.text) as Json;
      expect(body).toMatchObject({ status: 'done' });
      expect(body.results[0].output).toMatchObject({ found: expect.any(Boolean) });
    });

    it('connects the stack’s made-up sample-app with a pasted key, and refuses a key the provider refuses', async () => {
      // `mock_key_<account>` connects that made-up account through the stack's fake; anything else is `key_rejected`.
      const made = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', apiKey: 'mock_key_acme-sales' }).expect(201)).body as Json;
      expect(made).toMatchObject({ provider: 'sample-app', owner: { kind: 'person', userId: alex.userId }, status: 'connected', via: 'cloud' });
      await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'sample-app', owner: 'me', apiKey: 'not-a-mock-key-0123456789' }).expect(400);
      await alex.agent.delete(`/v1/plugins/accounts/${made.id}`).expect(200);
    });

    it('refuses a pasted key for a provider that signs in, and has no merchant-app connect any more', async () => {
      // Notion's `authMethod` is `oauth2` only, as the cloud's providers list says.
      const refused = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/key`).send({ provider: 'notion', owner: 'me', apiKey: 'mock_key_acme-notion-0001' }).expect(400)).body.error as Json;
      expect(refused).toMatchObject({ field: 'provider', message: "Notion doesn't connect with a key." });
      await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/client-credentials`).send({ provider: 'notion', owner: 'me', clientId: 'acme', clientSecret: 'mock-secret' }).expect(404);
    });
  });

  describe('the events reader', () => {
    it("reads the instance's events and moves its cursor", async () => {
      const read = await events.pollOnce();
      expect(read).toMatchObject({ status: 'read', resync: false });
      expect(read.handled).toBeGreaterThan(0);
      const cursor = Number((await t.db.query(`SELECT events_cursor FROM cloud_links WHERE id = 1`)).rows[0].events_cursor);
      expect(cursor).toBeGreaterThan(0);
      // Read again: nothing new.
      expect(await events.pollOnce()).toMatchObject({ status: 'read', handled: 0 });
    });
  });

  describe('storage', () => {
    it("answers the storage service's credentials, and a chunk goes through the storage gateway", async () => {
      const res = await fetch(`${t.url}/internal/cloud/storage-credentials`, { method: 'POST', headers: { authorization: `Bearer ${SERVICE_TOKEN}`, 'content-type': 'application/json' }, body: '{}' });
      expect(res.status).toBe(200);
      const credentials = (await res.json()) as Json;
      expect(credentials).toMatchObject({ endpoint: expect.stringMatching(/^http:\/\/storage\.otterflo\.test:4404/), bucket: expect.any(String), region: expect.any(String), accessKeyId: expect.any(String) });
      const refused = await fetch(`${t.url}/internal/cloud/storage-credentials`, { method: 'POST', headers: { authorization: 'Bearer wrong' } });
      expect(refused.status).toBe(401);

      const hash = sha256(`contract-${randomUUID()}`);
      const key = `ws/${ws}/chunks/${hash.slice(0, 2)}/${hash}`;
      const content = 'A chunk the product’s contract suite wrote.';
      expect((await s3('PUT', credentials, key, content)).status).toBe(200);
      const back = await s3('GET', credentials, key);
      expect(back.status).toBe(200);
      expect(await back.text()).toBe(content);
    });
  });

  describe("GitHub through Otterflo's App", () => {
    let mount: Json;

    it('installs through an install session: the cloud’s install page, then this server’s setup', async () => {
      const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body as { url: string };
      const page = new URL(url);
      expect(page.origin).toBe(new URL(CLOUD).origin);
      page.searchParams.set('account', 'globex');
      expect(await browser.go(page.toString())).toBe(`${WEB_ORIGIN}/w/${slug}/settings/plugins?github=connected`);
      // The install link was the cloud's confirmation page first, naming who asked.
      expect(browser.confirmations.at(-1)).toContain('Alex Morgan');
      const status = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/github`).expect(200)).body as Json;
      expect(status).toMatchObject({ configured: true, provider: 'cloud', installation: { account: { login: 'globex' }, suspended: false } });
    });

    it('reads through the pass-through and mounts a repo', async () => {
      const repos = (await alex.agent.get(`/v1/workspaces/${ws}/plugins/github/repositories`).expect(200)).body as Json[];
      expect(repos.map((repo) => repo.repo)).toEqual(expect.arrayContaining(['globex/app', 'globex/lib']));
      await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201);
      mount = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'globex/app', path: '/Engineering/app' }).expect(201)).body as Json;
      expect(mount).toMatchObject({ repo: 'globex/app', status: 'connected' });
    });

    it("gives a task run the cloud's git proxy and a token for its branch, which git accepts", async () => {
      for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
      const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
      const engineering = teams.find((team) => team.name === 'Engineering')!;
      const task = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: engineering.id, title: 'Fix the login page' }).expect(201)).body as Json;
      const runId = (await alex.agent.post(`/v1/tasks/${task.id}/runs?workspaceId=${ws}`).send({ agent: 'opencode' }).expect(201)).body.id as string;
      // The runner reads the run's context first: the repo's branch, with Otterflo's own git token.
      const context = (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
      expect(context.repos).toEqual([expect.objectContaining({ mountId: mount.id, repo: 'globex/app', branch: expect.stringMatching(/^otterflo\//), gitToken: expect.stringMatching(/^ofg_/) })]);
      const upstream = await fetch(`${t.url}/internal/runs/${runId}/github/upstream`, {
        method: 'POST',
        headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ mountId: mount.id }),
      });
      const given = (await upstream.json()) as Json;
      expect(upstream.status, JSON.stringify(given)).toBe(200);
      expect(given).toMatchObject({ repo: 'globex/app', upstreamUrl: expect.stringMatching(/^http:\/\/git\.otterflo\.test:4401\/.+\/globex\/app\.git$/), authorization: expect.stringMatching(/^Bearer ofcg_/) });
      // git's first request through the git proxy: the refs, main among them.
      const refs = await fetch(`${given.upstreamUrl}/info/refs?service=git-upload-pack`, { headers: { authorization: given.authorization, 'git-protocol': 'version=1' } });
      expect(refs.status).toBe(200);
      expect(await refs.text()).toContain('refs/heads/main');
      // Without the token, nothing.
      expect((await fetch(`${given.upstreamUrl}/info/refs?service=git-upload-pack`)).status).toBe(401);
    });
  });
  describe('billing (stream B2)', () => {
    it("reads the linked account's plan as { id, name, features }, gating nothing on a self-hosted server", async () => {
      const view = (await alex.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body as Json;
      expect(view).toMatchObject({ plan: { id: expect.any(String), name: expect.any(String), features: expect.any(Array) }, status: null, gated: false });
      expect(view.manageUrl).toBe(`${CLOUD_WEB}/account/billing`);
    });

    it('reports editors as seat records on the server key, by a tag only this server knows, and the cloud counts a batch sent twice once', async () => {
      const { SeatReporter } = await import('../../src/seats/services/seat-reporter.service.js');
      // Alex started runs here today (the GitHub task run): that day is the one waiting.
      await t.db.query(`UPDATE editor_days SET sent_at = now() WHERE sent_at IS NULL`);
      await t.db.query(
        `INSERT INTO editor_days (workspace_id, user_id, day) VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date)
         ON CONFLICT (workspace_id, user_id, day) DO UPDATE SET sent_at = NULL`,
        [ws, alex.userId],
      );
      const reporter = t.app.get(SeatReporter);
      expect(await reporter.flush()).toEqual({ sent: 1, duplicates: 0, refused: 0 });
      // The answer lost on the way: sent again, stored once.
      await t.db.query(`UPDATE editor_days SET sent_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [ws, alex.userId]);
      expect(await reporter.flush()).toEqual({ sent: 1, duplicates: 1, refused: 0 });
      const tag = (await t.db.query(`SELECT tag FROM seat_tags WHERE user_id = $1`, [alex.userId])).rows[0].tag as string;
      expect(tag).toMatch(/^server-person:[A-Za-z0-9_-]{32}$/);
    });
  });

  describe("Otterflo's sandbox time", () => {
    it("reports the runners' minutes on the server's key, and the cloud counts a batch sent twice once", async () => {
      const { SandboxTimeService } = await import('../../src/sandbox-time/services/sandbox-time.service.js');
      const { SandboxTimeReporter } = await import('../../src/sandbox-time/services/sandbox-time-reporter.service.js');
      process.env.SANDBOX_TIME = 'on';
      try {
        await t.db.query(`UPDATE sandbox_usage_records SET sent_at = now() WHERE sent_at IS NULL`);
        const minute = Math.floor(Date.now() / 60_000) - 1;
        const ref = `csbx_${randomBytes(4).toString('hex')}:${minute}`;
        const recorded = await t.app.get(SandboxTimeService).record({
          records: [{ ref, workspaceId: ws, kind: 'run', size: { vcpus: 2, memoryMb: 2048 }, provider: 'e2b', region: 'us-east-1', seconds: 60, at: new Date(minute * 60_000).toISOString() }],
        } as never);
        expect(recorded).toEqual({ accepted: 3, duplicates: 0 });
        const reporter = t.app.get(SandboxTimeReporter);
        expect(await reporter.flush()).toEqual({ sent: 3, duplicates: 0, refused: 0 });
        // The answer lost on the way: sent again, stored once.
        await t.db.query(`UPDATE sandbox_usage_records SET sent_at = NULL WHERE ref = $1`, [ref]);
        expect(await reporter.flush()).toEqual({ sent: 3, duplicates: 3, refused: 0 });
        expect((await t.db.query(`SELECT count(*)::int AS n FROM sandbox_usage_records WHERE ref = $1 AND sent_at IS NULL`, [ref])).rows[0].n).toBe(0);
      } finally {
        delete process.env.SANDBOX_TIME;
      }
    });
  });
});
