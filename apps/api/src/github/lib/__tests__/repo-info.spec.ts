import { describe, expect, it } from 'vitest';
import { autoSummary, clip, firstParagraph, mainLanguages, readmeExcerpt, readmeOf } from '../repo-info.js';

const README = [
  '<p align="center"><img src="logo.png"></p>',
  '',
  '[![CI](https://github.com/acme/app/actions/workflows/ci.yml/badge.svg)](https://github.com/acme/app/actions)',
  '',
  '# Acme App',
  '',
  'The **web app** for [Acme](https://acme.example) customers: orders,',
  'invoices and `exports`.',
  '',
  '## Setup',
  '',
  '```sh',
  'pnpm install',
  '```',
].join('\n');

describe('readmeOf', () => {
  it('finds the README at the top, any case, in the order the names win', () => {
    expect(readmeOf([{ name: 'src', kind: 'folder' }, { name: 'Readme.MD', kind: 'file' }])).toBe('Readme.MD');
    expect(readmeOf([{ name: 'README.txt', kind: 'file' }, { name: 'README', kind: 'file' }])).toBe('README');
    expect(readmeOf([{ name: 'readme.md', kind: 'folder' }, { name: 'index.ts', kind: 'file' }])).toBeNull();
  });
});

describe('readmeExcerpt', () => {
  it('leaves out leading badges and HTML, and keeps at most 20 lines', () => {
    const lines = readmeExcerpt(README);
    expect(lines[0]).toBe('# Acme App');
    expect(lines).toContain('pnpm install');
    expect(readmeExcerpt(Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n'))).toHaveLength(20);
  });

  it('keeps at most 2,000 characters', () => {
    const long = readmeExcerpt(Array.from({ length: 10 }, () => 'x'.repeat(400)).join('\n'));
    expect(long.join('\n').length).toBeLessThanOrEqual(2001);
  });
});

describe('the automatic summary', () => {
  it("is GitHub's description when it has one", () => {
    expect(autoSummary('  Orders and invoices for Acme.  ', README)).toBe('Orders and invoices for Acme.');
  });

  it("is otherwise the README's first paragraph, as plain words", () => {
    expect(firstParagraph(README)).toBe('The web app for Acme customers: orders, invoices and exports.');
    expect(autoSummary(null, README)).toBe('The web app for Acme customers: orders, invoices and exports.');
    expect(autoSummary('', '# Title\n\n- a list\n- only')).toBeNull();
    expect(autoSummary(null, null)).toBeNull();
  });

  it('is at most 280 characters, cut at a word', () => {
    const summary = clip('word '.repeat(100));
    expect(summary.length).toBeLessThanOrEqual(280);
    expect(summary.endsWith('word…')).toBe(true);
  });
});

describe('mainLanguages', () => {
  it('names the biggest first, at most 5, else the main language', () => {
    expect(mainLanguages({ Go: 10, TypeScript: 500, CSS: 0, Shell: 2, HTML: 3, Rust: 4, Python: 1 })).toEqual(['TypeScript', 'Go', 'Rust', 'HTML', 'Shell']);
    expect(mainLanguages(null, 'TypeScript')).toEqual(['TypeScript']);
    expect(mainLanguages({}, null)).toEqual([]);
  });
});
