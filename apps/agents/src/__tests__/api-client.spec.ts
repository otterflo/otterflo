import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from '../api-client.js';

const servers: Server[] = [];

/** A product API that answers 503 (restarting) a number of times, then the context. */
async function restartingApi(failures: number) {
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    if (calls <= failures) return void res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Restarting' } }));
    if (req.url?.endsWith('/storage-token')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ token: 't', expiresAt: 'x' }));
    if (req.url?.includes('gone')) return void res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Run not found.' } }));
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ run: { id: 'r' } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls: () => calls };
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the API client', () => {
  it('tries a context and a storage token again while the API restarts', async () => {
    const api = await restartingApi(2);
    const client = new ApiClient(api.url, 'token', 10_000);
    expect(await client.context('r')).toEqual({ run: { id: 'r' } });
    expect(api.calls()).toBe(3);
    const tokens = await restartingApi(1);
    expect(await new ApiClient(tokens.url, 'token', 10_000).storageToken('r')).toEqual({ token: 't', expiresAt: 'x' });
  });

  it('gives up once the time is up, and at once for an answer that will not change', async () => {
    const down = await restartingApi(1_000);
    const started = Date.now();
    await expect(new ApiClient(down.url, 'token', 1_200).context('r')).rejects.toMatchObject({ status: 503 });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(down.calls()).toBeGreaterThan(1);

    const gone = await restartingApi(0);
    await expect(new ApiClient(gone.url, 'token', 10_000).context('gone/r')).rejects.toBeInstanceOf(ApiError);
    expect(gone.calls()).toBe(1);
  });

  it('keeps trying about a minute by default, as an API restart takes', () => {
    expect((new ApiClient('http://api', 'token') as unknown as { retryMs: number }).retryMs).toBe(60_000);
  });
});
