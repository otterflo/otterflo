import { isAssetName } from '@otterflo/design';

// The body of POST /render (contracts/design.md, "Screenshots and export"), read strictly: anything
// out of shape is a 400 before a browser is touched.

export const FORMATS = ['png', 'jpeg', 'pdf'] as const;
export type RenderFormat = (typeof FORMATS)[number];

export interface RenderArtboard {
  id: string;
  html: string;
  width: number;
  /** Null: `height: auto`, measured. */
  height: number | null;
  /** Draw this element of the artboard only (`design_screenshot` with an oid). */
  oid?: string;
}

export interface RenderFont {
  family: string;
  weight: string;
  style: 'normal' | 'italic' | 'oblique';
  bytes: Buffer;
}

/**
 * A paged PDF of a document (contracts/documents.md, "The renderer's paged PDFs"): the one
 * artboard flows across pages of this size, with these margins in CSS pixels.
 */
export interface PageSetup {
  size: 'letter' | 'a4';
  margin: number;
}

/** Page sizes in CSS pixels (96 per inch). */
export const PAGE_SIZES = { letter: { width: 816, height: 1056 }, a4: { width: 794, height: 1123 } } as const;

export interface RenderRequest {
  artboards: RenderArtboard[];
  /** By asset name, as `../assets/<name>` names them. */
  assets: Map<string, Buffer>;
  fonts: RenderFont[];
  css: string;
  format: RenderFormat;
  scale: number;
  /** The longest side of each image, in pixels: the scale is lowered to fit. */
  maxSide?: number;
  page?: PageSetup;
}

export const LIMITS = {
  artboards: 50,
  htmlBytes: 4 * 1024 * 1024,
  cssBytes: 1024 * 1024,
  side: 8192,
  pixels: 16_384,
  assets: 500,
  assetBytes: 20 * 1024 * 1024,
  fonts: 40,
  fontBytes: 10 * 1024 * 1024,
  minScale: 0.05,
  maxScale: 4,
  /** A paged PDF's pages. */
  pages: 300,
  maxMargin: 192,
} as const;

export class BadRequest extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function base64(value: unknown, what: string, max: number): Buffer {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/=\s_-]*$/.test(value)) throw new BadRequest(`${what} must be base64.`);
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > max) throw new BadRequest(`${what} is larger than ${Math.round(max / 1024 / 1024)} MiB.`);
  return bytes;
}

function side(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > LIMITS.side) {
    throw new BadRequest(`${what} must be a number of pixels from 1 to ${LIMITS.side}.`);
  }
  return Math.round(value);
}

