import { describe, expect, it } from 'vitest';
import { hitPattern, MAX_QUERY_WORDS, MAX_WORD_CHARS, parseQuery } from '../query.js';

describe('parseQuery', () => {
  it('matches every word as the start of a word, all of them required', () => {
    expect(parseQuery('launch pl')).toEqual({ units: [['launch'], ['pl']], tsquery: "'launch':* & 'pl':*" });
    expect(parseQuery('  Budget  ')?.tsquery).toBe("'budget':*");
  });

  it('ties pieces joined by punctuation, and quoted phrases, in order', () => {
    expect(parseQuery('plan.md')?.tsquery).toBe("'plan':* <-> 'md':*");
    expect(parseQuery('MKT-12')?.units).toEqual([['mkt', '12']]);
    expect(parseQuery('priya@example.com')?.units).toEqual([['priya', 'example', 'com']]);
    expect(parseQuery('"spring launch" emails')?.tsquery).toBe("'spring':* <-> 'launch':* & 'emails':*");
    // A quote left open runs to the end, so a phrase being typed still matches.
    expect(parseQuery('"spring lau')?.units).toEqual([['spring', 'lau']]);
  });

  it('never passes tsquery syntax through: operators are punctuation', () => {
    for (const hostile of ["a' | 'b", 'x:* & !y', "'); DROP TABLE search_documents; --", 'a\\b', '(a | b) <-> c']) {
      const parsed = parseQuery(hostile)!;
      expect(parsed.tsquery).toMatch(/^('[\p{L}\p{M}\p{N}]+':\*)( (<->|&) '[\p{L}\p{M}\p{N}]+':\*)*$/u);
    }
    expect(parseQuery("'); DROP TABLE x; --")?.units).toEqual([['drop'], ['table'], ['x']]);
  });

  it('keeps letters and marks of every script, and numbers', () => {
    expect(parseQuery('Ünïcode naïve')?.units).toEqual([['ünïcode'], ['naïve']]);
    // Devanagari vowel signs are combining marks: part of the word, not separators.
    expect(parseQuery('नमस्ते')?.units).toEqual([['नमस्ते']]);
    // Decomposed accents are composed first, as the index stores text.
    expect(parseQuery('Cafe\u0301')?.units).toEqual([['café']]);
    expect(parseQuery('2026 q4')?.units).toEqual([['2026'], ['q4']]);
  });

  it('is null when there is nothing to search for', () => {
    for (const empty of ['', '   ', '!!!', '"" ""', '* | &', '🙂']) expect(parseQuery(empty)).toBeNull();
  });

  it('caps the words, and their length', () => {
    const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
    expect(parseQuery(many)!.units.flat()).toHaveLength(MAX_QUERY_WORDS);
    expect(parseQuery(`a-b-c-d-e-f-g-h-i-j-k-l-m-n`)!.units[0]).toHaveLength(MAX_QUERY_WORDS);
    expect(parseQuery('x'.repeat(100))!.units[0]![0]).toHaveLength(MAX_WORD_CHARS);
  });
});

describe('hitPattern', () => {
  const hits = (query: string, text: string) => text.match(hitPattern(parseQuery(query)!)) ?? [];

  it('finds words by their start, to the end of the word, regardless of case', () => {
    expect(hits('lau', 'The LAUNCH and the relaunch')).toEqual(['LAUNCH']);
    expect(hits('plan md', 'plan.md and planning md')).toEqual(['plan', 'md', 'planning', 'md']);
  });

  it('finds tied pieces across any punctuation, as the index splits words', () => {
    expect(hits('plan.md', 'see plan.md, plan-md and plan md, not plan')).toEqual(['plan.md', 'plan-md', 'plan md']);
    expect(hits('MKT-12', 'MKT-12 Draft and MKT 120')).toEqual(['MKT-12', 'MKT 120']);
  });

  it('treats the words as text, not as a pattern', () => {
    expect(() => hitPattern(parseQuery('a.b (c)')!)).not.toThrow();
    expect(hits('a.b', 'axb a.b')).toEqual(['a.b']);
  });
});
