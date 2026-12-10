import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FetchError, type FetchPolicy, LOOKUP_USER_AGENT, SafeFetcher } from '../safe-fetch.js';

// A public address (the example.com network's): the tests never connect to it, they dial a local server.
const PUBLIC = '93.184.215.10';

describe('SafeFetcher', () => {
  let server: Server;
  let port = 0;
  const seen: Array<{ host: string; path: string; headers: Record<string, unknown> }> = [];
  const resolved: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const host = req.headers.host ?? '';
      const path = req.url ?? '/';
      seen.push({ host, path, headers: req.headers });
      if (path === '/page') return void res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=b' }).end('<title>Hello</title>');
      if (path === '/big') return void res.writeHead(200, { 'content-type': 'text/html' }).end('x'.repeat(5_000));
      if (path === '/big.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(5_000));
      if (path === '/bomb') return void res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(1_000_000)));
      if (path === '/json') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      if (path === '/slow') return void setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('late'), 1_000);
      if (path === '/private') return void res.writeHead(301, { location: 'http://10.1.2.3/' }).end();
      if (path === '/named') return void res.writeHead(302, { location: 'http://inside.example/' }).end();
      if (path === '/metadata') return void res.writeHead(307, { location: 'http://[fd00:ec2::254]/latest' }).end();
      if (path === '/ftp') return void res.writeHead(302, { location: 'ftp://site.example/' }).end();
      if (path === '/port') return void res.writeHead(302, { location: 'http://site.example:2375/' }).end();
      if (path.startsWith('/hop')) return void res.writeHead(302, { location: `/hop${Number(path.slice(4) || 0) + 1}` }).end();
      if (path === '/next') return void res.writeHead(302, { location: '/page' }).end();
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const policy = (overrides: Partial<FetchPolicy> = {}): FetchPolicy => ({
    resolve: async (host) => {
      resolved.push(host);
      const names: Record<string, string[]> = {
        'site.example': [PUBLIC],
        'inside.example': ['192.168.0.9'],
        'both.example': [PUBLIC, '::1'],
        'localhost': ['127.0.0.1'],
      };
      if (host === 'hang.example') return new Promise<string[]>(() => undefined);
      if (!names[host]) throw new Error('ENOTFOUND');
      return names[host]!;
    },
    dial: (address, dialPort) => (address === PUBLIC && dialPort === 80 ? { host: '127.0.0.1', port } : null),
    timeoutMs: 300,
    maxBytes: 1_000,
    maxManifestBytes: 500,
    maxRedirects: 3,
    userAgent: LOOKUP_USER_AGENT,
    ...overrides,
  });

  const refusal = async (url: string, kind: 'html' | 'image' | 'manifest' = 'html', fetcher = new SafeFetcher(policy())) => {
    const error = await fetcher.fetch(url, kind).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error, url).toBeInstanceOf(FetchError);
    return error as FetchError;
  };

  it('fetches a page from the address it checked, naming Otterflo and sending no cookies', async () => {
    const fetched = await new SafeFetcher(policy()).fetch('http://site.example/next', 'html');
    expect(fetched).toMatchObject({ url: 'http://site.example/page', status: 200, mediaType: 'text/html', truncated: false });
    expect(fetched.body.toString()).toBe('<title>Hello</title>');
    const last = seen.at(-1)!;
    expect(last.host).toBe('site.example');
    expect(String(last.headers['user-agent'])).toContain('OtterfloBot');
    expect(last.headers.cookie).toBeUndefined();
  });

  it('resolves each host once per hop, so the name can’t change between the check and the connection', async () => {
    resolved.length = 0;
    await new SafeFetcher(policy()).fetch('http://site.example/page', 'html');
    expect(resolved).toEqual(['site.example']);
  });

  it('refuses private, loopback, link-local and metadata addresses, directly or through names and redirects', async () => {
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://0x7f.1/', 'http://2130706433/', 'http://localhost/', 'http://inside.example/', 'http://both.example/']) {
      expect((await refusal(url)).code, url).toBe('private_address');
    }
    for (const path of ['/private', '/named', '/metadata']) expect((await refusal(`http://site.example${path}`)).code, path).toBe('private_address');
    expect(seen.some((hit) => hit.host === '10.1.2.3' || hit.host === 'inside.example')).toBe(false);
  });

  it('refuses other schemes, ports and credentials, at the start and at redirects', async () => {
    expect((await refusal('ftp://site.example/')).code).toBe('refused');
    expect((await refusal('file:///etc/passwd')).code).toBe('refused');
    expect((await refusal('http://site.example:8080/')).code).toBe('refused');
    expect((await refusal('http://user:secret@site.example/')).code).toBe('refused');
    expect((await refusal('http://site.example/ftp')).code).toBe('refused');
    expect((await refusal('http://site.example/port')).code).toBe('refused');
  });

  it('caps redirects, time and size, and takes only the types asked for', async () => {
    expect((await refusal('http://site.example/hop')).code).toBe('too_many_redirects');
    expect((await refusal('http://site.example/slow')).code).toBe('timeout');
    expect((await refusal('http://site.example/json')).code).toBe('not_html');
    expect((await refusal('http://site.example/page', 'image')).code).toBe('refused');
    expect((await refusal('http://site.example/big.png', 'image')).code).toBe('too_large');
    expect((await refusal('http://site.example/nothing')).code).toBe('http_error');
    expect((await refusal('http://nowhere.example/')).code).toBe('unreachable');
    // A name that never resolves, and a lookup's own deadline, end in time too.
    const started = Date.now();
    expect((await refusal('http://hang.example/')).code).toBe('timeout');
    const fetcher = new SafeFetcher(policy({ timeoutMs: 5_000 }));
    expect(await fetcher.fetch('http://site.example/slow', 'html', Date.now() + 100).then(() => null, (error: FetchError) => error.code)).toBe('timeout');
    expect(await fetcher.fetch('http://site.example/page', 'html', Date.now() - 1).then(() => null, (error: FetchError) => error.code)).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(1_500);
    const big = await new SafeFetcher(policy()).fetch('http://site.example/big', 'html');
    expect(big).toMatchObject({ truncated: true });
    expect(big.body.length).toBe(1_000);
    // Decompressed bytes count: a gzip bomb is cut at the cap.
    const bomb = await new SafeFetcher(policy()).fetch('http://site.example/bomb', 'html');
    expect(bomb.body.length).toBe(1_000);
  });
});
