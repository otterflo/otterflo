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
 * Words that name a secret anywhere in a key, once it is folded (`secretKind`) and all but its letters and digits are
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
/**
 * The most characters folding may make for one input, all its keys together. Once spent, every key
 * not yet read has its value removed unread, so a hostile input costs at most this much folding.
 */
export const FOLD_BUDGET = 2_000_000;
/**
 * Words that make `token` a number of tokens when they stand next to it (`max_token`,
 * `token_count`); `tokens` alone reads so too (`input_tokens`). Only such a key keeps a number or a
 * boolean under it.
 */
export const COUNT_WORDS = Object.freeze([
  'max',
  'min',
  'num',
  'count',
  'total',
  'used',
  'usage',
  'limit',
  'budget',
  'remaining',
  'input',
  'output',
  'prompt',
  'completion',
  'cached',
  'reasoning',
]);
/** What a secret's value becomes. */
export const REMOVED = '[removed]';
/** What an input becomes when even its shortest form is over MAX_INPUT_BYTES. */
export const TOO_LARGE_NOTE = 'The input was too large to show.';

/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';
const FLAG = 'inputTruncated';
const CUT = '…';
const MIB = 1024 * 1024;
const MARK = /\p{M}/u;
const LETTER_OR_DIGIT = /[\p{Alphabetic}\p{N}]/u;
const UPPERCASE = /\p{Uppercase}/u;
const LOWERCASE = /\p{Lowercase}/u;
const NUMBER = /\p{N}/u;
const ALPHABETIC = /\p{Alphabetic}/u;
/** Format characters no one sees in a key: they never split it into words. */
const INVISIBLE = /^[­͏؜᠎​-‏‪-‮⁠-⁤⁦-⁯﻿]$/;
const SECRET = new Set(SECRET_WORDS);
const COUNT = new Set(COUNT_WORDS);
const PASS = new Set(PASS_WORDS);
/** Where a word of the rule can start: the first letters of the secret and ordinary words. */
const STARTS = new Set([...SECRET_WORDS, ...ORDINARY_WORDS].map((word) => word[0]));

/**
 * A character's kind for splitting a key into words: `U` uppercase, `L` lowercase, `D` a digit or
 * other number, `A` another letter, `S` anything else. The Unicode properties Rust's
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
 * One character folded, as the rule reads keys: compatibility-decomposed (NFKD, so fullwidth letters,
 * `ſ` and accented letters come apart), each part lowered with Unicode's rules, combining marks
 * dropped (`İ` is `i`). Character by character, so folding can stop at any point.
 */
function foldCharacter(character) {
  const code = character.codePointAt(0);
  if (code < 0x80) return [code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 32) : character];
  const out = [];
  for (const part of character.normalize('NFKD')) {
    for (const lowered of part.toLowerCase()) if (!MARK.test(lowered)) out.push(lowered);
  }
  return out;
}

const isLetterOrDigit = (character) => {
  const code = character.codePointAt(0);
  if (code < 0x80) return (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a);
  return LETTER_OR_DIGIT.test(character);
};

/** Whether `text` holds more than `max` characters (code points), read only as far as it takes. */
function longerThan(text, max) {
  if (text.length <= max) return false;
  if (text.length > max * 2) return true;
  let count = 0;
  for (const _character of text) if (++count > max) return true;
  return false;
}

/** A fresh budget for one input: FOLD_BUDGET characters of folding. */
export function foldBudget(left = FOLD_BUDGET) {
  return { left };
}

/**
 * How a key names a secret, read in one pass, at most FOLD_BUDGET characters of folding per input
 * (`budget`, shared by its keys): `secret`; `count` (`token` is its only secret word and it reads
 * as a number of tokens); `token` (`token` is its only secret word); or null.
 *
 * - The key is folded one character at a time, as `foldCharacter` folds them. A key longer than
 *   MAX_KEY_CHARS, before or after folding, or one met once the budget is spent, is a secret unread.
 * - Its letters and digits, all else dropped (`_ - . : /`, spaces, dashes, format characters),
 *   hold a secret word anywhere (`SECRET_WORDS`), ordinary words aside (`ORDINARY_WORDS`). One
 *   scan reads them: at each place an ordinary word is passed over whole, else every secret word
 *   starting there counts.
 * - Its words split at what isn't a letter or digit (format characters and marks aside), before an
 *   uppercase letter after a lowercase one (`userPass`), before the last of a run of uppercase
 *   letters followed by a lowercase one (`DBPass`), and between digits and letters (`pass2`). A
 *   word that is or ends in `pass` is a secret, the words of `PASS_WORDS` aside.
 */
