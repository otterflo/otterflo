// A tool call's input as approval cards show and store it, and as the built-in agent sends its
// steps' input: secrets removed, files sent as base64 shown as text or summed up, and at most
// 64 KiB of JSON, flagged when anything was cut. The rule is README.md's; the runner and the Mac
// app apply crates/otterflo-policy (src/redact.rs), and both pass every case in
// cases/redaction.json.
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { base64Bytes, base64Size } from './base64.js';
import { clipped, compareCodePoints, safeText } from './text.js';

/** The most of a tool's input a card keeps: UTF-8 bytes of compact JSON. */
export const MAX_INPUT_BYTES = 64 * 1024;
/** The most items kept from one list. */
export const MAX_INPUT_ITEMS = 500;
/** The most keys kept from one object. */
export const MAX_INPUT_KEYS = 200;
/** Objects and lists at this depth or deeper (the input itself is at 0) become "…". */
export const MAX_INPUT_DEPTH = 8;
/** A key that holds one of these, its A–Z made a–z, names a secret: its value is removed. */
export const SECRET_WORDS = Object.freeze([
  'pass',
  'secret',
  'token',
  'apikey',
  'api_key',
  'api-key',
  'authorization',
  'cookie',
  'credential',
  'privatekey',
  'private_key',
  'private-key',
]);
/** What a secret's value becomes. */
export const REMOVED = '[removed]';
/** What an input becomes when even its shortest form is over MAX_INPUT_BYTES. */
export const TOO_LARGE_NOTE = 'The input was too large to show.';

/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';
const CUT = '…';
const MIB = 1024 * 1024;

/** Whether a key names a secret. Only A–Z are lowered, so every implementation reads a key alike. */
export function namesSecret(key) {
  const lower = key.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return SECRET_WORDS.some((word) => lower.includes(word));
}

/** "48 KB", "3.0 MB", "12 MB": halves round up, in whole numbers, so both languages agree. */
export function sizeWords(bytes) {
  if (bytes >= 10 * MIB) return `${Math.floor((bytes + MIB / 2) / MIB)} MB`;
  if (bytes >= MIB) {
    const tenths = Math.floor((bytes * 10 + MIB / 2) / MIB);
    return `${Math.floor(tenths / 10)}.${tenths % 10} MB`;
  }
  return `${Math.max(1, Math.floor((bytes + 512) / 1024))} KB`;
}

const startsWith = (bytes, head, at = 0) => bytes.length >= at + head.length && head.every((byte, i) => bytes[at + i] === byte);
const ascii = (text) => Array.from(text, (character) => character.charCodeAt(0));

/** A file's type by its first bytes: the images a card can name, PDF and zip, else octet-stream. */
export function sniffMediaType(bytes) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(bytes, ascii('%PDF-'))) return 'application/pdf';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'application/zip';
  return 'application/octet-stream';
}

/** "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]": a file that isn't text, never its bytes. */
export function binarySummary(path, bytes) {
  const name = typeof path === 'string' ? (path.split('/').filter(Boolean).pop() ?? null) : null;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return `[a binary file: ${name ? `${name}, ` : ''}${sizeWords(bytes.length)}, ${sniffMediaType(bytes)}, sha256 ${hash}]`;
}

/** Whether bytes are text: UTF-8 with no NUL, as a text file's are. */
const isText = (bytes) => bytes.indexOf(0) === -1 && isUtf8(bytes);

/**
 * The input's own file (write_file's `contentBase64`) as a card shows it: text as `content`, cut
 * as text is, so a card for more than it shows can't be allowed unseen; other bytes by their name,
 * size, type and a short hash. An input with a `content` of its own keeps it, and its file shows
 * as its letters: the file never takes another value's place. Anything but standard base64 is text.
 */
function withFileShown(input) {
  const base64 = Object.hasOwn(input, BASE64_KEY) ? input[BASE64_KEY] : undefined;
  if (typeof base64 !== 'string' || base64Size(base64) < 0) return input;
  const bytes = base64Bytes(base64);
  if (!isText(bytes)) return { ...input, [BASE64_KEY]: binarySummary(input.path, bytes) };
  if (Object.hasOwn(input, 'content')) return input;
  const { [BASE64_KEY]: _file, ...rest } = input;
  return { ...rest, content: bytes.toString('utf8') };
}

/**
 * An object's entries under the keys a card keeps: keys made safe (two that end up the same keep
 * the one first in code point order), and at most MAX_INPUT_KEYS of them, the first in code point
 * order. Each language walks objects in its own order, so neither choice may depend on it.
 */
