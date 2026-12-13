/*
 * zlib-format compression (RFC 1950 around RFC 1951's DEFLATE), for PNGs drawn wherever a model
 * runs: the design sandbox's worker, the CLI on Node. No node APIs. `zlibCompress` uses the
 * platform's CompressionStream("deflate") (workers, browsers and Node 18 and later) and falls back
 * to `zlibCompressSync`, our own: LZ77 over a 32 KB window with the fixed Huffman codes, one block.
 */

type ByteReader = { read(): Promise<{ done: boolean; value?: Uint8Array }> };
type ByteWriter = { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> };
type DeflateStream = { readonly readable: { getReader(): ByteReader }; readonly writable: { getWriter(): ByteWriter } };
type DeflateStreamConstructor = new (format: "deflate") => DeflateStream;

function platformStream(): DeflateStreamConstructor | undefined {
  const found = (globalThis as { CompressionStream?: unknown }).CompressionStream;
  return typeof found === "function" ? (found as DeflateStreamConstructor) : undefined;
}

/** `data` in the zlib format, as a PNG's IDAT wants it. */
export async function zlibCompress(data: Uint8Array): Promise<Uint8Array> {
  const Stream = platformStream();
  if (Stream) {
    try {
      return await throughStream(new Stream("deflate"), data);
    } catch {
      // A stream that refuses the format or the bytes: ours always works.
    }
  }
  return zlibCompressSync(data);
}

async function throughStream(stream: DeflateStream, data: Uint8Array): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  // Written while read: the stream holds back what it can't hand on.
  const writing = writer.write(data).then(() => writer.close());
  writing.catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  await writing;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// ── Our own ────────────────────────────────────────────────────────────────────────────────────

const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const HASH_BITS = 15;
/** How many earlier places with the same three bytes are tried for each match. */
const MAX_CHAIN = 48;

type Tables = {
  /** Bit-reversed fixed Huffman codes (they go out most significant bit first) and their lengths, per literal/length symbol. */
  litCode: Uint16Array;
  litBits: Uint8Array;
  /** Per match length 3–258: its symbol (257–285), extra bits and their value. */
  lenSymbol: Uint16Array;
  lenExtraBits: Uint8Array;
  lenExtra: Uint16Array;
  /** Per distance symbol 0–29: its first distance and extra bits. */
  distBase: Uint16Array;
  distExtraBits: Uint8Array;
};

let tables: Tables | null = null;

function reverse(code: number, bits: number): number {
  let out = 0;
  for (let i = 0; i < bits; i++) {
    out = (out << 1) | (code & 1);
    code >>>= 1;
  }
  return out;
}

function fixedTables(): Tables {
  if (tables) return tables;
  const litCode = new Uint16Array(288);
  const litBits = new Uint8Array(288);
  for (let s = 0; s < 288; s++) {
    const [code, bits] = s < 144 ? [0x30 + s, 8] : s < 256 ? [0x190 + s - 144, 9] : s < 280 ? [s - 256, 7] : [0xc0 + s - 280, 8];
    litCode[s] = reverse(code, bits);
    litBits[s] = bits;
  }
  // Lengths: symbols 257–284 cover 3–257 in groups of four that double in size; 285 is 258.
  const lenSymbol = new Uint16Array(MAX_MATCH + 1);
  const lenExtraBits = new Uint8Array(MAX_MATCH + 1);
  const lenExtra = new Uint16Array(MAX_MATCH + 1);
  let base = 3;
  for (let i = 0; i < 28; i++) {
    const extra = i < 8 ? 0 : (i >> 2) - 1;
    for (let k = 0; k < 1 << extra && base + k < MAX_MATCH; k++) {
      lenSymbol[base + k] = 257 + i;
      lenExtraBits[base + k] = extra;
      lenExtra[base + k] = k;
    }
    base += 1 << extra;
  }
  lenSymbol[MAX_MATCH] = 285;
  // Distances: symbols 0–29 cover 1–32768 in pairs that double in size.
  const distBase = new Uint16Array(30);
  const distExtraBits = new Uint8Array(30);
  let start = 1;
  for (let i = 0; i < 30; i++) {
    const extra = i < 4 ? 0 : (i >> 1) - 1;
    distBase[i] = start;
    distExtraBits[i] = extra;
    start += 1 << extra;
  }
  tables = { litCode, litBits, lenSymbol, lenExtraBits, lenExtra, distBase, distExtraBits };
  return tables;
}

