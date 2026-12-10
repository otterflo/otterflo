// Files sent as base64 (`contentBase64`, contracts/agent-runs.md, "Files as base64"), read two
// ways: strictly, as write_file reads them, for what a card shows (`base64Size`); and loosely, any
// letter of either alphabet, for credentials, so no decoder finds text the check missed
// (`looseBase64Bytes`). crates/otterflo-policy/src/base64.rs reads them the same ways.

/** A letter of standard base64: A–Z, a–z, 0–9, + and /. */
const isBase64Char = (c) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2f;
/** Spaces, tabs and line breaks, which base64 may hold anywhere. */
const isSpace = (c) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/**
 * How many bytes `value` stands for when it is standard base64 (A–Z, a–z, 0–9, + and /; spaces
 * and line breaks anywhere; at most two `=` and only at the end; a multiple of four letters with
 * them), else -1. The rule write_file checks (apps/api/src/mcp/lib/file-bytes.ts).
 */
export function base64Size(value) {
  let count = 0;
  let padding = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (isSpace(c)) continue;
    if (c === 0x3d) {
      if (++padding > 2) return -1;
    } else if (padding > 0 || !isBase64Char(c)) {
      return -1;
    }
    count++;
  }
  if (count % 4 !== 0) return -1;
  return (count / 4) * 3 - padding;
}

/** The bytes of `value`, which `base64Size` read as standard base64. Node's decoder skips the spaces. */
export function base64Bytes(value) {
  return Buffer.from(value, 'base64');
}

/** A letter's six bits in either alphabet (`+` and `-`, `/` and `_`), or -1. */
function sixBits(c) {
  if (c >= 0x41 && c <= 0x5a) return c - 0x41;
  if (c >= 0x61 && c <= 0x7a) return c - 0x61 + 26;
  if (c >= 0x30 && c <= 0x39) return c - 0x30 + 52;
  if (c === 0x2b || c === 0x2d) return 62;
  if (c === 0x2f || c === 0x5f) return 63;
  return -1;
}

/**
 * The bytes `value` holds read as loosely as any decoder might: every letter of either base64
 * alphabet in turn, anything else (spaces, `=`, other characters) skipped, and the bits left at
 * the end dropped. The same bytes as `base64Bytes` for standard base64.
 */
export function looseBase64Bytes(value) {
  const out = new Uint8Array(Math.floor((value.length * 3) / 4) + 1);
  let length = 0;
  let bits = 0;
  let held = 0;
  for (let i = 0; i < value.length; i++) {
    const six = sixBits(value.charCodeAt(i));
    if (six < 0) continue;
    held = ((held << 6) | six) & 0xfff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[length++] = (held >> bits) & 0xff;
    }
  }
  return out.subarray(0, length);
}