function keptEntries(object, state) {
  const byKey = new Map();
  for (const [original, value] of Object.entries(object)) {
    const key = safeText(original);
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, { original, value });
    } else {
      state.cut = true;
      if (compareCodePoints(original, seen.original) < 0) byKey.set(key, { original, value });
    }
  }
  let kept = [...byKey];
  if (kept.length > MAX_INPUT_KEYS) {
    state.cut = true;
    const first = new Set(
      kept
        .map(([key]) => key)
        .sort(compareCodePoints)
        .slice(0, MAX_INPUT_KEYS),
    );
    kept = kept.filter(([key]) => first.has(key));
  }
  return kept.map(([key, { value }]) => [key, value]);
}

/**
 * What doesn't change with the length strings are cut to, worked out once for every try: secrets
 * removed, files deeper than the input's own summed up, and objects, lists and depths cut to
 * size. Notes in `shape` when anything went. A string waits as `{ text }`; text never cut, as
 * `{ fixed }`.
 */
function prepare(value, depth, shape) {
  if (typeof value === 'string') return { text: value };
  if (value === null || typeof value !== 'object') return { as: value };
  if (depth >= MAX_INPUT_DEPTH) {
    shape.cut = true;
    return { fixed: CUT };
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_INPUT_ITEMS) shape.cut = true;
    return { list: value.slice(0, MAX_INPUT_ITEMS).map((item) => prepare(item, depth + 1, shape)) };
  }
  return {
    object: keptEntries(value, shape).map(([key, item]) => {
      if (namesSecret(key)) return [key, { fixed: REMOVED }];
      // A file deeper than the input's own (withFileShown): its size, never its bytes, so a card for one is never cut.
      const size = key === BASE64_KEY && depth > 0 && typeof item === 'string' ? base64Size(item) : -1;
      return [key, size >= 0 ? { fixed: `[a binary file of ${sizeWords(size)}]` } : prepare(item, depth + 1, shape)];
    }),
  };
}

/** A prepared value with every string at most `limit` characters. Notes in `state` when one was cut. */
function cutTo(node, limit, state) {
  if ('text' in node) {
    const [text, cut] = clipped(node.text, limit);
    if (cut) state.cut = true;
    return text;
  }
  if ('fixed' in node) return node.fixed;
  if ('as' in node) return node.as;
  if ('list' in node) return node.list.map((item) => cutTo(item, limit, state));
  return Object.fromEntries(node.object.map(([key, item]) => [key, cutTo(item, limit, state)]));
}

const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));

/**
 * A copy of a tool's input that is safe to show and store: secret-named keys' values removed, a
 * file sent as base64 shown as text or summed up, and as much of the rest as fits in
 * MAX_INPUT_BYTES of JSON. When anything was cut it carries `inputTruncated: true`, so a card can
 * say the person isn't seeing everything, and refuse to allow it unseen; an input a harness cut
 * keeps its own. Input that isn't an object comes back as `{ value }`; none, as `{}`. Running it
 * again on what it returns changes nothing.
 */
export function redactInput(given) {
  const object = given === undefined || given === null ? {} : typeof given === 'object' && !Array.isArray(given) ? given : { value: given };
  const harnessCut = Object.hasOwn(object, 'inputTruncated') && object.inputTruncated === true;
  let input = object;
  if (harnessCut) {
    const { inputTruncated: _flag, ...rest } = object;
    input = rest;
  }
  const shape = { cut: harnessCut };
  const prepared = prepare(withFileShown(input), 0, shape);
  const within = (limit) => {
    const state = { cut: shape.cut };
    const out = cutTo(prepared, limit, state);
    return state.cut ? { ...out, inputTruncated: true } : out;
  };
  const whole = within(MAX_INPUT_BYTES);
  if (bytesOf(whole) <= MAX_INPUT_BYTES) return whole;
  // Cut long strings to the longest length that still fits.
  let shortest = 1;
  let longest = MAX_INPUT_BYTES - 1;
  let best = null;
  while (shortest <= longest) {
    const limit = Math.floor((shortest + longest) / 2);
    const candidate = within(limit);
    if (bytesOf(candidate) <= MAX_INPUT_BYTES) {
      best = candidate;
      shortest = limit + 1;
    } else {
      longest = limit - 1;
    }
  }
  return best ?? { note: TOO_LARGE_NOTE, inputTruncated: true };
}
