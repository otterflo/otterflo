/*
 * A small DEFLATE compressor (RFC 1951) for the fab zip and the PNG renders: LZ77 over a 32 KB
 * window with hash chains, coded with the fixed Huffman tables. No dynamic tables, so it trails
 * zlib by a few percent on text, but it is synchronous and runs anywhere (the browser sandbox
 * included): plain typed arrays, no platform APIs. Also CRC-32 and Adler-32, which zip and zlib
 * streams need.
 */

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_CHAIN = 48;
const HASH_BITS = 15;
const HASH_SIZE = 1 << HASH_BITS;

// Length (3..258) → length code index; distance (1..32768) → distance code, through small tables.
const LEN_CODE = new Uint8Array(MAX_MATCH + 1);
for (let code = 0; code < LEN_BASE.length; code++) {
  const end = code + 1 < LEN_BASE.length ? LEN_BASE[code + 1]! : MAX_MATCH + 1;
  for (let len = LEN_BASE[code]!; len < end && len <= MAX_MATCH; len++) LEN_CODE[len] = code;
}
LEN_CODE[MAX_MATCH] = 28;

function distCode(d: number): number {
  let lo = 0;
  let hi = DIST_BASE.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (DIST_BASE[mid]! <= d) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Huffman codes are sent most significant bit first, so they are stored bit-reversed. */
function reverse(code: number, bits: number): number {
  let r = 0;
  for (let i = 0; i < bits; i++) {
    r = (r << 1) | (code & 1);
    code >>= 1;
  }
  return r;
}

// The fixed literal/length code (RFC 1951, 3.2.6), reversed for an LSB-first bit stream.
const LIT_CODE = new Uint16Array(288);
const LIT_BITS = new Uint8Array(288);
for (let v = 0; v < 288; v++) {
  let code: number;
  let bits: number;
  if (v < 144) [code, bits] = [0x30 + v, 8];
  else if (v < 256) [code, bits] = [0x190 + v - 144, 9];
  else if (v < 280) [code, bits] = [v - 256, 7];
  else [code, bits] = [0xc0 + v - 280, 8];
  LIT_CODE[v] = reverse(code, bits);
  LIT_BITS[v] = bits;
}
const DIST_CODE_REV = new Uint8Array(30);
for (let d = 0; d < 30; d++) DIST_CODE_REV[d] = reverse(d, 5);

class BitWriter {
  private buf: Uint8Array;
  private pos = 0;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(64, size));
  }

  private grow() {
    const next = new Uint8Array(this.buf.length * 2);
    next.set(this.buf);
    this.buf = next;
  }

  write(value: number, bits: number) {
    this.bitBuf |= value << this.bitCount;
    this.bitCount += bits;
    while (this.bitCount >= 8) {
      if (this.pos >= this.buf.length) this.grow();
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCount -= 8;
    }
  }

  finish(): Uint8Array {
    if (this.bitCount > 0) {
      if (this.pos >= this.buf.length) this.grow();
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf = 0;
      this.bitCount = 0;
    }
    return this.buf.slice(0, this.pos);
  }
}

/** Raw DEFLATE (no zlib header), one final block with the fixed Huffman codes. */
export function deflateRaw(data: Uint8Array): Uint8Array {
  const n = data.length;
  const out = new BitWriter((n >> 1) + 64);
  out.write(1, 1); // BFINAL
  out.write(1, 2); // BTYPE = 01, fixed Huffman
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(WINDOW).fill(-1);
  const hash = (i: number) => (((data[i]! << 10) ^ (data[i + 1]! << 5) ^ data[i + 2]!) & (HASH_SIZE - 1)) >>> 0;
  const insert = (i: number) => {
    if (i + MIN_MATCH > n) return;
    const h = hash(i);
    prev[i & (WINDOW - 1)] = head[h]!;
    head[h] = i;
  };
  const literal = (v: number) => out.write(LIT_CODE[v]!, LIT_BITS[v]!);

  let i = 0;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + MIN_MATCH <= n) {
      const max = Math.min(MAX_MATCH, n - i);
      let candidate = head[hash(i)]!;
      let chain = MAX_CHAIN;
      while (candidate >= 0 && i - candidate <= WINDOW && chain-- > 0) {
        if (data[candidate + bestLen] === data[i + bestLen]) {
          let len = 0;
          while (len < max && data[candidate + len] === data[i + len]) len++;
          if (len > bestLen) {
            bestLen = len;
            bestDist = i - candidate;
            if (len === max) break;
          }
        }
        const next = prev[candidate & (WINDOW - 1)]!;
        if (next >= candidate) break;
        candidate = next;
      }
    }
    if (bestLen >= MIN_MATCH) {
      const lc = LEN_CODE[bestLen]!;
      literal(257 + lc);
      if (LEN_EXTRA[lc]) out.write(bestLen - LEN_BASE[lc]!, LEN_EXTRA[lc]!);
      const dc = distCode(bestDist);
      out.write(DIST_CODE_REV[dc]!, 5);
      if (DIST_EXTRA[dc]) out.write(bestDist - DIST_BASE[dc]!, DIST_EXTRA[dc]!);
      // Index every position the match covers, so later matches can reach into it.
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else {
      literal(data[i]!);
      insert(i);
      i++;
    }
  }
  literal(256); // end of block
  return out.finish();
}

/** A zlib stream (RFC 1950): header, raw DEFLATE, Adler-32. PNG's IDAT holds one. */
export function zlibDeflate(data: Uint8Array): Uint8Array {
  const body = deflateRaw(data);
  const out = new Uint8Array(body.length + 6);
  out[0] = 0x78; // deflate, 32 KB window
  out[1] = 0x01; // no dictionary, fastest level; (0x78 << 8 | 0x01) % 31 === 0
  out.set(body, 2);
  const a = adler32(data);
  out[out.length - 4] = (a >>> 24) & 0xff;
  out[out.length - 3] = (a >>> 16) & 0xff;
  out[out.length - 2] = (a >>> 8) & 0xff;
  out[out.length - 1] = a & 0xff;
  return out;
}

export function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length; ) {
    const end = Math.min(data.length, i + 5552);
    for (; i < end; i++) {
      a += data[i]!;
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zip and PNG polynomial). Pass the previous value to continue over several parts. */
export function crc32(data: Uint8Array, previous = 0): number {
  let c = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
