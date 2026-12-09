// Memory ids (contracts/memory.md, "The metadata"): `m_` and 10 characters of lower-case Crockford
// base32 for a fact Otterflo wrote a comment for, and `h_` and a hash of its text for a line the
// index read without one, until Otterflo next writes its file. Framework-free.
import { createHash, randomBytes } from 'node:crypto';
import { normalizeFact } from './fingerprint.js';

/** Crockford's base32 in lower case: no i, l, o or u. */
export const ID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const ID_CHARS = 10;

const MEMORY_ID = /^m_[0-9a-hjkmnp-tv-z]{10}$/;
const DERIVED_ID = /^h_[0-9a-hjkmnp-tv-z]{10}$/;

/** 10 base32 characters from the first 50 bits of `bytes`. */
function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < ID_CHARS) {
      out += ID_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
    if (out.length === ID_CHARS) break;
  }
  return out;
}

/** A new random memory id: `m_7q2x9k4d1w`. */
export function newMemoryId(random: (n: number) => Buffer = randomBytes): string {
  return `m_${base32(random(7))}`;
}

/** Whether `value` is an id Otterflo writes (`m_…`). */
export function isMemoryId(value: string): boolean {
  return MEMORY_ID.test(value);
}

/** Whether `value` is an id the index uses: `m_…`, or `h_…` for a line without a comment. */
export function isAnyMemoryId(value: string): boolean {
  return MEMORY_ID.test(value) || DERIVED_ID.test(value);
}

/**
 * The id the index gives a fact read without one: a hash of its normalized text, with `nth`
 * telling apart the same text written more than once in a file (0 for its first line).
 */
export function derivedId(text: string, nth: number): string {
  const hash = createHash('sha256')
    .update(normalizeFact(text) + (nth ? `#${nth}` : ''), 'utf8')
    .digest();
  return `h_${base32(hash)}`;
}
