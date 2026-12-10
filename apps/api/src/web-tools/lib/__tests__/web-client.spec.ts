import { describe, expect, it } from 'vitest';
import { CloudClient } from '../../../cloud/lib/cloud-client.js';
import type { CloudTransport, TransportRequest } from '../../../cloud/lib/cloud-transport.js';
import { FakeCloud } from '../../../cloud/lib/fake-cloud.js';
import { FAKE_HUGE_CHARS, FAKE_PRIVATE_ADDRESS, FakeCloudWeb, fakeWebResolve } from '../fake-cloud-web.js';
import { cloudWebBackend, ownWebBackend } from '../web-client.js';
import { FETCH_MAX_CHARS, WebServiceError } from '../web-wire.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WORKSPACE = '5d1c7b8a-2e3f-4a5b-8c9d-0e1f2a3b4c5d';
const TOKEN = 'own-web-service-token-0123456789';

describe("a server's own web service", () => {
  it('posts to <url>/search and <url>/fetch with its token and the workspace, and answers the body', async () => {
    const seen: TransportRequest[] = [];
    const transport: CloudTransport = async (request) => {
      seen.push(request);
      return { status: 200, headers: {}, text: JSON.stringify({ results: [] }) };
    };
    const web = ownWebBackend({ baseUrl: 'https://web.acme.example/v1/', token: TOKEN, transport });
    expect(web.kind).toBe('own');
    expect(await web.search({ query: 'acme', limit: 5 }, { workspaceId: WORKSPACE })).toEqual({ results: [] });
    await web.fetch({ url: 'https://acme.example/', format: 'text', maxChars: FETCH_MAX_CHARS }, { workspaceId: WORKSPACE });
    expect(seen.map((request) => [request.method, request.url, request.timeoutMs])).toEqual([
      ['POST', 'https://web.acme.example/v1/search', 20_000],
      ['POST', 'https://web.acme.example/v1/fetch', 45_000],
    ]);
    expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'otterflo-workspace': WORKSPACE });
    expect(JSON.parse(String(seen[1]!.body))).toEqual({ url: 'https://acme.example/', format: 'text', maxChars: FETCH_MAX_CHARS });
  });

  it("turns its refusals into the wire's codes, and a service that can't be reached into `unreachable`", async () => {
    const answering =
      (status: number, body: unknown): CloudTransport =>
      async () => ({ status, headers: {}, text: typeof body === 'string' ? body : JSON.stringify(body) });
    const call = (transport: CloudTransport) => ownWebBackend({ baseUrl: 'https://web.acme.example', token: TOKEN, transport }).fetch({ url: 'https://acme.example/', format: 'markdown', maxChars: 1000 }, { workspaceId: WORKSPACE });
    await expect(call(answering(422, { error: { code: 'fetch_failed', message: 'No.', details: { reason: 'blocked' } } }))).rejects.toMatchObject({ status: 422, code: 'fetch_failed', details: { reason: 'blocked' } });
    await expect(call(answering(401, 'Unauthorized'))).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    await expect(call(answering(429, ''))).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(call(answering(502, '<html>bad gateway</html>'))).rejects.toMatchObject({ code: 'unavailable' });
    await expect(
      call(async () => {
        throw new Error('ECONNREFUSED');
      }),
    ).rejects.toMatchObject({ status: 0, code: 'unreachable' });
  });
});