function distanceSymbol(distance: number, t: Tables): number {
  let lo = 0;
  let hi = 29;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t.distBase[mid]! <= distance) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; ) {
    // 5552 bytes is the most that can be summed before the sums could overflow 2^32.
    const end = Math.min(i + 5552, data.length);
    for (; i < end; i++) {
      a += data[i]!;
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** `data` in the zlib format, by our own DEFLATE (synchronous, the same bytes everywhere). */
export function zlibCompressSync(data: Uint8Array): Uint8Array {
  const t = fixedTables();
  const n = data.length;
  // Every byte costs at most 9 bits (a literal); a match costs less per byte.
  const out = new Uint8Array(2 + Math.ceil((n * 9) / 8) + 8 + 4);
  out[0] = 0x78; // deflate, 32 KB window
  out[1] = 0x01; // (0x7801 is a multiple of 31, as the header check wants)
  let pos = 2;
  let bitBuffer = 0;
  let bitCount = 0;
  const put = (value: number, bits: number) => {
    bitBuffer |= value << bitCount;
    bitCount += bits;
    while (bitCount >= 8) {
      out[pos++] = bitBuffer & 0xff;
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };
  const literal = (symbol: number) => put(t.litCode[symbol]!, t.litBits[symbol]!);

  put(1, 1); // the last block
  put(1, 2); // fixed Huffman codes

  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const prev = new Int32Array(WINDOW);
  const hashAt = (i: number) => ((data[i]! << 10) ^ (data[i + 1]! << 5) ^ data[i + 2]!) & ((1 << HASH_BITS) - 1);
  const insert = (i: number) => {
    if (i + MIN_MATCH > n) return;
    const h = hashAt(i);
    prev[i & (WINDOW - 1)] = head[h]!;
    head[h] = i;
  };

  let i = 0;
  while (i < n) {
    let bestLength = 0;
    let bestDistance = 0;
    if (i + MIN_MATCH <= n) {
      const limit = Math.min(MAX_MATCH, n - i);
      let candidate = head[hashAt(i)]!;
      for (let chain = 0; candidate >= 0 && i - candidate <= WINDOW && chain < MAX_CHAIN; chain++) {
        if (data[candidate + bestLength] === data[i + bestLength]) {
          let length = 0;
          while (length < limit && data[candidate + length] === data[i + length]) length++;
          if (length > bestLength) {
            bestLength = length;
            bestDistance = i - candidate;
            if (length === limit) break;
          }
        }
        const next = prev[candidate & (WINDOW - 1)]!;
        // An older entry in the same slot has been overwritten: the chain ends.
        if (next >= candidate) break;
        candidate = next;
      }
    }
    if (bestLength >= MIN_MATCH) {
      literal(t.lenSymbol[bestLength]!);
      if (t.lenExtraBits[bestLength]) put(t.lenExtra[bestLength]!, t.lenExtraBits[bestLength]!);
      const symbol = distanceSymbol(bestDistance, t);
      put(reverse(symbol, 5), 5);
      if (t.distExtraBits[symbol]) put(bestDistance - t.distBase[symbol]!, t.distExtraBits[symbol]!);
      for (let k = 0; k < bestLength; k++) insert(i + k);
      i += bestLength;
    } else {
      literal(data[i]!);
      insert(i);
      i++;
    }
  }
  literal(256); // the end of the block
  if (bitCount > 0) out[pos++] = bitBuffer & 0xff;

  const check = adler32(data);
  out[pos++] = check >>> 24;
  out[pos++] = (check >>> 16) & 0xff;
  out[pos++] = (check >>> 8) & 0xff;
  out[pos++] = check & 0xff;
  return out.slice(0, pos);
}
