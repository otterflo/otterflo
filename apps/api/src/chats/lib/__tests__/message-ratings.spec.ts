import { describe, expect, it } from 'vitest';
import { isMessageRating, RATING_HIDDEN, RATING_NOT_AGENT, ratingRefusal, ratingsById } from '../message-ratings.js';

describe('rating an answer', () => {
  it('takes up and down, nothing else', () => {
    expect(isMessageRating('up')).toBe(true);
    expect(isMessageRating('down')).toBe(true);
    for (const value of ['UP', 'good', '', null, undefined, 1]) expect(isMessageRating(value)).toBe(false);
  });

  it("rates only an agent's answer the reader sees", () => {
    expect(ratingRefusal({ role: 'assistant' })).toBeNull();
    expect(ratingRefusal({ role: 'user' })).toBe(RATING_NOT_AGENT);
    expect(ratingRefusal({ role: 'tool' })).toBe(RATING_NOT_AGENT);
    expect(ratingRefusal({ role: 'assistant', hidden: true })).toBe(RATING_HIDDEN);
  });

  it("reads the reader's rows by message, leaving out values it doesn't know", () => {
    const ratings = ratingsById([
      { message_id: 'm1', value: 'up' },
      { message_id: 'm2', value: 'down' },
      { message_id: 'm3', value: 'meh' },
    ]);
    expect([...ratings]).toEqual([
      ['m1', 'up'],
      ['m2', 'down'],
    ]);
  });
});