export function secretKind(key, budget = foldBudget()) {
  if (budget.left <= 0 || longerThan(key, MAX_KEY_CHARS)) return 'secret';
  let letters = '';
  let made = 0;
  const words = [];
  let word = '';
  let before = null;
  let pass = false;
  const endWord = () => {
    if (!word) return;
    words.push(word);
    if (word === 'pass' || (word.endsWith('pass') && !PASS.has(word))) pass = true;
    word = '';
  };
  const characterAt = (i) => (i < key.length ? String.fromCodePoint(key.codePointAt(i)) : null);
  let next = characterAt(0);
  let nextKind = next === null ? 'S' : kindOf(next);
  for (let i = 0; next !== null; ) {
    const character = next;
    const kindHere = nextKind;
    i += character.length;
    next = characterAt(i);
    nextKind = next === null ? 'S' : kindOf(next);
    const code = character.charCodeAt(0);
    // ASCII folds to itself, lowered: no arrays for the common case.
    const folded = code < 0x80 ? null : foldCharacter(character);
    const count = folded === null ? 1 : folded.length;
    made += count;
    budget.left -= count;
    if (budget.left < 0) {
      budget.left = 0;
      return 'secret';
    }
    if (made > MAX_KEY_CHARS) return 'secret';
    const kept = folded === null ? (kindHere === 'S' ? '' : kindHere === 'U' ? String.fromCharCode(code + 32) : character) : folded.filter(isLetterOrDigit).join('');
    if (!kept) {
      // A mark or a format character joins what is either side of it; anything else separates.
      if (count && !INVISIBLE.test(character)) {
        endWord();
        before = null;
      }
      continue;
    }
    const kind = kindHere === 'S' ? 'A' : kindHere;
    if (word && ((before === 'L' && kind === 'U') || (before === 'U' && kind === 'U' && nextKind === 'L') || (before === 'D') !== (kind === 'D'))) endWord();
    word += kept;
    letters += kept;
    before = kind;
  }
  endWord();
  if (pass) return 'secret';
  let token = false;
  for (let i = 0; i < letters.length; ) {
    if (!STARTS.has(letters[i])) {
      i++;
      continue;
    }
    const ordinary = ORDINARY_WORDS.find((word) => letters.startsWith(word, i));
    if (ordinary) {
      i += ordinary.length;
      continue;
    }
    for (const word of SECRET) {
      if (!letters.startsWith(word, i)) continue;
      if (word !== 'token') return 'secret';
      token = true;
    }
    i++;
  }
  if (!token) return null;
  const counted = words.some((word, i) => word === 'tokens' || (word === 'token' && (COUNT.has(words[i - 1]) || COUNT.has(words[i + 1]))));
  return counted ? 'count' : 'token';
}

/** Whether a key names a secret, `token` alone included. */
export function namesSecret(key) {
  return secretKind(key) !== null;
}

/**
 * Whether the value under `key` is removed. A key whose only secret word is `token` and that reads
 * as a number of tokens (`max_tokens`, `token_count`, `input_tokens`) keeps a number or a boolean
 * under it; any other value goes, and so does any value under any other secret-named key.
 */
export function hidesValue(key, value, budget = foldBudget()) {
  const kind = secretKind(key, budget);
  if (kind === null) return false;
  return !(kind === 'count' && (typeof value === 'number' || typeof value === 'boolean'));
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
  const entries = keptEntries(value, shape);
  // Keys are read in code point order, depth first, so the folding budget runs out at the same key
  // in every language. The card keeps the object's own order.
  const order = entries.map((_entry, i) => i).sort((a, b) => compareCodePoints(entries[a][0], entries[b][0]));
  const nodes = new Array(entries.length);
  for (const i of order) {
    const [key, item] = entries[i];
    if (hidesValue(key, item, shape.budget)) {
      nodes[i] = [key, { fixed: REMOVED }];
      continue;
    }
    // A file deeper than the input's own (withFileShown): its size, never its bytes, so a card for one is never cut.
    const size = key === BASE64_KEY && depth > 0 && typeof item === 'string' ? base64Size(item) : -1;
    nodes[i] = [key, size >= 0 ? { fixed: `[a binary file of ${sizeWords(size)}]` } : prepare(item, depth + 1, shape)];
  }
  return { object: nodes };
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
  const shape = { cut: false, budget: foldBudget() };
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
