import { describe, expect, it } from 'vitest';
import { commentTimeAfter } from '../comment-time.js';

describe('commentTimeAfter', () => {
  const version = new Date('2026-11-22T10:00:00.050Z');

  it('puts the comment after the version when this clock is behind the storage clock', () => {
    const now = version.getTime() - 9; // this clock runs 9 ms behind the one that stamped the version
    expect(commentTimeAfter(version, now)).toEqual(new Date('2026-11-22T10:00:00.051Z'));
  });

  it('keeps the current time when it is already after the version', () => {
    const now = version.getTime() + 40;
    expect(commentTimeAfter(version, now)).toEqual(new Date(now));
  });

  it('leaves the time to the database when no version was saved in the same action', () => {
    expect(commentTimeAfter(undefined)).toBeUndefined();
    expect(commentTimeAfter(null)).toBeUndefined();
    expect(commentTimeAfter(new Date('not a date'))).toBeUndefined();
  });
});
