import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ModelHttpError, postStream } from '../model-http.js';

describe('an answer’s HTTP call', () => {
  let server: http.Server;
  let base: string;
  let closed = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      req.resume();
      res.on('close', () => closed++);
      if (req.url === '/slow') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: one\n\n');
        return; // never ends: the caller aborts
      }
      if (req.url === '/never') return; // reads the call and never answers: the caller gives up
      if (req.url === '/refused') {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"bad key"}}');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: one\n\n');
      res.end('data: two\n\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('streams the answer as it comes, with its headers', async () => {
    const response = await postStream(`${base}/ok`, {}, '{}', { signal: new AbortController().signal, allowPrivate: true });
    let text = '';
    for await (const chunk of response.chunks) text += chunk;
    expect(response.status).toBe(200);
    expect(response.headers?.['content-type']).toBe('text/event-stream');
    expect(text).toBe('data: one\n\ndata: two\n\n');
  });

  it('counts a call canceled after its connection was made as sent', async () => {
    const controller = new AbortController();
    const calling = postStream(`${base}/never`, {}, '{}', { signal: controller.signal, allowPrivate: true });
    setTimeout(() => controller.abort(), 150);
    await expect(calling).rejects.toMatchObject({ code: 'aborted', sent: true });
  });

  describe('before the connection is made', () => {
    // A server that takes the TCP connection and never answers TLS's handshake: the call never reaches it.
    let silent: net.Server;
    let address: string;
    const sockets: net.Socket[] = [];
    beforeAll(async () => {
      silent = net.createServer((socket) => void sockets.push(socket));
      await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
      address = `https://127.0.0.1:${(silent.address() as AddressInfo).port}/v1/messages`;
    });
    afterAll(() => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => silent.close(() => resolve()));
    });

    it('counts a call canceled then as not sent', async () => {
      const controller = new AbortController();
      const calling = postStream(address, {}, '{}', { signal: controller.signal, allowPrivate: true });
      setTimeout(() => controller.abort(), 150);
      await expect(calling).rejects.toMatchObject({ code: 'aborted', sent: false });
    });

    it('and one that timed out then', async () => {
      await expect(postStream(address, {}, '{}', { signal: new AbortController().signal, allowPrivate: true, headersTimeoutMs: 150 })).rejects.toMatchObject({
        code: 'timeout',
        sent: false,
      });
    });
  });

  it('reads a refusal’s body', async () => {
    const response = await postStream(`${base}/refused`, {}, '{}', { signal: new AbortController().signal, allowPrivate: true });
    expect(response.status).toBe(401);
    expect(await response.text()).toContain('bad key');
  });

  it('closes the connection when the caller cancels', async () => {
    const controller = new AbortController();
    const response = await postStream(`${base}/slow`, {}, '{}', { signal: controller.signal, allowPrivate: true });
    const before = closed;
    const reading = (async () => {
      for await (const _chunk of response.chunks) controller.abort();
    })();
    await expect(reading).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toBeGreaterThan(before);
  });

  it('refuses private addresses when private endpoints are off, before connecting', async () => {
    const error = await postStream(`${base}/ok`, {}, '{}', { signal: new AbortController().signal, allowPrivate: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelHttpError);
    expect(error).toMatchObject({ code: 'private_address', sent: false });
    const named = await postStream(`http://localhost:${new URL(base).port}/ok`, {}, '{}', { signal: new AbortController().signal, allowPrivate: false }).catch((e: unknown) => e);
    expect(named).toMatchObject({ code: 'private_address', sent: false });
  });

  it('refuses a canceled call before it goes out', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(postStream(`${base}/ok`, {}, '{}', { signal: controller.signal, allowPrivate: true })).rejects.toMatchObject({ code: 'aborted', sent: false });
  });
});
