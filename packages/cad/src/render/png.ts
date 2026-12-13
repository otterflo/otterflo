import { crc32 } from "../export/crc32.js";
import { zlibCompress } from "./deflate.js";

/*
 * A minimal PNG encoder: 8-bit RGBA, one IDAT. No node APIs: the compressor is passed in (node's
 * zlib `deflateSync` for the CLI's pictures), or by default, for `encodePngAsync`, the platform's
 * own or ours (./deflate.ts), so a preview is drawn the same in the design sandbox and the CLI.
 */

export type Deflate = (data: Uint8Array) => Uint8Array;
export type AsyncDeflate = (data: Uint8Array) => Promise<Uint8Array>;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** The rows as IDAT holds them before compression, each with the "Sub" filter: every byte minus the same channel one pixel to the left. */
function scanlines(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4) throw new Error("encodePng: the pixels don't match the size.");
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = 1;
    for (let x = 0; x < stride; x++) {
      const v = rgba[y * stride + x]!;
      const left = x >= 4 ? rgba[y * stride + x - 4]! : 0;
      raw[row + 1 + x] = (v - left) & 0xff;
    }
  }
  return raw;
}

function assemble(width: number, height: number, compressed: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const parts = [new Uint8Array(SIGNATURE), chunk("IHDR", header), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function encodePng(width: number, height: number, rgba: Uint8Array, deflate: Deflate): Uint8Array {
  return assemble(width, height, deflate(scanlines(width, height, rgba)));
}

/** The same PNG with a compressor that may be asynchronous: by default the platform's CompressionStream, or ours. */
export async function encodePngAsync(width: number, height: number, rgba: Uint8Array, deflate: AsyncDeflate = zlibCompress): Promise<Uint8Array> {
  return assemble(width, height, await deflate(scanlines(width, height, rgba)));
}

/** A PNG's width and height, from its header. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error("Not a PNG file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
