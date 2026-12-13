// Text shaped like an Anthropic credential (contracts/agent-runs.md, "A person's cloud machine",
// "Hardening"): `sk-ant-` and the letters, digits, `_` and `-` that follow it never leave a
// person's cloud machine through Otterflo. The API refuses MCP calls holding it
// (apps/api/src/machines/lib/anthropic-tokens.ts); the runner masks it in a machine run's events
// and refuses pushes adding it (apps/runner/src/machines.rs), with crates/otterflo-policy
// (src/tokens.rs). Both pass every case in cases/credentials.json.
import { looseBase64Bytes } from './base64.js';
import { compareCodePoints } from './text.js';

/** What every Anthropic credential starts with (`sk-ant-oat01-…`, `sk-ant-ort01-…`, `sk-ant-api03-…`). */
export const TOKEN_PREFIX = 'sk-ant-';
/** What a credential is masked with. */
export const TOKEN_MASK = '[Anthropic credential]';
/** Objects and lists deeper than this (the value itself is at 0) can't be checked: they count as holding one. */
export const MAX_TOKEN_DEPTH = 32;

const HOLDS = /sk-ant-[A-Za-z0-9_-]/;
const TOKEN = /sk-ant-[A-Za-z0-9_-]+/g;
/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';
const CUT = '…';

/** Text as it is stored: NUL is dropped from every string first, so `sk-\u0000ant-…` is one too. */
const withoutNul = (text) => (text.includes('\u0000') ? text.replaceAll('\u0000', '') : text);

/**
 * Whether `text` holds token-shaped text: the prefix, then at least one letter, digit, `_` or `-`,
 * read as the text will be stored, without NUL.
 */
export function holdsAnthropicToken(text) {
  const stored = withoutNul(text);
  return stored.includes(TOKEN_PREFIX) && HOLDS.test(stored);
}

/**
 * `text` with every token-shaped run replaced by TOKEN_MASK, read without NUL: text holding one
 * comes back without NUL, as it would be stored; text holding none comes back as it was. The
 * prefix alone stays.
 */
export function maskAnthropicTokens(text) {
  if (!holdsAnthropicToken(text)) return text;
  return withoutNul(text).replace(TOKEN, TOKEN_MASK);
}

/** A byte a token goes on with: an ASCII letter or digit, `_` or `-`. */
const isTokenByte = (byte) => (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a) || (byte >= 0x30 && byte <= 0x39) || byte === 0x5f || byte === 0x2d;

/**
 * Whether bytes (a file's) hold token-shaped text: the prefix's bytes, then a token byte, with
 * NUL bytes skipped, so text stored with NUL between its letters (UTF-16, for one) counts too.
 */
export function bytesHoldAnthropicToken(bytes) {
  let buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.includes(0)) buffer = Buffer.from(buffer.filter((byte) => byte !== 0));
  for (let at = buffer.indexOf(TOKEN_PREFIX, 0, 'latin1'); at !== -1; at = buffer.indexOf(TOKEN_PREFIX, at + 1, 'latin1')) {
    const next = buffer[at + TOKEN_PREFIX.length];
    if (next !== undefined && isTokenByte(next)) return true;
  }
  return false;
}

/**
 * Whether a file sent as base64 holds one: in its letters, or in the bytes any decoder could read
 * from them, with `=` skipped or with each run of `=` ending a piece (`looseBase64Bytes`).
 */
const fileHoldsToken = (base64) =>
  holdsAnthropicToken(base64) || bytesHoldAnthropicToken(looseBase64Bytes(base64)) || bytesHoldAnthropicToken(looseBase64Bytes(base64, true));

/**
 * `token` when a string or an object key in `value` holds token-shaped text, or a file sent as
 * base64 does (`contentBase64`, its letters or its bytes); else `too_deep` when an object or list
 * lies deeper than MAX_TOKEN_DEPTH, which is never passed unchecked; else null. A token found
 * anywhere wins over depth, whatever order the walk takes.
 */
export function anthropicTokenFinding(value) {
  let tooDeep = false;
  const holds = (item, depth) => {
    if (typeof item === 'string') return holdsAnthropicToken(item);
    if (item === null || typeof item !== 'object') return false;
    if (depth > MAX_TOKEN_DEPTH) {
      tooDeep = true;
      return false;
    }
    if (Array.isArray(item)) return item.some((each) => holds(each, depth + 1));
    return Object.entries(item).some(
      ([key, each]) => holdsAnthropicToken(key) || (key === BASE64_KEY && typeof each === 'string' ? fileHoldsToken(each) : holds(each, depth + 1)),
    );
  };
  if (holds(value, 0)) return 'token';
  return tooDeep ? 'too_deep' : null;
}

/** Whether `value` may hold token-shaped text: `anthropicTokenFinding` found any, or couldn't look everywhere. */
export function valueHoldsAnthropicToken(value) {
  return anthropicTokenFinding(value) !== null;
}

/**
 * `value` with token-shaped text masked in every string and key; a file sent as base64 holding
 * one (`contentBase64`, its letters or its bytes) masked whole; and any object or list deeper than
 * MAX_TOKEN_DEPTH replaced by "…", never passed unchecked. Two keys masked alike keep the one
 * first in code point order.
 */
export function maskAnthropicTokensIn(value) {
  const mask = (item, depth) => {
    if (typeof item === 'string') return maskAnthropicTokens(item);
    if (item === null || typeof item !== 'object') return item;
    if (depth > MAX_TOKEN_DEPTH) return CUT;
    if (Array.isArray(item)) return item.map((each) => mask(each, depth + 1));
    const byKey = new Map();
    for (const [original, each] of Object.entries(item)) {
      const key = maskAnthropicTokens(original);
      const seen = byKey.get(key);
      if (seen && compareCodePoints(seen.original, original) <= 0) continue;
      byKey.set(key, { original, each });
    }
    return Object.fromEntries(
      [...byKey].map(([key, { original, each }]) => [
        key,
        original === BASE64_KEY && typeof each === 'string' ? (fileHoldsToken(each) ? TOKEN_MASK : each) : mask(each, depth + 1),
      ]),
    );
  };
  return mask(value, 0);
}
