// Search queries (contracts/search.md, "Queries"): words matched as prefixes, pieces tied by
// punctuation or quotes matched in order, every unit required. Framework-free.
//
// The tsquery text is built here from words alone (letters, marks and digits), never from what
// the person typed, so nothing they type can be tsquery syntax.
import { WORD_CHAR } from './text.js';

export const MAX_QUERY_CHARS = 200;
export const MAX_QUERY_WORDS = 12;
export const MAX_WORD_CHARS = 64;

const WORDS = new RegExp(`[${WORD_CHAR}]+`, 'gu');

export interface ParsedQuery {
  /**
   * What must match: each unit is words that come one after the other (one word, a word with
   * punctuation inside such as `plan.md`, or a quoted phrase). The last word of each unit, like
   * every other, matches as a prefix.
   */
  units: string[][];
  /** For `to_tsquery('simple', …)`. */
  tsquery: string;
}

/** Raw units: whitespace-separated tokens, and quoted phrases (a quote left open runs to the end). */
function rawUnits(query: string): string[] {
  const units: string[] = [];
  let i = 0;
  while (i < query.length) {
    const char = query[i]!;
    if (char === '"') {
      const close = query.indexOf('"', i + 1);
      const end = close === -1 ? query.length : close;
      units.push(query.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (/\s/u.test(char)) {
      i++;
      continue;
    }
    let end = i;
    while (end < query.length && query[end] !== '"' && !/\s/u.test(query[end]!)) end++;
    units.push(query.slice(i, end));
    i = end;
  }
  return units;
}

/** A word cut to MAX_WORD_CHARS code points, lower-cased. */
const word = (value: string) => Array.from(value).slice(0, MAX_WORD_CHARS).join('').toLowerCase();

/** The query, or null when it has no word to search for. */
export function parseQuery(input: string): ParsedQuery | null {
  const query = input.normalize('NFC').slice(0, MAX_QUERY_CHARS * 2);
  const units: string[][] = [];
  let count = 0;
  for (const raw of rawUnits(query)) {
    if (count >= MAX_QUERY_WORDS) break;
    const words = (raw.match(WORDS) ?? []).slice(0, MAX_QUERY_WORDS - count).map(word);
    if (!words.length) continue;
    units.push(words);
    count += words.length;
  }
  if (!units.length) return null;
  // Words are letters, marks and digits only: quoting them needs no escapes.
  const tsquery = units.map((unit) => unit.map((w) => `'${w}':*`).join(' <-> ')).join(' & ');
  return { units, tsquery };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds the query's units in text, as the index matched them: each unit's words at the start of
 * a word, with separators between them, and the last word to the end of the word it starts.
 * Global, case-insensitive and Unicode-aware, for snippets.
 */
export function hitPattern(query: ParsedQuery): RegExp {
  const unit = (words: string[]) =>
    `(?<![${WORD_CHAR}])${words.map(escape).join(`[^${WORD_CHAR}]+`)}[${WORD_CHAR}]*`;
  return new RegExp(query.units.map(unit).join('|'), 'giu');
}
