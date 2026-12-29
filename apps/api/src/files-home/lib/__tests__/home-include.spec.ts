import { describe, expect, it } from 'vitest';
import { parseInclude } from '../home-include.js';

describe('parseInclude', () => {
  it('asks for nothing more without a name', () => {
    for (const value of [undefined, '', ' ', ',', ' , ,']) expect(parseInclude(value)).toEqual(new Set());
  });

  it('reads the names in any order, once each', () => {
    expect(parseInclude('own')).toEqual(new Set(['own']));
    expect(parseInclude('lines, repos ,own,lines')).toEqual(new Set(['lines', 'repos', 'own']));
  });

  it("refuses a name it doesn't take, rather than answer without it", () => {
    for (const value of ['everything', 'own,Repos', 'own;lines']) {
      expect(() => parseInclude(value)).toThrow(expect.objectContaining({ status: 400, message: 'include takes own, repos, lines, routines, with commas between them.' }));
    }
  });
});
