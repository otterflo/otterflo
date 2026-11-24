import { describe, expect, it } from 'vitest';
import { checkGlob, GlobError, globToRegExp, matchesFolder } from '../glob.js';

describe('path globs', () => {
  it('matches within a name with *, across folders with **, one character with ?, either with {a,b}', () => {
    expect(globToRegExp('*.md').test('notes.md')).toBe(true);
    expect(globToRegExp('*.md').test('reports/notes.md')).toBe(false);
    expect(globToRegExp('**/*.md').test('notes.md')).toBe(true);
    expect(globToRegExp('**/*.md').test('a/b/notes.md')).toBe(true);
    expect(globToRegExp('reports/**').test('reports/2026/q4.csv')).toBe(true);
    expect(globToRegExp('q?.csv').test('q4.csv')).toBe(true);
    expect(globToRegExp('q?.csv').test('q10.csv')).toBe(false);
    expect(globToRegExp('*.{csv,xlsx}').test('sales.xlsx')).toBe(true);
    expect(globToRegExp('*.{csv,xlsx}').test('sales.pdf')).toBe(false);
  });

  it('treats everything else literally, and ignores letter case', () => {
    expect(globToRegExp('a+b (1).md').test('a+b (1).md')).toBe(true);
    expect(globToRegExp('a.md').test('aXmd')).toBe(false);
    expect(globToRegExp('Reports/*.CSV').test('reports/q4.csv')).toBe(true);
  });

  it('checks globs: not empty, no "." or "..", braces closed; a leading slash goes', () => {
    expect(checkGlob(' /reports/*.csv ')).toBe('reports/*.csv');
    expect(() => checkGlob('   ')).toThrow(GlobError);
    expect(() => checkGlob('../secrets/*')).toThrow(/"\." or "\.\."/);
    expect(() => checkGlob('*.{csv')).toThrow(/without its/);
  });

  it("matches a workspace path inside the automation's folder, relative to it", () => {
    expect(matchesFolder('/Marketing/reports/q4.csv', '/Marketing', 'reports/*.csv')).toBe(true);
    expect(matchesFolder('/marketing/Reports/q4.csv', '/Marketing', 'reports/*.csv')).toBe(true);
    expect(matchesFolder('/Sales/reports/q4.csv', '/Marketing', 'reports/*.csv')).toBe(false);
    // A folder named like the start of another is not it.
    expect(matchesFolder('/Marketing team/q4.csv', '/Marketing', null)).toBe(false);
    expect(matchesFolder('/Marketing/Spring launch/brief.md', '/Marketing/Spring launch', null)).toBe(true);
    expect(matchesFolder('/Marketing/brief.md', '/Marketing/Spring launch', null)).toBe(false);
    expect(matchesFolder('/Marketing', '/Marketing', null)).toBe(false);
  });
});
