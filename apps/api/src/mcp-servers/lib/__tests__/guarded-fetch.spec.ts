import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddressRefusedError, addressProblem, guardedFetch } from '../guarded-fetch.js';

describe('custom plugins: addresses', () => {
  const refused = (url: string) => addressProblem(url, false)?.kind ?? null;

  it('refuses private, loopback, link-local and internal addresses', () => {
    for (const url of [
      'https://127.0.0.1/mcp',
      'https://10.0.0.5/mcp',
      'https://192.168.1.10/mcp',
      'https://172.16.0.1/mcp',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/mcp',
      'https://[fd00::1]/mcp',
      'https://[::ffff:127.0.0.1]/mcp',
      'https://100.64.0.1/mcp',
      'https://0.0.0.0/mcp',
    ]) {
      expect(refused(url), url).toBe('private_address');
    }
    for (const url of ['https://localhost/mcp', 'https://LOCALHOST./mcp', 'https://printer.local/mcp', 'https://db/mcp', 'https://api.internal/mcp', 'https://router.home.arpa/mcp']) {
      expect(refused(url), url).toBe('internal_name');
    }
  });

  it('wants https, no credentials, and a web address', () => {
    expect(refused('http://mcp.acme.example/mcp')).toBe('scheme');
    expect(refused('ftp://mcp.acme.example/mcp')).toBe('scheme');
    expect(refused('file:///etc/passwd')).toBe('scheme');
    expect(refused('https://sam:secret@mcp.acme.example/mcp')).toBe('credentials');
    expect(refused('not a url')).toBe('invalid');
    expect(refused('https://mcp.acme.example/mcp')).toBeNull();
    expect(refused('https://mcp.acme.example:8443/mcp')).toBeNull();
  });

  it('lets private addresses and http through when the server allows them', () => {
    expect(addressProblem('http://localhost:3000/mcp', true)).toBeNull();
    expect(addressProblem('http://10.0.0.5/mcp', true)).toBeNull();
    expect(addressProblem('ftp://10.0.0.5/mcp', true)?.kind).toBe('scheme');
  });
});

describe('custom plugins: the guarded fetch', () => {
  let server: http.Server;
  let base: string;
  const seen: string[] = [];

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/here' });
        return response.end();
      }
      if (request.url === '/away') {
        response.writeHead(302, { location: 'ftp://elsewhere.example/' });
        return response.end();
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ path: request.url }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('never connects to a private address, written as one or behind a name', async () => {
    const strict = guardedFetch({ allowPrivate: false, resolve: async () => ['10.1.2.3'] });
    await expect(strict(`${base}/x`)).rejects.toBeInstanceOf(AddressRefusedError);
    await expect(strict('https://127.0.0.1/x')).rejects.toMatchObject({ kind: 'private_address' });
    // A public-looking name that resolves somewhere private: refused as the connection is made.
    await expect(strict('https://mcp.acme.example/x')).rejects.toMatchObject({ kind: 'private_address' });
    // A name that resolves to a public and a private address: refused too.
    const mixed = guardedFetch({ allowPrivate: false, resolve: async () => ['93.184.216.34', '127.0.0.1'] });
    await expect(mixed('https://mcp.acme.example/x')).rejects.toMatchObject({ kind: 'private_address' });
    const missing = guardedFetch({ allowPrivate: false, resolve: async () => [] });
    await expect(missing('https://mcp.acme.example/x')).rejects.toMatchObject({ kind: 'not_found' });
    expect(seen).toEqual([]);
  });

  it('reads a server it may reach, follows a GET’s redirect, and answers a POST’s as it came', async () => {
    const open = guardedFetch({ allowPrivate: true });
    const response = await open(`${base}/hello`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/hello' });
    expect(await (await open(`${base}/moved`)).json()).toEqual({ path: '/here' });
    expect((await open(`${base}/moved`, { method: 'POST', body: '' })).status).toBe(302);
    // Every hop is checked: a redirect to another scheme is refused.
    await expect(open(`${base}/away`)).rejects.toMatchObject({ kind: 'scheme' });
  });

  it('cuts off an answer past its size', async () => {
    const small = guardedFetch({ allowPrivate: true, maxBytes: 4 });
    await expect((await small(`${base}/long-enough`)).text()).rejects.toThrow();
  });
});