export function parseRenderRequest(body: unknown): RenderRequest {
  if (!isObject(body)) throw new BadRequest('Send a JSON object.');
  const format = body.format;
  if (typeof format !== 'string' || !(FORMATS as readonly string[]).includes(format)) throw new BadRequest('format must be png, jpeg or pdf.');
  const scale = body.scale ?? 1;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < LIMITS.minScale || scale > LIMITS.maxScale) {
    throw new BadRequest(`scale must be from ${LIMITS.minScale} to ${LIMITS.maxScale}.`);
  }
  let maxSide: number | undefined;
  if (body.maxSide !== undefined) {
    if (typeof body.maxSide !== 'number' || !Number.isInteger(body.maxSide) || body.maxSide < 16 || body.maxSide > LIMITS.pixels) {
      throw new BadRequest(`maxSide must be a whole number from 16 to ${LIMITS.pixels}.`);
    }
    maxSide = body.maxSide;
  }

  if (!Array.isArray(body.artboards) || body.artboards.length === 0 || body.artboards.length > LIMITS.artboards) {
    throw new BadRequest(`artboards must list 1 to ${LIMITS.artboards} artboards.`);
  }
  const artboards = body.artboards.map((item, index): RenderArtboard => {
    if (!isObject(item)) throw new BadRequest(`artboards[${index}] must be an object.`);
    const { id, html, width, height, oid } = item;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new BadRequest(`artboards[${index}].id must be an artboard id.`);
    if (typeof html !== 'string' || Buffer.byteLength(html) > LIMITS.htmlBytes) throw new BadRequest(`artboards[${index}].html must be HTML of at most 4 MiB.`);
    if (oid !== undefined && (typeof oid !== 'string' || !/^[a-z0-9]{1,32}$/.test(oid))) throw new BadRequest(`artboards[${index}].oid must be an element id.`);
    return {
      id,
      html,
      width: side(width, `artboards[${index}].width`),
      height: height === null || height === undefined || height === 'auto' ? null : side(height, `artboards[${index}].height`),
      ...(oid ? { oid } : {}),
    };
  });
  if (format === 'pdf' && artboards.some((artboard) => artboard.oid)) throw new BadRequest('A PDF draws whole artboards: leave out oid.');

  let page: PageSetup | undefined;
  if (body.page !== undefined) {
    if (!isObject(body.page)) throw new BadRequest('page must be { size, margin }.');
    const { size, margin } = body.page;
    if (size !== 'letter' && size !== 'a4') throw new BadRequest('page.size must be letter or a4.');
    if (typeof margin !== 'number' || !Number.isFinite(margin) || margin < 0 || margin > LIMITS.maxMargin) {
      throw new BadRequest(`page.margin must be a number of pixels from 0 to ${LIMITS.maxMargin}.`);
    }
    if (format !== 'pdf') throw new BadRequest('page is for PDFs only.');
    if (artboards.length !== 1 || artboards[0]!.height !== null) throw new BadRequest('A paged PDF prints one artboard, with height null.');
    page = { size, margin: Math.round(margin) };
  }

  const assets = new Map<string, Buffer>();
  if (body.assets !== undefined) {
    if (!isObject(body.assets)) throw new BadRequest('assets must map asset names to base64.');
    const entries = Object.entries(body.assets);
    if (entries.length > LIMITS.assets) throw new BadRequest(`At most ${LIMITS.assets} assets.`);
    for (const [name, value] of entries) {
      if (!isAssetName(name)) throw new BadRequest(`${JSON.stringify(name.slice(0, 40))} is not an asset name.`);
      assets.set(name, base64(value, `The asset ${name}`, LIMITS.assetBytes));
    }
  }

  const fonts: RenderFont[] = [];
  if (body.fonts !== undefined) {
    if (!Array.isArray(body.fonts) || body.fonts.length > LIMITS.fonts) throw new BadRequest(`fonts must list at most ${LIMITS.fonts} fonts.`);
    body.fonts.forEach((item, index) => {
      if (!isObject(item)) throw new BadRequest(`fonts[${index}] must be an object.`);
      const { family, weight, style } = item;
      if (typeof family !== 'string' || !/^[^"\\\n\r<>{};]{1,100}$/.test(family)) throw new BadRequest(`fonts[${index}].family must be a font family name.`);
      const weightText = weight === undefined ? '400' : String(weight);
      if (!/^(normal|bold|[1-9]\d{0,2}|1000)$/.test(weightText)) throw new BadRequest(`fonts[${index}].weight must be 1 to 1000, normal or bold.`);
      const styleText = style === undefined ? 'normal' : style;
      if (styleText !== 'normal' && styleText !== 'italic' && styleText !== 'oblique') throw new BadRequest(`fonts[${index}].style must be normal, italic or oblique.`);
      fonts.push({ family, weight: weightText, style: styleText, bytes: base64(item.base64, `fonts[${index}]`, LIMITS.fontBytes) });
    });
  }

  const css = body.css ?? '';
  if (typeof css !== 'string' || Buffer.byteLength(css) > LIMITS.cssBytes) throw new BadRequest('css must be text of at most 1 MiB.');

  return { artboards, assets, fonts, css, format: format as RenderFormat, scale, ...(maxSide ? { maxSide } : {}), ...(page ? { page } : {}) };
}

/** A media type from the first bytes, for the files the page fetches. Unknown: null, and the request is refused. */
export function sniff(bytes: Buffer): string | null {
  const head = (n: number) => bytes.subarray(0, n);
  if (head(8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head(3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (head(4).toString('latin1') === 'GIF8') return 'image/gif';
  if (head(4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (head(4).toString('latin1') === 'wOF2') return 'font/woff2';
  if (head(4).toString('latin1') === 'wOFF') return 'font/woff';
  if (head(4).equals(Buffer.from([0x00, 0x01, 0x00, 0x00])) || head(4).toString('latin1') === 'true') return 'font/ttf';
  if (head(4).toString('latin1') === 'OTTO') return 'font/otf';
  const text = bytes.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text)) return 'image/svg+xml';
  return null;
}
