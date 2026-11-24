// Text as the search index stores it (contracts/search.md, "Index"). Framework-free.
//
// Postgres `text` refuses NUL, and a lone surrogate turns into garbage, so text goes through
// safeText first. Lengths are cut on code points, never inside a character. Words are runs of
// letters, combining marks and digits; everything else is a separator, in documents and queries
// alike, so `plan.md`, `plan-md` and `plan md` index the same words.
import { safeText } from '../../common/lib/safe-text.js';

/** A part of a long text is at most this many UTF-16 code units. */
export const MAX_PART_CHARS = 16_384;
/** At most this many code points of one thing's text are indexed (about 1 MiB). */
export const MAX_TEXT_CHARS = 1024 * 1024;
/** How far back from a part's end a whitespace is looked for, to cut there. */
const CUT_SEARCH = 1024;

export const WORD_CHAR = '\\p{L}\\p{M}\\p{N}';
const SEPARATORS = new RegExp(`[^${WORD_CHAR}]+`, 'gu');

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;
const isSpace = (code: number) => code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09;

/** At most `max` code points of `text`, cut without breaking a character. */
export function cutCodePoints(text: string, max: number): string {
  // A string's UTF-16 length is never less than its code point count.
  if (text.length <= max) return text;
  let points = 0;
  for (let i = 0; i < text.length; i++) {
    if (points === max) return text.slice(0, i);
    if (isHighSurrogate(text.charCodeAt(i)) && i + 1 < text.length && isLowSurrogate(text.charCodeAt(i + 1))) i++;
    points++;
  }
  return text;
}

/** Text Postgres stores, NFC-normalised and cut to `max` code points. */
export function cleanText(value: string | null | undefined, max = MAX_TEXT_CHARS): string {
  if (!value) return '';
  // Cut before normalising too: normalising a huge string costs as much as the string.
  return cutCodePoints(safeText(cutCodePoints(value, max)).normalize('NFC'), max);
}

/** The words of a text, separated by single spaces: what `to_tsvector('simple', …)` reads. */
export function wordsOf(text: string): string {
  return text.replace(SEPARATORS, ' ').trim();
}

/**
 * A text in parts of at most `max` UTF-16 code units, cut after a whitespace near the end of each
 * part where there is one, and never between the halves of a surrogate pair. An empty text is
 * one empty part.
 */
export function splitParts(text: string, max = MAX_PART_CHARS): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start + max;
    if (end >= text.length) {
      parts.push(text.slice(start));
      break;
    }
    let cut = -1;
    for (let i = end - 1; i > end - CUT_SEARCH && i > start; i--) {
      if (isSpace(text.charCodeAt(i))) {
        cut = i + 1;
        break;
      }
    }
    if (cut > start) end = cut;
    else if (isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

/** The folder a path is in: "/Marketing/Drafts/a.md" → "/Marketing/Drafts". */
export function folderOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
}
