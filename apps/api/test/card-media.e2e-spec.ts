// Images on write cards (contracts/plugins.md, "Images on a card", W125), with the fake Otterflo Cloud
// and a local server standing in for the sites images come from: no request leaves the test. A
// post's image linked from another site is fetched by the API for the people who see the card, so
// the web app's Content-Security-Policy stays strict.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
// A write card holds its call for 3 seconds here, then waits in the Inbox, still pending.
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '3';

const KEY = 'ofck_test_media_0001abcd';
const ADMIN_EMAIL = serverAdminEmail();
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };
type Json = Record<string, any>;

/** An invented public address: the fetcher's checks pass it, and only it reaches the local server. */
const SITE_ADDRESS = '203.0.113.20';
const DNS: Record<string, string[]> = {
  'images.acme.example': [SITE_ADDRESS],
  'internal.acme.example': ['10.0.0.5'],
};
const IMAGES = 'http://images.acme.example';

/** A 1×1 PNG. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

/** The sites the card's images come from: what each path answers, and what each request sent. */
class Sites {
  private server: Server | null = null;
  readonly requests: Array<{ path: string; headers: IncomingHttpHeaders }> = [];

  get port(): number {
    return (this.server!.address() as AddressInfo).port;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      this.requests.push({ path: req.url ?? '', headers: req.headers });
      const send = (status: number, type: string, body: Buffer | string, extra: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': type, ...extra });
        res.end(body);
      };
      switch (req.url) {
        case '/launch.png':
          return send(200, 'image/png', PNG);
        case '/team.png':
          // A JPEG served as a PNG: what it is goes by its bytes.
          return send(200, 'image/png', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]));
        case '/logo.svg':
          return send(200, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        case '/page.png':
          return send(200, 'text/html', '<html><body>Not an image</body></html>');
        case '/fake.png':
          // Says it is a PNG, holds HTML.
          return send(200, 'image/png', '<html><script>alert(1)</script></html>');
        case '/big.png':
          return send(200, 'image/png', Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]));
        case '/to-private.png':
          return send(302, 'text/plain', '', { location: 'http://internal.acme.example/secret.png' });
        default:
          return send(404, 'text/plain', 'Not found');
      }
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  hits(path: string): number {
    return this.requests.filter((request) => request.path === path).length;
  }
}

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('images on write cards, fetched by Otterflo (e2e)', () => {
  const sites = new Sites();
  let t: TestApp;
  let ws: string;
  /** Owner. */
  let alex: Person;
  /** Member: the chat and its runs are his, so its cards wait for him. */
  let sam: Person;
  /** Member the chat is shared with, to view. */
  let riley: Person;
  /** Admin who doesn't read the chat: sees that its runs exist, not what they say. */
  let dana: Person;
  /** Member the chat isn't shared with. */
  let jordan: Person;
  let chatId: string;
  /** The launch post's card, and another card's. */
  let card: Json;
  let other: Json;
  const clients: Client[] = [];
  const held: Array<Promise<unknown>> = [];

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const key = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string;
    return { ...person, key };
  };
  const emit = (runId: string, type: string, body: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(body));
  const contextOf = async (runId: string): Promise<Json> =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  /** A post with these images, from a new run in Sam's chat: its card, pending. */
  const post = async (text: string, urls: string[]): Promise<Json> => {
    const runId = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: text, agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { mcp } = await contextOf(runId);
    await emit(runId, 'run.started', {});
    await eventually(async () => ((await sam.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'running' ? true : undefined));
    const client = new Client({ name: 'otterflo-agent', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/internal/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }));
    held.push(
      client.callTool({
        name: 'run_plugin_api',
        arguments: { api: 'linkedin.create_post', plugin: 'Acme', input: { text, media: urls.map((url) => ({ url, alt: url.split('/').pop() })) } },
      }),
    );
    const found = await eventually(async () => ((await sam.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[]).find((one) => one.runId === runId));
    // The card's run goes on once the call's hold ends; the card waits, pending.
    await held.at(-1);
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Asked to post.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await sam.agent.get(`/v1/runs/${runId}`).expect(200)).body.status === 'finished' ? true : undefined));
    return found;
  };
  const media = (person: Person, approvalId: string, url: string) =>
    fetch(`${t.url}/v1/approvals/${approvalId}/media?url=${encodeURIComponent(url)}`, { headers: { authorization: `Bearer ${person.key}` } });
  const refusal = async (person: Person, approvalId: string, url: string) => {
    const res = await media(person, approvalId, url);
    return { status: res.status, body: (await res.json()) as Json };
  };

  beforeAll(async () => {
    await sites.start();
    const { CARD_MEDIA_FETCH_POLICY, CARD_MEDIA_USER_AGENT, MAX_IMAGE_BYTES } = await import('../src/plugins/lib/card-media.js');
    t = await startTestApp({
      env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL },
      overrides: [
        {
          provide: CARD_MEDIA_FETCH_POLICY,
          useValue: {
            resolve: async (host: string) => {
              const found = DNS[host];
              if (!found) throw new Error(`ENOTFOUND ${host}`);
              return found;
            },
            // Only the invented public address on port 80 reaches the local server: anything that got
            // past the checks would fail to connect, so a refusal can't pass by accident.
            dial: (address: string, port: number) => (address === SITE_ADDRESS && port === 80 ? { host: '127.0.0.1', port: sites.port } : null),
            timeoutMs: 2_000,
            maxBytes: MAX_IMAGE_BYTES,
            maxManifestBytes: 256 * 1024,
            maxRedirects: 3,
            userAgent: CARD_MEDIA_USER_AGENT,
          },
        },
      ],
    });
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = { ...owner, key: (await owner.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key };
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    riley = await join(await t.signUp('Riley Hayes'), 'member');
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    jordan = await join(await t.signUp('Jordan Bailey'), 'member');
    const general = ((await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!;

    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Morgan Reed', ADMIN_EMAIL), KEY, { models: false });
    const flow = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send({ provider: 'linkedin', owner: 'workspace', usedBy: [{ teamId: general.id }] }).expect(201))
      .body as Json;
    const tab = await t.browser().get(`${path(flow.url)}?account=Acme`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);

    chatId = (await sam.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Launch posts' }).expect(201)).body.id;
    await sam.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: riley.userId, access: 'view' }] }).expect(200);

    card = await post('We launched today.', [
      `${IMAGES}/launch.png`,
      `${IMAGES}/team.png`,
      `${IMAGES}/logo.svg`,
      `${IMAGES}/page.png`,
      `${IMAGES}/fake.png`,
      `${IMAGES}/big.png`,
      `${IMAGES}/to-private.png`,
      'http://internal.acme.example/secret.png',
      'https://images.acme.example:8443/launch.png',
    ]);
    other = await post('Our team, this week.', [`${IMAGES}/other.png`]);
  });

  afterAll(async () => {
    await Promise.allSettled(held);
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
    await sites.stop();
  });

  it('serves an image in the card to the person it waits for, checked by its bytes, kept a few minutes, sending the site nothing of theirs', async () => {
    expect(card.plugin.preview.media[0]).toMatchObject({ kind: 'image', url: `${IMAGES}/launch.png` });
    const res = await media(sam, card.id, `${IMAGES}/launch.png`);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=300');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    // The site got no cookie, no credentials and nothing that names the person.
    const sent = sites.requests.find((request) => request.path === '/launch.png')!.headers;
    expect(sent.cookie).toBeUndefined();
    expect(sent.authorization).toBeUndefined();
    expect(sent['user-agent']).toContain('card preview');
    // Kept: drawn again, it isn't fetched again.
    expect((await media(sam, card.id, `${IMAGES}/launch.png`)).status).toBe(200);
    expect(sites.hits('/launch.png')).toBe(1);
    // What it is goes by its bytes, not by what the site says.
    const jpeg = await media(sam, card.id, `${IMAGES}/team.png`);
    expect(jpeg.status).toBe(200);
    expect(jpeg.headers.get('content-type')).toBe('image/jpeg');
  });

  it('serves it to a reader of the chat the card is shown to, and to nobody who can’t see the card', async () => {
    expect((await media(riley, card.id, `${IMAGES}/launch.png`)).status).toBe(200);
    // Dana is an admin who doesn't read the chat, Jordan a member it isn't shared with.
    for (const person of [dana, jordan]) {
      expect(await refusal(person, card.id, `${IMAGES}/launch.png`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } });
    }
  });

  it('serves only the images in that card: never another card’s, nor any other address', async () => {
    const before = sites.requests.length;
    expect(other.plugin.preview.media[0]).toMatchObject({ url: `${IMAGES}/other.png` });
    expect((await refusal(sam, card.id, `${IMAGES}/other.png`)).status).toBe(404);
    expect((await refusal(sam, card.id, `${IMAGES}/anything.png`)).status).toBe(404);
    expect((await refusal(sam, card.id, 'http://169.254.169.254/latest/meta-data/')).status).toBe(404);
    expect((await refusal(sam, '00000000-0000-4000-8000-000000000000', `${IMAGES}/launch.png`)).status).toBe(404);
    expect((await fetch(`${t.url}/v1/approvals/${card.id}/media`, { headers: { authorization: `Bearer ${sam.key}` } })).status).toBe(404);
    // None of them reached a site.
    expect(sites.requests.length).toBe(before);
  });

  it('refuses a private address, a redirect to one, another port, anything that isn’t a PNG, JPEG, GIF or WebP, and an image too big', async () => {
    const reason = async (url: string) => {
      const { status, body } = await refusal(sam, card.id, url);
      expect(status, url).toBe(400);
      return body.error.reason as string;
    };
    expect(await reason('http://internal.acme.example/secret.png')).toBe('private_address');
    expect(await reason(`${IMAGES}/to-private.png`)).toBe('private_address');
    expect(await reason('https://images.acme.example:8443/launch.png')).toBe('refused');
    expect(await reason(`${IMAGES}/logo.svg`)).toBe('not_image');
    expect(await reason(`${IMAGES}/page.png`)).toBe('not_image');
    expect(await reason(`${IMAGES}/fake.png`)).toBe('not_image');
    expect(await reason(`${IMAGES}/big.png`)).toBe('too_large');
    // The redirect's target was never asked for.
    expect(sites.hits('/secret.png')).toBe(0);
  });

  it('stops once the card is answered', async () => {
    await sam.agent.post(`/v1/approvals/${other.id}`).send({ decision: 'deny' }).expect(200);
    await eventually(async () => ((await refusal(sam, other.id, `${IMAGES}/other.png`)).status === 404 ? true : undefined));
  });
});
