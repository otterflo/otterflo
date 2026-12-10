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
/**
 * Objects and lists at this depth or deeper (the input itself is at 0) become "…". Real inputs nest
 * far less (a filter of nested and/or groups, a page of blocks); MAX_INPUT_BYTES bounds the size.
 */
export const MAX_INPUT_DEPTH = 32;
/**
 * Words that name a secret anywhere in a key, once it is folded (`foldKey`) and its separators are
 * gone: `accessToken`, `db_password`, `x-api-key`, `apiKeys` and `CLIENT_SECRET` all hold one.
 */
export const SECRET_WORDS = Object.freeze([
  'password',
  'passwd',
  'passphrase',
  'token',
  'secret',
  'apikey',
  'credential',
  'cookie',
  'authorization',
  'privatekey',
  'bearer',
]);
/** Ordinary words that hold a secret word, read as no secret: `tokenizer`, `secretary`. Longest first. */
export const ORDINARY_WORDS = Object.freeze(['tokenization', 'tokenized', 'tokenizer', 'tokenize', 'secretariat', 'secretary']);
/** Words that end in `pass` and name no secret. Any other word that is or ends in `pass` does (`pass`, `userpass`). */
export const PASS_WORDS = Object.freeze(['bypass', 'compass', 'encompass', 'overpass', 'underpass', 'surpass', 'trespass']);
/** A key longer than this, before or after folding, has its value removed unread: nothing past it goes unchecked. */
export const MAX_KEY_CHARS = 4096;
/** How much of a key is split into words for the `pass` rule. */
export const MAX_WORD_CHARS = 256;
/** What a secret's value becomes. */
export const REMOVED = '[removed]';
/** What an input becomes when even its shortest form is over MAX_INPUT_BYTES. */
export const TOO_LARGE_NOTE = 'The input was too large to show.';

/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';
const FLAG = 'inputTruncated';
const CUT = '…';
const MIB = 1024 * 1024;
const INVISIBLE = /[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g;
const SEPARATORS = /[ _.\-\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g;
const MARKS = /\p{M}/gu;

/**
 * A key as the secret rule reads it: compatibility-decomposed (NFKD, so fullwidth letters, `ſ` and
 * accented letters come apart), lowered with Unicode's rules, and without combining marks
 * (\p{M}): `ＰＡＳＳＷＯＲＤ`, `paſsword`, `pásswörd` and `CREDENTİAL` are plain letters.
 */
export function foldKey(text) {
  return text.normalize('NFKD').toLowerCase().replace(MARKS, '');
}

/** Whether `text` holds more than `max` characters (code points), read only as far as it takes. */
function longerThan(text, max) {
  if (text.length <= max) return false;
  if (text.length > max * 2) return true;
  let count = 0;
  for (const _character of text) if (++count > max) return true;
  return false;
}

/** The first `max` characters of `text`, read only as far as it takes. */
function firstCharacters(text, max) {
  if (text.length <= max) return text;
  let out = '';
  let count = 0;
  for (const character of text) {
    if (count++ === max) break;
    out += character;
  }
  return out;
}

const UPPERCASE = /\p{Uppercase}/u;
const LOWERCASE = /\p{Lowercase}/u;
const NUMBER = /\p{N}/u;
const ALPHABETIC = /\p{Alphabetic}/u;

/**
 * A character's kind for splitting a key: `U` uppercase, `L` lowercase, `D` a digit or other number,
 * `A` another letter, `S` anything else, which separates. The Unicode properties Rust's
 * `is_uppercase`, `is_lowercase`, `is_numeric` and `is_alphabetic` read, in that order.
 */
function kindOf(character) {
  const code = character.codePointAt(0);
  if (code < 0x80) {
    if (code >= 0x41 && code <= 0x5a) return 'U';
    if (code >= 0x61 && code <= 0x7a) return 'L';
    if (code >= 0x30 && code <= 0x39) return 'D';
    return 'S';
  }
  if (UPPERCASE.test(character)) return 'U';
  if (LOWERCASE.test(character)) return 'L';
  if (NUMBER.test(character)) return 'D';
  if (ALPHABETIC.test(character)) return 'A';
  return 'S';
}

/**
 * A key's words, each folded (`foldKey`): its runs of letters and digits, split again before an
 * uppercase letter after a lowercase one (`userPass`), before the last of a run of uppercase
 * letters followed by a lowercase one (`DBPass`: DB, Pass), and between digits and letters
 * (`pass2`: pass, 2).
 */
export function keyWords(key) {
  const characters = Array.from(key);
  const kinds = characters.map(kindOf);
  const words = [];
  let word = '';
  const endWord = () => {
    if (word) words.push(foldKey(word));
    word = '';
  };
  for (let i = 0; i < characters.length; i++) {
    const kind = kinds[i];
    if (kind === 'S') {
      endWord();
      continue;
    }
    const before = kinds[i - 1];
    const after = kinds[i + 1];
    if (word && ((before === 'L' && kind === 'U') || (before === 'U' && kind === 'U' && after === 'L') || (before === 'D') !== (kind === 'D'))) endWord();
    word += characters[i];
  }
  endWord();
  return words;
}

/**
 * How a key names a secret: `secret`, `token` when `token` is all it holds, or null. A key holds a
 * secret word anywhere once folded and rid of separators (`_ - .`, spaces, soft hyphens and
 * zero-width characters), ordinary words aside (`ORDINARY_WORDS`). `pass` counts only as a word of
 * its own among the first MAX_WORD_CHARS characters' words, or as the end of one (`userpass`) that
 * isn't an ordinary word (`PASS_WORDS`). A key longer than MAX_KEY_CHARS, before or after folding,
 * is a secret unread.
 */
export function secretKind(key) {
  if (longerThan(key, MAX_KEY_CHARS)) return 'secret';
  const folded = foldKey(key).replace(SEPARATORS, '');
  if (longerThan(folded, MAX_KEY_CHARS)) return 'secret';
  let plain = folded;
  for (const word of ORDINARY_WORDS) plain = plain.replaceAll(word, '|');
  const found = SECRET_WORDS.filter((word) => plain.includes(word));
  if (found.some((word) => word !== 'token')) return 'secret';
  const words = keyWords(firstCharacters(key, MAX_WORD_CHARS).replace(INVISIBLE, ''));
  if (words.some((word) => word === 'pass' || (word.endsWith('pass') && !PASS_WORDS.includes(word)))) return 'secret';
  return found.length ? 'token' : null;
}

/** Whether a key names a secret, `token` alone included. */
export function namesSecret(key) {
  return secretKind(key) !== null;
}

/**
 * Whether the value under `key` is removed. A key whose only secret word is `token` keeps a number
 * or a boolean (`max_tokens: 4096`, `tokens_used: 3`): those count tokens. Any other value goes.
 */
export function hidesValue(key, value) {
  const kind = secretKind(key);
  return kind === 'secret' || (kind === 'token' && typeof value !== 'number' && typeof value !== 'boolean');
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

/** The Office files write_file takes, which are zip archives: their own type when the name says so. */
const ZIP_TYPES = new Map([
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
]);

/** A name's extension, its A–Z lowered, or ''. */
const extensionOf = (name) => (name && name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).replace(/[A-Z]/g, (letter) => letter.toLowerCase()) : '');

/**
 * A file's type by its first bytes: the images a card can name, PDF and zip, else octet-stream. A
 * zip named as a Word, Excel or PowerPoint file (`name`) is that.
 */
export function sniffMediaType(bytes, name = null) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(bytes, ascii('%PDF-'))) return 'application/pdf';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return ZIP_TYPES.get(extensionOf(name)) ?? 'application/zip';
  return 'application/octet-stream';
}

