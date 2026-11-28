// The design renderer's real image with real Chromium. Opt-in, like the runner's Docker tests:
//   OTTERFLO_RENDERER_DOCKER=1 pnpm --filter @otterflo/design-renderer test:docker
// It builds the image from the repository (apps/design-renderer/Dockerfile), starts it read-only
// with no capabilities, and checks what it draws and that the page reaches nothing outside the call.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveKey, mintCallToken } from '../src/auth.js';

const enabled = process.env.OTTERFLO_RENDERER_DOCKER === '1';
const docker = enabled ? spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { encoding: 'utf8' }) : null;
const skip = !enabled ? 'set OTTERFLO_RENDERER_DOCKER=1' : docker?.status !== 0 ? 'Docker is not running' : null;
if (skip) console.warn(`Skipping the design renderer's Docker test: ${skip}`);

const REPO = new URL('../../../', import.meta.url).pathname;
const IMAGE = 'otterflo-design-renderer:test';
const TOKEN = 'docker-test-service-token';
const key = deriveKey(TOKEN);

const LOGO = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#34D399"/></svg>').toString('base64');
const artboard = (id: string, width: number, height: number | null, inner = '') => ({
  id,
  width,
  height,
  html: `<div data-artboard data-oid="${id}" style="width: ${width}px; height: ${height === null ? 'auto' : `${height}px`}; padding: 40px; display: flex; flex-direction: column; gap: 16px; background: var(--brand-primary); color: #FFFFFF;">
    <img data-oid="a1b2c3" src="../assets/logo.svg" alt="" style="width: 48px; height: 48px;">
    <h1 data-oid="d4e5f6" style="margin: 0; font-size: 40px; line-height: 48px;">Plans that grow with you.</h1>${inner}</div>`,
});

