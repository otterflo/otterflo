// Drawing with headless Chromium (playwright-core, matched to the Playwright image's browser).
// One browser for the process; a new context for each call, with JavaScript off and every request
// intercepted: the page, its assets and its fonts come from the call, and anything else is refused.
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { ASSET_PREFIX, artboardUrl, fontUrl, ORIGIN, PAGE_CSP, pageHtml } from './page.js';
import { DrawError, type Drawer, type RenderedImage, type RenderResult, TooManyPages } from './drawer.js';
import { LIMITS, PAGE_SIZES, type RenderArtboard, type RenderRequest, sniff } from './request.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);
const FONT_TYPES = new Set(['font/woff2', 'font/woff', 'font/ttf', 'font/otf']);

/** Chromium switches: nothing in the background reaches out, and /dev/shm's small default doesn't matter. */
const CHROMIUM_ARGS = [
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-domain-reliability',
  '--disable-sync',
  '--dns-prefetch-disable',
  '--no-first-run',
  '--no-pings',
  '--metrics-recording-only',
  '--mute-audio',
  '--font-render-hinting=none',
];

/** The pixel size of a PNG or a JPEG, read from its header. */
export function imageSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      const length = bytes.readUInt16BE(at + 2);
      // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
      }
      at += 2 + length;
    }
  }
  return null;
}

export class ChromiumDrawer implements Drawer {
  private browser: Promise<Browser> | null = null;
  /** Requests refused since start: the health check reports it. */
  blocked = 0;

