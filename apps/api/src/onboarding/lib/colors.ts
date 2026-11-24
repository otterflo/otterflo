// Brand colours for the onboarding lookup: from meta tags and the manifest, and from the logo
// itself. A PNG is decoded with Node's zlib (no image library); an SVG gives its fill and stroke
// colours. JPEG, WebP, GIF and ICO give none. Framework-free.
import { inflateSync } from 'node:zlib';

/** `#1f7a4d`, `1F7A4D`, `#abc`, `rgb(31, 122, 77)` as `#1F7A4D`; null for anything else. */
export function normalizeHex(value: string): string | null {
  const text = value.trim().toLowerCase();
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const long = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(text);
  if (long) return `#${long[1]}`.toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/.exec(text);
  if (rgb) {
    const parts = [rgb[1], rgb[2], rgb[3]].map(Number);
    if (parts.every((part) => part <= 255)) return toHex(parts[0]!, parts[1]!, parts[2]!);
  }
  return null;
}

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

function channels(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Near white, near black or grey: not an accent. */
export function isNeutral(hex: string): boolean {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max > 240 && min > 225) return true;
  if (max < 22) return true;
  return max - min < 18;
}

/** Near white: never a brand colour on its own (a logo's background). */
export function isNearWhite(hex: string): boolean {
  const [r, g, b] = channels(hex);
  return r > 238 && g > 238 && b > 238;
}

/** Whether two colours are close enough to count as one. */
function close(a: string, b: string): boolean {
  const [r1, g1, b1] = channels(a);
  const [r2, g2, b2] = channels(b);
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2) < 40;
}

/** Adds colours to a list unless one close to them is there already. */
export function addDistinct(list: string[], ...colors: string[]): void {
  for (const color of colors) if (!list.some((known) => close(known, color))) list.push(color);
}

/** The colours an SVG names in fill, stroke and stop-color, most used first. At most 4. */
export function svgColors(svg: string): string[] {
  const counts = new Map<string, number>();
  for (const match of svg.slice(0, 500_000).matchAll(/(?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}\b|rgba?\([^)]{5,40}\))/gi)) {
    const hex = normalizeHex(match[1]!);
    if (hex && !isNearWhite(hex)) counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  const distinct: string[] = [];
  addDistinct(distinct, ...sorted);
  return distinct.slice(0, 4);
}

export interface PngInfo {
  width: number;
  height: number;
}

/** A PNG's size from its header, or null when it isn't a PNG. */
export function pngSize(bytes: Buffer): PngInfo | null {
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** At most this many pixels are decoded; a larger PNG gives no colours. */
const MAX_PIXELS = 1_000_000;

/**
 * The most common colours of a PNG, ignoring transparent and near-white pixels, most common first.
 * At most 4. 8-bit greyscale, RGB, palette and RGBA images that aren't interlaced; others give none.
 */
export function pngColors(bytes: Buffer): string[] {
  try {
    const pixels = decodePng(bytes);
    if (!pixels) return [];
    const counts = new Map<number, { count: number; r: number; g: number; b: number }>();
    const step = Math.max(1, Math.floor((pixels.width * pixels.height) / 40_000));
    for (let i = 0; i < pixels.width * pixels.height; i += step) {
      const [r, g, b, a] = pixels.at(i);
      if (a < 128) continue;
      const hex = toHex(r, g, b);
      if (isNearWhite(hex)) continue;
      // Buckets of 16 levels a channel, so anti-aliased edges join their colour.
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = counts.get(key);
      if (bucket) {
        bucket.count += 1;
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
      } else counts.set(key, { count: 1, r, g, b });
    }
    const total = [...counts.values()].reduce((sum, bucket) => sum + bucket.count, 0);
    const sorted = [...counts.values()]
      .filter((bucket) => bucket.count >= Math.max(2, total * 0.02))
      .sort((a, b) => b.count - a.count)
      .map((bucket) => toHex(Math.round(bucket.r / bucket.count), Math.round(bucket.g / bucket.count), Math.round(bucket.b / bucket.count)));
    const distinct: string[] = [];
    addDistinct(distinct, ...sorted);
    return distinct.slice(0, 4);
  } catch {
    return [];
  }
}

interface Pixels {
  width: number;
  height: number;
  at(index: number): [number, number, number, number];
}

function decodePng(bytes: Buffer): Pixels | null {
  const size = pngSize(bytes);
  if (!size || !size.width || !size.height || size.width * size.height > MAX_PIXELS) return null;
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  const interlace = bytes[28]!;
  if (interlace !== 0) return null;
  const channelsOf: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const count = channelsOf[colorType];
  if (!count) return null;
  if (colorType === 3 ? ![1, 2, 4, 8].includes(bitDepth) : bitDepth !== 8) return null;

  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const data: Buffer[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (type === 'PLTE') palette = chunk;
    else if (type === 'tRNS') transparency = chunk;
    else if (type === 'IDAT') data.push(chunk);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  if (!data.length || (colorType === 3 && !palette)) return null;

  const bitsPerPixel = bitDepth * count;
  const stride = Math.ceil((size.width * bitsPerPixel) / 8);
  const expected = (stride + 1) * size.height;
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: expected + 1024 });
  if (raw.length < expected) return null;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const out = Buffer.alloc(stride * size.height);
  for (let y = 0; y < size.height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[row + x - bpp]! : 0;
      const up = y > 0 ? out[row - stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? out[row - stride + x - bpp]! : 0;
      let value = line[x]!;
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) value += paeth(left, up, upLeft);
      out[row + x] = value & 0xff;
    }
  }

  return {
    width: size.width,
    height: size.height,
    at(index: number): [number, number, number, number] {
      const x = index % size.width;
      const y = Math.floor(index / size.width);
      if (colorType === 3) {
        const bitOffset = x * bitDepth;
        const byte = out[y * stride + (bitOffset >> 3)]!;
        const entry = (byte >> (8 - bitDepth - (bitOffset & 7))) & ((1 << bitDepth) - 1);
        const p = palette!;
        const alpha = transparency && entry < transparency.length ? transparency[entry]! : 255;
        return [p[entry * 3] ?? 0, p[entry * 3 + 1] ?? 0, p[entry * 3 + 2] ?? 0, alpha];
      }
      const at = y * stride + x * count;
      if (colorType === 0) return [out[at]!, out[at]!, out[at]!, 255];
      if (colorType === 4) return [out[at]!, out[at]!, out[at]!, out[at + 1]!];
      if (colorType === 2) return [out[at]!, out[at + 1]!, out[at + 2]!, 255];
      return [out[at]!, out[at + 1]!, out[at + 2]!, out[at + 3]!];
    },
  };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}