/** "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]": a file that isn't text, never its bytes. */
export function binarySummary(path, bytes) {
  const name = typeof path === 'string' ? (path.split('/').filter(Boolean).pop() ?? null) : null;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return `[a binary file: ${name ? `${name}, ` : ''}${sizeWords(bytes.length)}, ${sniffMediaType(bytes, name)}, sha256 ${hash}]`;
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
  if (!isText(bytes)) return { ...input, [BASE64_KEY]: binarySummary(Object.hasOwn(input, 'path') ? input.path : null, bytes) };
  if (Object.hasOwn(input, 'content')) return input;
  const { [BASE64_KEY]: _file, ...rest } = input;
  return { ...rest, content: bytes.toString('utf8') };
}

/**
 * An object's entries under the keys they are stored under: NUL dropped, lone surrogates replaced.
 * Two keys that end up the same keep the one first in code point order (each language walks
 * objects in its own order, so the choice may not depend on it), and the input is marked as cut.
 */
function safeEntries(object, state) {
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
  return [...byKey].map(([key, { value }]) => [key, value]);
}

/** An object's entries a card keeps: `safeEntries`, at most MAX_INPUT_KEYS of them, the first in code point order. */
function keptEntries(object, state) {
  const entries = safeEntries(object, state);
  if (entries.length <= MAX_INPUT_KEYS) return entries;
  state.cut = true;
  const first = new Set(
    entries
      .map(([key]) => key)
      .sort(compareCodePoints)
      .slice(0, MAX_INPUT_KEYS),
  );
  return entries.filter(([key]) => first.has(key));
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
      if (hidesValue(key, item)) return [key, { fixed: REMOVED }];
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
  // Keys as they are stored, before anything reads them, so a second pass reads the same keys.
  const shape = { cut: false };
  let input = Object.fromEntries(safeEntries(object, shape));
  if (Object.hasOwn(input, FLAG) && input[FLAG] === true) {
    shape.cut = true;
    const { [FLAG]: _flag, ...rest } = input;
    input = rest;
  }
  const prepared = prepare(withFileShown(input), 0, shape);
  const within = (limit) => {
    const state = { cut: shape.cut };
    const out = cutTo(prepared, limit, state);
    return state.cut ? { ...out, [FLAG]: true } : out;
  };
  const fits = (value) => Buffer.byteLength(JSON.stringify(value)) <= MAX_INPUT_BYTES;
  const whole = within(MAX_INPUT_BYTES);
  if (fits(whole)) return whole;
  // Strings of one character first: when even those don't fit, nothing will.
  let best = within(1);
  if (!fits(best)) return { note: TOO_LARGE_NOTE, [FLAG]: true };
  // Then the longest length that still fits.
  let shortest = 2;
  let longest = MAX_INPUT_BYTES - 1;
  while (shortest <= longest) {
    const limit = Math.floor((shortest + longest) / 2);
    const candidate = within(limit);
    if (fits(candidate)) {
      best = candidate;
      shortest = limit + 1;
    } else {
      longest = limit - 1;
    }
  }
  return best;
}
