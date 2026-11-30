// A grep pattern's plan (storage's `POST /v1/grep/plan`: the literals every match contains) as a
// condition on the trigram index (contracts/search.md, "grep_files and the index").
// Framework-free.
//
// The plan only ever errs toward true, and so does this: a literal pg_trgm can't take trigrams
// from becomes "anything", never "nothing". So a file the condition rules out can't hold a match.

/** A plan's query: each literal place is a string of the characters it may hold. */
export type GrepQuery = { all: true } | { none: true } | { lit: string[] } | { and: GrepQuery[] } | { or: GrepQuery[] };

/** A query reduced to what the index can use. */
export type IndexQuery = { kind: 'all' } | { kind: 'none' } | { kind: 'lit'; places: string[][] } | { kind: 'and' | 'or'; parts: IndexQuery[] };

const ALL: IndexQuery = { kind: 'all' };
const NONE: IndexQuery = { kind: 'none' };
const WORD = /^[\p{L}\p{N}]$/u;

/**
 * Whether pg_trgm finds trigrams in a literal: three places in a row that hold letters or digits
 * only. Its words are runs of letters and digits (in a UTF-8 database), and a shorter run, or
 * punctuation, gives it none, so the index would be read whole.
 */
export function indexable(places: string[][]): boolean {
  let run = 0;
  for (const place of places) {
    run = place.length > 0 && place.every((c) => WORD.test(c)) ? run + 1 : 0;
    if (run >= 3) return true;
  }
  return false;
}

function join(kind: 'and' | 'or', parts: IndexQuery[]): IndexQuery {
  const out: IndexQuery[] = [];
  const keys = new Set<string>();
  for (const part of parts) {
    // ALL absorbs an OR and drops out of an AND; NONE the other way round.
    if (part.kind === (kind === 'and' ? 'none' : 'all')) return part;
    if (part.kind === (kind === 'and' ? 'all' : 'none')) continue;
    for (const inner of part.kind === kind ? part.parts : [part]) {
      const key = JSON.stringify(inner);
      if (!keys.has(key)) {
        keys.add(key);
        out.push(inner);
      }
    }
  }
  if (out.length === 0) return kind === 'and' ? ALL : NONE;
  return out.length === 1 ? out[0]! : { kind, parts: out };
}

/** The plan's query with what pg_trgm can't use made "anything". Throws on a shape it doesn't know. */
export function narrow(query: GrepQuery): IndexQuery {
  if ('all' in query) return ALL;
  if ('none' in query) return NONE;
  if ('lit' in query) {
    if (!Array.isArray(query.lit) || !query.lit.every((place) => typeof place === 'string')) throw new Error('A literal is a list of strings');
    const places = query.lit.map((place) => Array.from(place));
    if (places.some((place) => place.length === 0)) return NONE;
    return indexable(places) ? { kind: 'lit', places } : ALL;
  }
  if ('and' in query && Array.isArray(query.and)) return join('and', query.and.map(narrow));
  if ('or' in query && Array.isArray(query.or)) return join('or', query.or.map(narrow));
  throw new Error('Unknown plan query');
}

/** `LIKE` treats `\`, `%` and `_` as special. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/** One character in a Postgres regular expression (ARE): letters and digits as they are, anything else by its code point. */
function regexChar(c: string): string {
  if (/^[A-Za-z0-9]$/.test(c)) return c;
  const code = c.codePointAt(0)!;
  return code <= 0xffff ? `\\u${code.toString(16).padStart(4, '0')}` : `\\U${code.toString(16).padStart(8, '0')}`;
}

/** A literal with sets of characters as a Postgres regular expression: `[Kk\u212A][Ii][Tt]`. */
export function literalRegex(places: string[][]): string {
  return places.map((place) => (place.length === 1 ? regexChar(place[0]!) : `[${place.map(regexChar).join('')}]`)).join('');
}

/**
 * The condition as SQL on `expr`, its values added with `add` (which returns their placeholder).
 * A literal of single characters is a `LIKE`, one with sets of characters a `~`: both use the
 * trigram index and check the text exactly.
 */
export function toSql(query: IndexQuery, expr: string, add: (value: unknown) => string): string {
  switch (query.kind) {
    case 'all':
      return 'TRUE';
    case 'none':
      return 'FALSE';
    case 'lit':
      return query.places.every((place) => place.length === 1)
        ? `${expr} LIKE ${add(`%${escapeLike(query.places.map((place) => place[0]).join(''))}%`)}`
        : `${expr} ~ ${add(literalRegex(query.places))}`;
    case 'and':
    case 'or':
      return `(${query.parts.map((part) => toSql(part, expr, add)).join(query.kind === 'and' ? ' AND ' : ' OR ')})`;
  }
}
