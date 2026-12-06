import { describe, expect, it } from 'vitest';
import { answerQuery, contentWords, wordsOf } from '../answer-query.js';

describe('what an answer searches for', () => {
  it('takes the words that say what the question is about, any of them as a prefix', () => {
    expect(contentWords('When does Fernway launch?')).toEqual(['fernway', 'launch']);
    expect(answerQuery('When does Fernway launch?')).toEqual({ units: [['fernway'], ['launch']], tsquery: "'fernway':* | 'launch':*" });
  });

  it('keeps every word when the question has nothing else', () => {
    expect(contentWords('Who is it?')).toEqual(['who', 'is', 'it']);
  });

  it('adds the thread’s earlier questions after its own words, each once, at most 12', () => {
    const query = answerQuery('Who approves it?', ['When does Fernway launch?']);
    expect(query?.units.flat()).toEqual(['approves', 'fernway', 'launch']);
    const many = answerQuery('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi');
    expect(many?.units).toHaveLength(12);
  });

  it('reads words as search does: letters and digits only, lower case, never query syntax', () => {
    expect(wordsOf("Q4 budget & MKT-12's owner: 'drop' | table")).toEqual(['q4', 'budget', 'mkt', '12', 's', 'owner', 'drop', 'table']);
    expect(answerQuery('!!! ???')).toBeNull();
    expect(answerQuery("x') | (y")?.tsquery).toBe("'x':* | 'y':*");
  });
});
