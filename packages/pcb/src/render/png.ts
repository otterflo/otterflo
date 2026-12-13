import { crc32, zlibDeflate } from "../fab/deflate.js";

/*
 * A minimal PNG encoder: 8-bit RGB or RGBA, one IDAT, each row filtered with whichever of None,
 * Sub, Up and Paeth leaves the smallest residue (the usual heuristic), compressed by our own
 * DEFLATE. No platform APIs, so renders and previews work in the CLI and in the browser sandbox
 * alike.
 */

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** `pixels` holds `channels` bytes per pixel, rows top to bottom: 3 for RGB, 4 for RGBA (straight alpha). */
export function encodePng(width: number, height: number, pixels: Uint8Array, channels: 3 | 4 = 3): Uint8Array {
  const bpp = channels;
  const stride = width * bpp;
  if (pixels.length !== stride * height) throw new Error(`encodePng: ${width} × ${height} × ${bpp} needs ${stride * height} bytes, got ${pixels.length}`);
  const raw = new Uint8Array((stride + 1) * height);
  const candidates = [0, 1, 2, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    const [none, sub, upF, pae] = candidates as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    let best = 0;
    let bestScore = Infinity;
    const scores = [0, 0, 0, 0];
    for (let x = 0; x < stride; x++) {
      const v = row[x]!;
      const a = x >= bpp ? row[x - bpp]! : 0;
      const b = up ? up[x]! : 0;
      const c = up && x >= bpp ? up[x - bpp]! : 0;
      none[x] = v;
      sub[x] = (v - a) & 0xff;
      upF[x] = (v - b) & 0xff;
      pae[x] = (v - paeth(a, b, c)) & 0xff;
      scores[0]! += none[x]! < 128 ? none[x]! : 256 - none[x]!;
      scores[1]! += sub[x]! < 128 ? sub[x]! : 256 - sub[x]!;
      scores[2]! += upF[x]! < 128 ? upF[x]! : 256 - upF[x]!;
      scores[3]! += pae[x]! < 128 ? pae[x]! : 256 - pae[x]!;
    }
    for (let k = 0; k < 4; k++) {
      if (scores[k]! < bestScore) {
        bestScore = scores[k]!;
        best = k;
      }
    }
    const offset = y * (stride + 1);
    raw[offset] = [0, 1, 2, 4][best]!;
    raw.set(candidates[best]!, offset + 1);
  }
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = bpp === 4 ? 6 : 2; // RGBA or RGB
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlibDeflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