describe.skipIf(!!skip)('the design renderer image', () => {
  let container = '';
  let base = '';
  let leak: Server;
  let leakPort = 0;
  const hits: string[] = [];

  const render = async (body: Record<string, unknown>, token: string | null = mintCallToken(key)) =>
    fetch(`${base}/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ assets: { 'logo.svg': LOGO }, fonts: [], css: ':root { --brand-primary: #4338CA; }', scale: 1, ...body }),
    });

  beforeAll(async () => {
    execFileSync('docker', ['build', '-f', 'apps/design-renderer/Dockerfile', '-t', IMAGE, '.'], { cwd: REPO, stdio: 'inherit' });
    // A server on the host that the page must never reach.
    leak = createServer((req, res) => {
      hits.push(req.url ?? '');
      res.end('leaked');
    });
    await new Promise<void>((resolve) => leak.listen(0, '0.0.0.0', resolve));
    leakPort = (leak.address() as AddressInfo).port;
    container = execFileSync(
      'docker',
      [
        'run', '-d', '--rm',
        '-p', '127.0.0.1::4304',
        '--add-host', 'host.docker.internal:host-gateway',
        '--read-only', '--tmpfs', '/tmp:size=512m',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '-e', `RENDERER_KEY=${key.toString('hex')}`,
        IMAGE,
      ],
      { encoding: 'utf8' },
    ).trim();
    const port = execFileSync('docker', ['port', container, '4304/tcp'], { encoding: 'utf8' }).trim().split(':').pop();
    base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) {
      const ok = await fetch(`${base}/health`).then((res) => res.ok, () => false);
      if (ok) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  });

  afterAll(() => {
    if (container) spawnSync('docker', ['rm', '-f', container]);
    leak?.close();
  });

  it('refuses calls without a token signed with the derived key', async () => {
    expect((await render({ artboards: [artboard('k3f9x2ab', 600, 400)], format: 'png' }, null)).status).toBe(401);
    expect((await render({ artboards: [artboard('k3f9x2ab', 600, 400)], format: 'png' }, TOKEN)).status).toBe(401);
    // Chromium gets an environment of its own: not the key, and never the token.
    const environ = spawnSync('docker', ['exec', container, 'sh', '-c', 'for p in $(pgrep -f "^/ms-playwright/"); do tr "\\0" "\\n" < /proc/$p/environ; done'], { encoding: 'utf8' }).stdout;
    expect(environ).toContain('PATH=');
    expect(environ).not.toContain(key.toString('hex'));
    expect(environ).not.toContain('RENDERER_KEY');
    // The key derived the way derive-key.js prints it.
    const printed = execFileSync('docker', ['exec', '-i', container, 'node', 'dist/derive-key.js'], { input: TOKEN, encoding: 'utf8' }).trim();
    expect(printed).toBe(key.toString('hex'));
  });

  it('draws PNG and JPEG at the scale asked, and one element', async () => {
    const res = await render({ artboards: [artboard('k3f9x2ab', 600, 400), artboard('p0q1r2cd', 300, null)], format: 'png', scale: 2 });
    expect(res.status).toBe(200);
    const { images } = (await res.json()) as { images: Array<{ id: string; width: number; height: number; base64: string }> };
    expect(images.map((image) => [image.id, image.width, image.height])).toEqual([
      ['k3f9x2ab', 1200, 800],
      ['p0q1r2cd', 600, expect.any(Number)],
    ]);
    expect(images[1]!.height).toBeGreaterThan(300);
    expect(Buffer.from(images[0]!.base64, 'base64').subarray(1, 4).toString()).toBe('PNG');

    const jpeg = (await (await render({ artboards: [artboard('k3f9x2ab', 600, 400)], format: 'jpeg' })).json()) as { images: Array<{ base64: string }> };
    expect(Buffer.from(jpeg.images[0]!.base64, 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

    const element = (await (await render({ artboards: [{ ...artboard('k3f9x2ab', 600, 400), oid: 'a1b2c3' }], format: 'png', scale: 2 })).json()) as {
      images: Array<{ width: number; height: number }>;
    };
    expect(element.images[0]).toMatchObject({ width: 96, height: 96 });
    const missing = await render({ artboards: [{ ...artboard('k3f9x2ab', 600, 400), oid: 'zzzzzz' }], format: 'png' });
    expect(missing.status).toBe(400);
  });

  it('keeps the longest side within maxSide', async () => {
    const res = await render({ artboards: [artboard('k3f9x2ab', 1080, 1920)], format: 'png', scale: 2, maxSide: 2048 });
    const { images } = (await res.json()) as { images: Array<{ width: number; height: number }> };
    expect(Math.max(images[0]!.width, images[0]!.height)).toBeLessThanOrEqual(2048);
    expect(images[0]!.height).toBeGreaterThan(2000);
  });

  it('makes one PDF with a page per artboard, at its size', async () => {
    const res = await render({ artboards: [artboard('k3f9x2ab', 600, 400), artboard('p0q1r2cd', 1080, 1080)], format: 'pdf' });
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const pdf = await PDFDocument.load(Buffer.from(await res.arrayBuffer()));
    // CSS pixels are 0.75 points.
    expect(pdf.getPages().map((page) => page.getSize())).toEqual([
      { width: 450, height: 300 },
      { width: 810, height: 810 },
    ]);
  });

  it('prints a document across pages of the size asked (contracts/documents.md)', async () => {
    const paragraphs = Array.from({ length: 120 }, (_, i) => `<p>Paragraph ${i + 1} of the investor update, long enough to wrap onto a second line of the page.</p>`).join('');
    const res = await render({
      artboards: [{ id: 'document', width: 672, height: null, html: `<div data-artboard data-name="Document"><h1>Q4 investor update</h1>${paragraphs}</div>` }],
      format: 'pdf',
      css: 'body > [data-artboard] { font-size: 11pt; line-height: 1.5; }',
      page: { size: 'letter', margin: 72 },
    });
    expect(res.status).toBe(200);
    const pages = Number(res.headers.get('x-otterflo-pages'));
    const pdf = await PDFDocument.load(Buffer.from(await res.arrayBuffer()));
    expect(pages).toBeGreaterThan(1);
    expect(pdf.getPageCount()).toBe(pages);
    // Letter is 612 by 792 points.
    expect(pdf.getPages().every((page) => page.getWidth() === 612 && page.getHeight() === 792)).toBe(true);
    const a4 = await render({ artboards: [{ id: 'document', width: 650, height: null, html: '<div data-artboard><p>One page</p></div>' }], format: 'pdf', page: { size: 'a4', margin: 48 } });
    const a4pdf = await PDFDocument.load(Buffer.from(await a4.arrayBuffer()));
    expect(a4pdf.getPageCount()).toBe(1);
    expect(Math.round(a4pdf.getPage(0).getWidth())).toBe(596);
  });

  it('never lets the page reach anything outside the call', async () => {
    const outside = `http://host.docker.internal:${leakPort}`;
    const res = await render({
      artboards: [artboard('k3f9x2ab', 600, 400, `<div data-oid="g7h8i9" style="height: 40px; background-image: url(${outside}/from-artboard.png);"></div><img data-oid="h1h1h1" src="${outside}/img.png">`)],
      format: 'png',
      css: `@import url("${outside}/import.css"); :root { --brand-primary: #4338CA; } body { background-image: url("${outside}/from-css.png"); } @font-face { font-family: X; src: url("${outside}/font.woff2"); } h1 { font-family: X; }`,
    });
    expect(res.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(hits).toEqual([]);
    // The container itself could reach the server: the page is what's kept in. (Not spawnSync: the
    // server answering it runs in this process.)
    await promisify(execFile)('docker', ['exec', container, 'node', '-e', `fetch('${outside}/control').then(() => {}, () => {})`], { timeout: 30_000 });
    expect(hits).toEqual(['/control']);
  });
});
