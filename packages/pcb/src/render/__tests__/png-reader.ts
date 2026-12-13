import { crc32, inflateSync } from "node:zlib";

/*
 * A PNG reader for the tests: 8-bit RGB or RGBA, not interlaced, any of the five row filters. It
 * checks what a viewer would: the signature, every chunk's CRC and the zlib stream, both with
 * node's own zlib rather than the encoder's.
 */

export interface DecodedPng {
  width: number;
  height: number;
  channels: 3 | 4;
  /** `channels` bytes per pixel, rows top to bottom. */
  pixels: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function readPng(png: Uint8Array): DecodedPng {
  if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) throw new Error("not a PNG: wrong signature");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8;
  let header: { width: number; height: number; channels: 3 | 4 } | null = null;
  const idat: Uint8Array[] = [];
  let ended = false;
  while (p + 12 <= png.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    const data = png.subarray(p + 8, p + 8 + len);
    if (view.getUint32(p + 8 + len) !== crc32(png.subarray(p + 4, p + 8 + len))) throw new Error(`${type}: bad CRC`);
    if (type === "IHDR") {
      const [depth, color, compression, filter, interlace] = data.subarray(8, 13);
      if (depth !== 8 || (color !== 2 && color !== 6) || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error(`IHDR: depth ${depth}, color type ${color}: not 8-bit RGB or RGBA`);
      }
      header = { width: view.getUint32(p + 8), height: view.getUint32(p + 12), channels: color === 6 ? 4 : 3 };
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") ended = true;
    p += 12 + len;
  }
  if (!header) throw new Error("no IHDR");
  if (!ended || p !== png.length) throw new Error("no IEND at the end");
  const { width, height, channels } = header;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length !== (stride + 1) * height) throw new Error(`IDAT holds ${raw.length} bytes, not ${(stride + 1) * height}`);
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    if (f > 4) throw new Error(`row ${y}: filter ${f}`);
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? pixels[y * stride + x - channels]! : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[y * stride + x] = (v + pred) & 0xff;
    }
  }
  return { width, height, channels, pixels };
}
