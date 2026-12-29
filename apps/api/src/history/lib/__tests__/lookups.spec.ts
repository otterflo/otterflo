import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import { ANSWER_WITHIN_MS, LOOK_FOR_MS, Lookups, MAX_LOOKUPS } from '../lookups.js';

/** A storage service that gives everything whose name doesn't begin with `gone`, and what it was asked, call by call. */
const storage = () => {
  const asked: string[][] = [];
  const lookups = new Lookups(async (ids) => {
    asked.push(ids);
    return new Map(ids.filter((id) => !id.startsWith('gone')).map((id) => [id, { id } as StorageNode]));
  });
  return { asked, lookups };
};

describe('Lookups', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for each thing once, whether the reader was given it or not', async () => {
    const { asked, lookups } = storage();
    await lookups.look(['a', 'gone', 'a']);
    await lookups.look(['gone', 'b', 'a']);
    await lookups.look(['a', 'b', 'gone']);
    expect(asked).toEqual([['a', 'gone'], ['b']]);
    expect([...lookups.given.keys()]).toEqual(['a', 'b']);
  });

  it('has looked far enough after so many things', async () => {
    const { lookups } = storage();
    await lookups.look(Array.from({ length: MAX_LOOKUPS - 1 }, (_, n) => `gone ${n}`));
    expect(lookups.spent).toBe(false);
    await lookups.look(['one more']);
    expect(lookups.spent).toBe(true);
  });

  it('has looked far enough after so long, whatever took the time', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { lookups } = storage();
    vi.setSystemTime(Date.now() + LOOK_FOR_MS - 1);
    expect(lookups.spent).toBe(false);
    vi.setSystemTime(Date.now() + 1);
    expect(lookups.spent).toBe(true);
  });

  it('gives the storage service one stretch of time for all it is asked', async () => {
    const left: number[] = [];
    const lookups = new Lookups(async (_ids, wait) => {
      left.push(wait.leftMs);
      wait.leftMs -= 4_000;
      return new Map();
    });
    for (const id of ['a', 'b', 'c']) await lookups.look([id]);
    expect(left).toEqual([ANSWER_WITHIN_MS, ANSWER_WITHIN_MS - 4_000, ANSWER_WITHIN_MS - 8_000]);
  });
});
