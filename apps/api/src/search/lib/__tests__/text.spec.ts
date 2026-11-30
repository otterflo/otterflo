import { describe, expect, it } from 'vitest';
import { cleanText, cutCodePoints, folderOf, splitParts, wordsOf } from '../text.js';

const LONE = '\u{1F44B}'.charAt(0);

describe('text for the index', () => {
  it('removes NUL, mends lone surrogates and composes accents', () => {
    expect(cleanText(`a\u0000b${LONE}c`)).toBe('ab\uFFFDc');
    expect(cleanText('Cafe\u0301')).toBe('Café');
    expect(cleanText(null)).toBe('');
  });

  it('cuts on code points', () => {
    expect(cutCodePoints('😀😀😀', 2)).toBe('😀😀');
    expect(cleanText('😀'.repeat(10), 3)).toBe('😀😀😀');
    expect(cutCodePoints('abc', 5)).toBe('abc');
  });

  it('turns punctuation into word breaks, as queries do', () => {
    expect(wordsOf('/Marketing/plan.md')).toBe('Marketing plan md');
    expect(wordsOf('MKT-12 Draft: launch emails!')).toBe('MKT 12 Draft launch emails');
    expect(wordsOf('नमस्ते दुनिया')).toBe('नमस्ते दुनिया');
  });

  it('cuts long text in parts at whitespace, never inside a character', () => {
    expect(splitParts('')).toEqual(['']);
    expect(splitParts('short')).toEqual(['short']);
    const words = 'word '.repeat(10_000);
    const parts = splitParts(words, 1000);
    expect(parts.join('')).toBe(words);
    expect(parts.every((part) => part.length <= 1000 && part.endsWith(' '))).toBe(true);
    // No whitespace to cut at: cut at the limit, but not between the halves of an emoji.
    const emoji = '😀'.repeat(1000);
    const cut = splitParts(`a${emoji}`, 100);
    expect(cut.join('')).toBe(`a${emoji}`);
    for (const part of cut) expect(part).not.toMatch(/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/);
  });

  it('names the folder of a path', () => {
    expect(folderOf('/Marketing/Drafts/a.md')).toBe('/Marketing/Drafts');
    expect(folderOf('/Marketing')).toBe('/');
  });
});