describe("Otterflo Cloud's web service, on the fake cloud", () => {
  /** A linked server's client, its workspace registered as the server does on first use. */
  function linked(options: { services?: Array<'plugins' | 'models' | 'github' | 'storage'> } = {}) {
    const fake = new FakeCloud();
    const web = new FakeCloudWeb(fake, { results: { 'acme pricing': [{ title: 'Acme pricing', url: 'https://acme.example/pricing', snippet: 'Plans for teams.' }] }, pages: { 'https://acme.example/pricing': { title: 'Pricing · Acme', markdown: '# Pricing\n\n**Team**: $12' } } });
    web.attach();
    const { key, instance } = fake.issueKey(options.services ? { services: options.services } : {});
    const client: CloudClient = new CloudClient({
      baseUrl: 'https://cloud.otterflo.example',
      transport: fake.transport,
      version: '2026.12.0',
      credentials: async () => ({ authorization: `Bearer ${key}`, serverId: SERVER }),
      ensureWorkspace: async (workspaceId) => {
        await client.request({ method: 'PUT', path: `/v1/instance/workspaces/${workspaceId}`, body: { name: 'Acme Studio', slug: 'acme-studio' } });
      },
    });
    return { fake, web, instance, backend: cloudWebBackend(client) };
  }

  it("searches and reads pages under the cloud's base, as a workspace route", async () => {
    const { backend, web, fake } = linked();
    expect(backend.kind).toBe('cloud');
    expect(await backend.search({ query: 'acme pricing', limit: 3 }, { workspaceId: WORKSPACE })).toEqual({ results: [{ title: 'Acme pricing', url: 'https://acme.example/pricing', snippet: 'Plans for teams.' }], cached: false });
    expect(await backend.fetch({ url: 'https://acme.example/pricing', format: 'text', maxChars: 1000 }, { workspaceId: WORKSPACE })).toMatchObject({ finalUrl: 'https://acme.example/pricing', title: 'Pricing · Acme', content: 'Pricing\n\nTeam: $12', truncated: false });
    // Made-up results for any other query.
    expect(((await backend.search({ query: 'launch videos', limit: 2 }, { workspaceId: WORKSPACE })) as { results: unknown[] }).results).toHaveLength(2);
    expect(web.calls.map((call) => [call.tool, call.workspaceId, call.status])).toEqual([
      ['search', WORKSPACE, 200],
      ['fetch', WORKSPACE, 200],
      ['search', WORKSPACE, 200],
    ]);
    expect(fake.requests.filter((request) => request.path.startsWith('/v1/web/')).every((request) => request.server === SERVER && request.workspaceId === WORKSPACE)).toBe(true);
  });

  it('plays the ways a page can go wrong', async () => {
    const { backend } = linked();
    const fetchOf = (url: string) => backend.fetch({ url, format: 'markdown', maxChars: FETCH_MAX_CHARS }, { workspaceId: WORKSPACE });
    await expect(fetchOf('https://blocked.acme.example/')).rejects.toMatchObject({ status: 422, code: 'fetch_failed', details: { reason: 'blocked' } });
    await expect(fetchOf('https://missing.acme.example/')).rejects.toMatchObject({ details: { reason: 'not_found' } });
    await expect(fetchOf('https://slow.acme.example/')).rejects.toMatchObject({ details: { reason: 'timeout' } });
    await expect(fetchOf('http://10.0.0.7/')).rejects.toMatchObject({ status: 400, code: 'private_address' });
    expect(await fetchOf('https://redirect.acme.example/')).toMatchObject({ finalUrl: `http://${FAKE_PRIVATE_ADDRESS}/admin` });
    const huge = (await fetchOf('https://huge.acme.example/')) as { content: string; truncated: boolean };
    expect([huge.content.length, huge.truncated, FAKE_HUGE_CHARS > FETCH_MAX_CHARS]).toEqual([FETCH_MAX_CHARS, true, true]);
    await expect(backend.search({ query: 'unavailable', limit: 1 }, { workspaceId: WORKSPACE })).rejects.toMatchObject({ status: 503, code: 'unavailable' });
  });

  it('refuses a key without `models`, and a used-up allowance', async () => {
    const off = linked({ services: ['plugins', 'storage'] });
    await expect(off.backend.search({ query: 'acme', limit: 1 }, { workspaceId: WORKSPACE })).rejects.toMatchObject({ status: 403, code: 'service_off' });
    const spent = linked();
    spent.instance.services.models.state = 'plan_limit';
    const error = await spent.backend.search({ query: 'acme', limit: 1 }, { workspaceId: WORKSPACE }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebServiceError);
    expect(error).toMatchObject({ status: 403, code: 'plan_limit', details: { service: 'models', scope: 'payer', mode: 'alpha' } });
  });

  it('resolves the fake names offline: *.example public, private.acme.example private, the rest for real', async () => {
    const real = async (host: string) => [`real:${host}`];
    const resolve = fakeWebResolve(real);
    expect(await resolve('www.acme.example')).toEqual(['93.184.215.14']);
    expect(await resolve('private.acme.example')).toEqual([FAKE_PRIVATE_ADDRESS]);
    expect(await resolve('otterflo.com')).toEqual(['real:otterflo.com']);
  });
});