  private launch(): Promise<Browser> {
    if (!this.browser) {
      const launching = chromium
        .launch({
          headless: true,
          args: CHROMIUM_ARGS,
          // The browser gets none of this process's environment, the service token included.
          env: { HOME: '/tmp', PATH: process.env.PATH ?? '/usr/bin:/bin', ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}) },
        })
        .then((browser) => {
          browser.on('disconnected', () => {
            if (this.browser === launching) this.browser = null;
          });
          return browser;
        });
      launching.catch(() => {
        if (this.browser === launching) this.browser = null;
      });
      this.browser = launching;
    }
    return this.browser;
  }

  /** Starts the browser now rather than on the first call. */
  async warm(): Promise<void> {
    await this.launch();
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser) await (await browser.catch(() => null))?.close().catch(() => undefined);
  }

  async render(request: RenderRequest, signal: AbortSignal): Promise<RenderResult> {
    const browser = await this.launch();
    const contexts = new Set<BrowserContext>();
    const onAbort = () => {
      for (const context of contexts) void context.close().catch(() => undefined);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const open = async (scale: number) => {
      const context = await this.context(browser, request, scale);
      contexts.add(context);
      if (signal.aborted) onAbort();
      return context;
    };
    try {
      const main = await open(request.scale);
      if (request.format === 'pdf' && request.page) {
        // A document: the artboard flows across pages, broken where Chromium breaks them.
        const artboard = request.artboards[0]!;
        const size = PAGE_SIZES[request.page.size];
        const page = await this.page(main, { ...artboard, width: size.width - 2 * request.page.margin, height: null });
        await this.box(page, { ...artboard, height: 1 });
        await page.emulateMedia({ media: 'print' });
        const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
        await page.close();
        const pages = (await PDFDocument.load(pdf)).getPageCount();
        if (pages > LIMITS.pages) throw new TooManyPages(`The document is ${pages} pages long: at most ${LIMITS.pages}.`);
        return { kind: 'pdf', bytes: Buffer.from(pdf), pages };
      }
      if (request.format === 'pdf') {
        const merged = await PDFDocument.create();
        for (const artboard of request.artboards) {
          signal.throwIfAborted();
          const page = await this.page(main, artboard);
          const box = await this.box(page, artboard);
          await page.emulateMedia({ media: 'screen' });
          const pdf = await page.pdf({ width: `${box.width}px`, height: `${box.height}px`, printBackground: true, pageRanges: '1' });
          await page.close();
          const doc = await PDFDocument.load(pdf);
          const [copied] = await merged.copyPages(doc, [0]);
          merged.addPage(copied!);
        }
        return { kind: 'pdf', bytes: Buffer.from(await merged.save()), pages: request.artboards.length };
      }
      const images: RenderedImage[] = [];
      for (const artboard of request.artboards) {
        signal.throwIfAborted();
        let page = await this.page(main, artboard);
        let box = await this.box(page, artboard);
        // Lower the scale to keep the longest side within maxSide (and what Chromium can draw).
        const cap = Math.min(request.maxSide ?? LIMITS.pixels, LIMITS.pixels);
        const longest = Math.max(box.width, box.height);
        if (longest * request.scale > cap) {
          await page.close();
          page = await this.page(await open(cap / longest), artboard);
          box = await this.box(page, artboard);
        }
        const bytes = await page.locator(this.selector(artboard)).first().screenshot({
          type: request.format === 'jpeg' ? 'jpeg' : 'png',
          ...(request.format === 'jpeg' ? { quality: 90 } : {}),
          animations: 'disabled',
          caret: 'hide',
          scale: 'device',
        });
        await page.close();
        const size = imageSize(bytes) ?? { width: Math.round(box.width * request.scale), height: Math.round(box.height * request.scale) };
        images.push({ id: artboard.id, ...size, bytes });
      }
      return { kind: 'images', images };
    } finally {
      signal.removeEventListener('abort', onAbort);
      await Promise.all([...contexts].map((context) => context.close().catch(() => undefined)));
    }
  }

  private selector(artboard: RenderArtboard): string {
    return artboard.oid ? `body [data-oid="${artboard.oid}"]` : 'body > [data-artboard]';
  }

  /** A context at one scale, JavaScript off, with every request answered from the call or refused. */
  private async context(browser: Browser, request: RenderRequest, scale: number): Promise<BrowserContext> {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      deviceScaleFactor: scale,
      serviceWorkers: 'block',
      acceptDownloads: false,
      bypassCSP: false,
      viewport: { width: 1080, height: 1080 },
    });
    const pages = new Map(request.artboards.map((artboard) => [artboardUrl(artboard.id), artboard]));
    await context.route('**/*', async (route) => {
      const url = route.request().url().split('#')[0]!;
      const artboard = pages.get(url);
      if (artboard) {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          headers: { 'content-security-policy': PAGE_CSP, 'x-content-type-options': 'nosniff' },
          body: pageHtml(artboard, request.css, request.fonts, request.page),
        });
        return;
      }
      const served = this.file(url, request);
      if (served) {
        await route.fulfill({ status: 200, contentType: served.type, headers: { 'x-content-type-options': 'nosniff' }, body: served.bytes });
        return;
      }
      this.blocked += 1;
      await route.abort('blockedbyclient');
    });
    return context;
  }

  /** An asset or a font of the call, by its URL on the page's origin, with a type that fits. */
  private file(url: string, request: RenderRequest): { type: string; bytes: Buffer } | null {
    if (url.includes('?')) return null;
    if (url.startsWith(ASSET_PREFIX)) {
      let name: string;
      try {
        name = decodeURIComponent(url.slice(ASSET_PREFIX.length));
      } catch {
        return null;
      }
      const bytes = request.assets.get(name);
      const type = bytes ? sniff(bytes) : null;
      return bytes && type && IMAGE_TYPES.has(type) ? { type, bytes } : null;
    }
    if (url.startsWith(`${ORIGIN}/fonts/`)) {
      const index = Number(url.slice(`${ORIGIN}/fonts/`.length));
      const font = Number.isInteger(index) && fontUrl(index) === url ? request.fonts[index] : undefined;
      const type = font ? sniff(font.bytes) : null;
      return font && type && FONT_TYPES.has(type) ? { type, bytes: font.bytes } : null;
    }
    return null;
  }

  private async page(context: BrowserContext, artboard: RenderArtboard): Promise<Page> {
    const page = await context.newPage();
    await page.setViewportSize({ width: artboard.width, height: artboard.height ?? 1080 });
    await page.goto(artboardUrl(artboard.id), { waitUntil: 'load' });
    return page;
  }

  /** The drawn box of the artboard, or of its element, in CSS pixels. */
  private async box(page: Page, artboard: RenderArtboard): Promise<{ width: number; height: number }> {
    const target = page.locator(this.selector(artboard)).first();
    if (!(await target.count())) {
      throw new DrawError(artboard.oid ? `No element ${artboard.oid} in artboard ${artboard.id}.` : `Artboard ${artboard.id} has no root element.`);
    }
    const box = await target.boundingBox();
    const width = Math.max(1, Math.ceil(box?.width ?? artboard.width));
    const height = Math.max(1, Math.ceil(box?.height ?? artboard.height ?? 1));
    if (!artboard.oid && artboard.height === null && height > LIMITS.side) {
      throw new DrawError(`Artboard ${artboard.id} is ${height} px tall: at most ${LIMITS.side}.`);
    }
    return { width, height };
  }
}
