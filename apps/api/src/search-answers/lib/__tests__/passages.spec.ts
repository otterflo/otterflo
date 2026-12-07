import { describe, expect, it } from 'vitest';
import { hitPattern } from '../../../search/lib/query.js';
import { answerQuery } from '../answer-query.js';
import { bestPassage, PASSAGE_CHARS } from '../passages.js';

const pattern = (question: string) => hitPattern(answerQuery(question)!);

describe('a source’s passage', () => {
  it('is the whole text when it is short', () => {
    expect(bestPassage('Launch day is Dec 25.\n\n\nEveryone   is there.', pattern('launch'))).toBe('Launch day is Dec 25.\nEveryone is there.');
  });

  it('is the window with the most of the question’s words, cut at words', () => {
    const filler = 'The team met and talked about many other things that are not relevant here. '.repeat(30);
    const best = 'Fernway launches on Dec 25, and the Fernway launch emails start that morning. ';
    const text = `${filler}Fernway is a hiking app. ${filler}${best}${filler}`;
    const passage = bestPassage(text, pattern('When does Fernway launch?'));
    expect(passage.length).toBeLessThanOrEqual(PASSAGE_CHARS);
    expect(passage).toContain(best.trim());
    expect(passage.startsWith('…')).toBe(true);
    expect(passage.endsWith('…')).toBe(true);
    // Starts at a word.
    expect(passage.slice(1, 2)).toMatch(/\S/);
  });

  it('is the start of the text when nothing matches, and never splits a character', () => {
    const text = `${'😀'.repeat(500)} done`;
    const passage = bestPassage(text, pattern('launch'));
    expect(passage.endsWith('…')).toBe(true);
    expect(passage).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});
