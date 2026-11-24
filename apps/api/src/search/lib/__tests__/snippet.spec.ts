import { describe, expect, it } from 'vitest';
import { hitPattern, parseQuery } from '../query.js';
import { hasHit, plainSnippet, snippetOf, snippetText } from '../snippet.js';

const pattern = (query: string) => hitPattern(parseQuery(query)!);

describe('snippets', () => {
  it('marks every hit in a short text', () => {
    expect(snippetOf('The spring launch goes out\non Monday.', pattern('launch monday'))).toEqual([
      { text: 'The spring ' },
      { text: 'launch', hit: true },
      { text: ' goes out on ' },
      { text: 'Monday', hit: true },
      { text: '.' },
    ]);
  });

  it('shows a window around the first hit of a long text, starting at a word', () => {
    const text = `${'lorem ipsum '.repeat(50)}the budget is 12k${' dolor sit'.repeat(50)}`;
    const parts = snippetOf(text, pattern('budget'))!;
    expect(parts[0]!.text.startsWith('…')).toBe(true);
    expect(parts.at(-1)!.text.endsWith('…')).toBe(true);
    expect(parts.find((part) => part.hit)).toEqual({ text: 'budget', hit: true });
    const shown = snippetText(parts);
    expect(shown.length).toBeLessThanOrEqual(205);
    expect(shown).toMatch(/^…(lorem|ipsum) /);
  });

  it('never cuts a character in half', () => {
    const emoji = '😀'.repeat(300);
    const parts = snippetOf(`${emoji} needle ${emoji}`, pattern('needle'))!;
    for (const part of parts) expect(part.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it('is null without a hit, and plain text starts the text', () => {
    expect(snippetOf('nothing here', pattern('budget'))).toBeNull();
    expect(hasHit('nothing here', pattern('budget'))).toBe(false);
    expect(hasHit(null, pattern('budget'))).toBe(false);
    expect(plainSnippet('  two\n\nlines  ')).toEqual([{ text: 'two lines' }]);
    expect(plainSnippet('x'.repeat(300))).toEqual([{ text: 'x'.repeat(200) }, { text: '…' }]);
    expect(plainSnippet('')).toEqual([]);
  });

  it('shows only the text it is given', () => {
    // A snippet is built from one row's text: a hit elsewhere can't appear in it.
    const visible = 'Q4 review, see the plan';
    const parts = snippetOf(visible, pattern('plan'))!;
    expect(snippetText(parts)).toBe(visible);
  });
});
