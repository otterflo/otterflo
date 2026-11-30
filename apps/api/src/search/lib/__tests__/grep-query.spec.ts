import { describe, expect, it } from 'vitest';
import { escapeLike, type GrepQuery, indexable, literalRegex, narrow, toSql } from '../grep-query.js';

const lit = (text: string): GrepQuery => ({ lit: Array.from(text) });
const places = (text: string) => Array.from(text).map((c) => [c]);
const sql = (query: GrepQuery) => {
  const params: unknown[] = [];
  return { sql: toSql(narrow(query), 'x', (value) => `$${params.push(value)}`), params };
};

describe('a grep plan on the trigram index', () => {
  it('uses literals with three letters or digits in a row', () => {
    expect(indexable(places('abc'))).toBe(true);
    expect(indexable([['K', 'k', '\u212A'], ['i', 'I'], ['t', 'T']])).toBe(true);
    expect(indexable(places('中文字'))).toBe(true);
    expect(indexable(places('a.bc'))).toBe(false);
    expect(indexable([['a', '_'], ['b'], ['c']])).toBe(false);
    expect(indexable(places('## '))).toBe(false);
  });

  it('turns what pg_trgm cannot use into anything, never into nothing', () => {
    expect(narrow(lit('ab'))).toEqual({ kind: 'all' });
    expect(narrow({ and: [lit('budget'), lit('a.b')] })).toEqual({ kind: 'lit', places: places('budget') });
    // One branch the index can't narrow: the whole OR is anything.
    expect(narrow({ or: [lit('budget'), lit('q4')] })).toEqual({ kind: 'all' });
    expect(narrow({ or: [lit('budget'), { none: true }] })).toEqual({ kind: 'lit', places: places('budget') });
    expect(narrow({ and: [lit('budget'), { none: true }] })).toEqual({ kind: 'none' });
    expect(narrow({ none: true })).toEqual({ kind: 'none' });
    expect(narrow({ all: true })).toEqual({ kind: 'all' });
    expect(() => narrow({ what: 1 } as never)).toThrow();
  });

  it('writes LIKE for plain literals and ~ for sets of characters', () => {
    expect(sql(lit('50%_off\\now1'))).toEqual({ sql: 'x LIKE $1', params: ['%50\\%\\_off\\\\now1%'] });
    expect(sql({ and: [lit('foo'), { or: [lit('bar'), lit('baz')] }] })).toEqual({
      sql: '(x LIKE $1 AND (x LIKE $2 OR x LIKE $3))',
      params: ['%foo%', '%bar%', '%baz%'],
    });
    expect(sql({ lit: ['Kk\u212A', 'Ii', 't'] })).toEqual({ sql: 'x ~ $1', params: ['[Kk\\u212a][Ii]t'] });
    expect(literalRegex([['a'], [']', '\\'], ['😀'], ['.']])).toBe('a[\\u005d\\u005c]\\U0001f600\\u002e');
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });
});
