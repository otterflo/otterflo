import { describe, expect, it } from 'vitest';
import { isRank, rankBetween } from '../rank.js';

describe('rankBetween', () => {
  it('makes the keys of the fractional-indexing format', () => {
    expect(rankBetween(null, null)).toBe('a0');
    expect(rankBetween('a0', null)).toBe('a1');
    expect(rankBetween(null, 'a0')).toBe('Zz');
    expect(rankBetween('a0', 'a1')).toBe('a0V');
    expect(rankBetween('a0', 'a0V')).toBe('a0G');
    expect(rankBetween('a0V', 'a1')).toBe('a0l');
    expect(rankBetween('az', null)).toBe('b00');
    expect(rankBetween('Zz', 'a0')).toBe('ZzV');
  });

  it('always lands strictly between its neighbours', () => {
    let low: string | null = null;
    let high: string | null = null;
    const seen: string[] = [];
    // Squeeze 200 ranks into the same gap, alternating ends.
    for (let i = 0; i < 200; i++) {
      const next = rankBetween(low, high);
      if (low !== null) expect(next > low).toBe(true);
      if (high !== null) expect(next < high).toBe(true);
      seen.push(next);
      if (i % 2) high = next;
      else low = next;
    }
    expect(new Set(seen).size).toBe(200);
    expect(seen.every(isRank)).toBe(true);
  });

  it('refuses keys that are not ranks', () => {
    expect(isRank('a0V')).toBe(true);
    expect(isRank('a')).toBe(false);
    expect(isRank('a00')).toBe(false);
    expect(isRank('a0!')).toBe(false);
    expect(isRank('')).toBe(false);
    expect(() => rankBetween('a1', 'a0')).toThrow();
    expect(() => rankBetween('b0', null)).toThrow();
    expect(() => rankBetween('a0', '!')).toThrow();
  });
});
