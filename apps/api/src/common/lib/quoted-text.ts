// Text one agent wrote, put in what another agent reads (contracts/agent-swarms.md, "Waiting and
// waking"): quoted line by line, so nothing in it can start a line of its own and pose as the
// person, as Otterflo or as the end of the quote. And names, labels and passages people, files and
// other services wrote, inside a line of Otterflo's own (contracts/agent-runs.md, "What a message is
// about"): between double quotes they can't close. Framework-free.
import { clipText } from './safe-text.js';

/** Line breaks of every kind a model, a terminal or a text splitter may take as a new line. */
const BREAKS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g;
/** Other control characters (tab stays): dropped. */
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/g;

/** The text quoted line by line: each line starts with "> ", an empty one is ">". */
export function quoted(text: string): string {
  return text
    .replace(CONTROLS, '')
    .split(BREAKS)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/** The text on one line: each line break and control character is a space. */
export function oneLine(text: string): string {
  return text.replace(BREAKS, ' ').replace(CONTROLS, ' ');
}

/** Double quotes in any script but the plain one: a reader may take each as the end of a quote. */
const DOUBLE_QUOTES = '\\u201c-\\u201f\\u00ab\\u00bb\\u2033\\u2036\\u301d-\\u301f\\uff02';
/** A backslash, and every double quote. */
const ESCAPED = new RegExp(`["\\\\${DOUBLE_QUOTES}]`);
/**
 * What nobody sees, and so could hide words or turn a line round: controls, formats, breaks,
 * fillers and variation selectors. The joiners and the emoji selector stay: scripts and emoji need them.
 */
const UNSEEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0d\uffa0\u{e0100}-\u{e01ef}]/u;

/** A character no one sees, as its code: `\u200b`. */
const asCode = (character: string): string =>
  character
    .split('')
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .join('');

/** One character inside double quotes: as it is, escaped, or as its code when no one sees it. */
function insideQuotes(character: string): string {
  if (character === '\n') return '\\n';
  if (character === '\t') return '\\t';
  if (ESCAPED.test(character)) return `\\${character}`;
  return UNSEEN.test(character) ? asCode(character) : character;
}

/**
 * The text between double quotes, on one line, at most `max` characters of it: nothing in it closes
 * the quote, starts a line or hides words, and it can be read back as it was.
 */
export function inQuotes(text: string, max: number): string {
  let out = '';
  for (const character of clipText(text.replace(BREAKS, '\n'), max)) {
    const next = insideQuotes(character);
    // Codes are longer than what they stand for: a text of little else ends early.
    if (out.length + next.length > max * 2) return `"${out}…"`;
    out += next;
  }
  return `"${out}"`;
}

/** A name or a label in double quotes: its line breaks are spaces, and spaces in a row are one. */
export function nameInQuotes(name: string, max = 200): string {
  return inQuotes(oneLine(name).replace(/\s+/g, ' ').trim(), max);
}

/**
 * A path that can't be taken for anything but a path: letters, digits, the marks names are made of,
 * single spaces, and dots with no space after them (a sentence has them).
 */
const PLAIN_PATH = /^\/(?:[\p{L}\p{M}\p{N}\p{Pd}_+&@#'()[\]~=%$/]|\.(?! )|(?<! ) (?! ))*$/u;

/** A workspace path in a line of Otterflo's own: as it is, so tools take it, and in quotes when its names hold anything else. */
export function pathInLine(path: string): string {
  return PLAIN_PATH.test(path) ? path : inQuotes(path, 4096);
}

/** An id in a line of Otterflo's own: as it is when it has only an id's characters, else in quotes. */
export function idInLine(id: string): string {
  return /^[A-Za-z0-9][A-Za-z0-9._:/@#+=~-]*$/.test(id) ? id : inQuotes(id, 300);
}

const EVERY_UNSEEN = new RegExp(UNSEEN.source, 'gu');

/** The text on one line, single spaced, without what nobody sees in it: for a card or a row that shows it as it is, not in quotes. */
export const seenLine = (text: string): string => oneLine(text).replace(EVERY_UNSEEN, '').replace(/\s+/g, ' ').trim();

/** What a person may read as a double quote: those of any script, the ornaments that look like them, and single ones in a row. */
const READS_AS_QUOTE = new RegExp(`[${DOUBLE_QUOTES}\\u275d\\u275e]|['\`\\u00b4\\u2018-\\u201b\\u2032\\u2035]{2,}`, 'g');

/** Words for between the curly quotes of a card: whatever reads as a double quote in them is a plain one, so nothing in them looks like the end. */
export const insideCurly = (text: string): string => text.replace(READS_AS_QUOTE, '"');

/** The shortest a text is cut to before a value counts as too long to show. */
const SHORTEST_TEXT = 16;

/** The value with each of its texts at most `max` characters. */
function withTexts(value: unknown, max: number): unknown {
  if (typeof value === 'string') return clipText(value, max);
  if (Array.isArray(value)) return value.map((item) => withTexts(item, max));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withTexts(item, max)]));
  return value;
}

/**
 * A value as JSON on one line of Otterflo's own, at most `max` characters, for what an agent may
 * send a tool again: no text in it can end early or start a line, and what no one sees is its code.
 * When it is longer, its longest texts are cut (`cut`); null when that isn't enough.
 */
export function jsonInLine(value: unknown, max: number): { json: string; cut: boolean } | null {
  const line = (shown: unknown) => (JSON.stringify(shown) ?? 'null').replace(EVERY_UNSEEN, asCode);
  const whole = line(value);
  if (whole.length <= max) return { json: whole, cut: false };
  let best = line(withTexts(value, SHORTEST_TEXT));
  if (best.length > max) return null;
  for (let low = SHORTEST_TEXT + 1, high = max; low <= high; ) {
    const middle = Math.floor((low + high) / 2);
    const shorter = line(withTexts(value, middle));
    if (shorter.length <= max) [best, low] = [shorter, middle + 1];
    else high = middle - 1;
  }
  return { json: best, cut: true };
}
