import { describe, expect, it } from 'vitest';
import { lineMatcher, matchLines, RepoGrepPatternError } from '../repo-grep.js';

describe('repo grep', () => {
  it('matches lines with their numbers and columns, case as asked', () => {
    const text = 'export function total() {}\nconst Total = 1;\n// nothing here';
    expect(matchLines('/Engineering/app/src/a.ts', text, lineMatcher('total', false), 10)).toEqual([
      { path: '/Engineering/app/src/a.ts', line: 1, column: 17, text: 'export function total() {}' },
    ]);
    expect(matchLines('a.ts', text, lineMatcher('total', true), 10).map((match) => match.line)).toEqual([1, 2]);
    expect(matchLines('a.ts', text, lineMatcher('total', true), 1)).toHaveLength(1);
  });

  it("refuses backreferences and look-around, which RE2 doesn't read, in plain words", () => {
    expect(() => lineMatcher('(a)\\1', false)).toThrow(RepoGrepPatternError);
    expect(() => lineMatcher('foo(?=bar)', false)).toThrow(RepoGrepPatternError);
  });

  it('takes linear time on a pattern that backtracks badly elsewhere', () => {
    const started = Date.now();
    expect(lineMatcher('(a+)+b', false)('a'.repeat(5000))).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
