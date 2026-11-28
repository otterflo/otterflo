import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { deriveKey, mintCallToken } from '../auth.js';
import { DrawError, type Drawer, type RenderResult, TooManyPages } from '../drawer.js';
import type { RenderRequest } from '../request.js';
import { createRenderServer, type ServerOptions } from '../server.js';

const key = deriveKey('local-only-service-token');
const body = {
  artboards: [{ id: 'k3f9x2ab', html: '<div data-artboard data-oid="k3f9x2ab" style="width: 10px; height: 10px;"></div>', width: 10, height: 10 }],
  format: 'png',
  scale: 1,
};

class FakeDrawer implements Drawer {
  calls: RenderRequest[] = [];
  constructor(private readonly draw: (request: RenderRequest, signal: AbortSignal) => Promise<RenderResult>) {}
  render(request: RenderRequest, signal: AbortSignal) {
    this.calls.push(request);
    return this.draw(request, signal);
  }
  async close() {}
}

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function start(drawer: Drawer, options: Partial<ServerOptions> = {}): Promise<string> {
  server = createRenderServer({ key, drawer, log: () => undefined, ...options });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

const post = (url: string, payload: unknown, token: string | null = mintCallToken(key)) =>
  fetch(`${url}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });

const image = (): Promise<RenderResult> => Promise.resolve({ kind: 'images', images: [{ id: 'k3f9x2ab', width: 10, height: 10, bytes: Buffer.from('png') }] });

describe('the render server', () => {
  it('answers images as JSON, and a PDF as itself', async () => {
    const url = await start(new FakeDrawer(image));
    const res = await post(url, body);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ images: [{ id: 'k3f9x2ab', width: 10, height: 10, base64: Buffer.from('png').toString('base64') }] });

    const pdfUrl = await start(new FakeDrawer(async () => ({ kind: 'pdf', bytes: Buffer.from('%PDF-1.7'), pages: 3 })));
    const pdf = await post(pdfUrl, { ...body, format: 'pdf' });
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    // The page count, for documents (contracts/documents.md).
    expect(pdf.headers.get('x-otterflo-pages')).toBe('3');
    expect(Buffer.from(await pdf.arrayBuffer()).toString()).toBe('%PDF-1.7');
  });

  it('answers 413 for a paged PDF past its pages', async () => {
    const url = await start(new FakeDrawer(async () => Promise.reject(new TooManyPages('The document is 301 pages long: at most 300.'))));
    const res = await post(url, { ...body, format: 'pdf' });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toEqual({ code: 'too_large', message: 'The document is 301 pages long: at most 300.' });
  });

  it('refuses calls without a good token, never drawing them', async () => {
    const drawer = new FakeDrawer(image);
    const url = await start(drawer);
    expect((await post(url, body, null)).status).toBe(401);
    expect((await post(url, body, 'local-only-service-token')).status).toBe(401);
    expect((await post(url, body, mintCallToken(deriveKey('another-service-token')))).status).toBe(401);
    expect(drawer.calls).toHaveLength(0);
  });

  it('refuses bodies past the limit, and ones out of shape', async () => {
    const url = await start(new FakeDrawer(image), { maxBodyBytes: 1024 });
    const big = await post(url, { ...body, css: 'x'.repeat(2048) });
    expect(big.status).toBe(413);
    const bad = await post(url, { ...body, format: 'gif' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe('invalid');
    expect((await post(url, '{not json')).status).toBe(400);
  });

  it('turns calls away with 503 past 4 drawing and 32 waiting', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const drawer = new FakeDrawer(async () => {
      await held;
      return image();
    });
    const url = await start(drawer, { running: 4, waiting: 32 });
    const accepted = Array.from({ length: 36 }, () => post(url, body));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const turnedAway = await post(url, body);
    expect(turnedAway.status).toBe(503);
    expect(turnedAway.headers.get('retry-after')).toBe('5');
    expect(drawer.calls).toHaveLength(4);
    release();
    const statuses = (await Promise.all(accepted)).map((res) => res.status);
    expect(statuses.every((status) => status === 200)).toBe(true);
    expect(drawer.calls).toHaveLength(36);
  });

  it('stops a call at its deadline with 504', async () => {
    let aborted = false;
    const url = await start(
      new FakeDrawer(
        (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('closed'));
            });
          }),
      ),
      { timeoutMs: 100 },
    );
    const res = await post(url, body);
    expect(res.status).toBe(504);
    expect(aborted).toBe(true);
  });

  it('answers 400 for a call the drawing finds wrong, and keeps errors from quoting the page', async () => {
    const url = await start(new FakeDrawer(async () => Promise.reject(new DrawError('No element a1b2c3 in artboard k3f9x2ab.'))));
    const res = await post(url, body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe('No element a1b2c3 in artboard k3f9x2ab.');

    const crashUrl = await start(new FakeDrawer(async () => Promise.reject(new Error('page said <secret>'))));
    const crashed = await post(crashUrl, body);
    expect(crashed.status).toBe(500);
    expect(await crashed.text()).not.toContain('secret');
  });

  it('has a health check', async () => {
    const url = await start(new FakeDrawer(image));
    const res = await fetch(`${url}/health`);
    expect(await res.json()).toEqual({ ok: true, active: 0, waiting: 0 });
    expect((await fetch(`${url}/render`)).status).toBe(405);
    expect((await fetch(`${url}/elsewhere`)).status).toBe(404);
  });
});
