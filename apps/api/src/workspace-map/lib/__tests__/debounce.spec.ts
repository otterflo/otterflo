import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyedDebounce } from '../debounce.js';

describe('debounced rebuilds', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs once a key has been quiet, once per burst', () => {
    const ran: string[] = [];
    const debounce = new KeyedDebounce((key) => ran.push(key), 2_000, 10_000);
    debounce.touch('a');
    vi.advanceTimersByTime(1_500);
    debounce.touch('a');
    debounce.touch('b');
    vi.advanceTimersByTime(1_999);
    expect(ran).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ran).toEqual(['a', 'b']);
    expect(debounce.size).toBe(0);
  });

  it('runs at most the longest wait after the first change of a busy burst', () => {
    const ran: number[] = [];
    const debounce = new KeyedDebounce(() => ran.push(Date.now()), 2_000, 10_000);
    const start = Date.now();
    for (let i = 0; i < 15; i++) {
      debounce.touch('a');
      vi.advanceTimersByTime(1_000);
    }
    expect(ran).toEqual([start + 10_000]);
    // The changes after it are the next burst, built once they stop.
    vi.advanceTimersByTime(1_000);
    expect(ran).toEqual([start + 10_000, start + 16_000]);
  });

  it('drops what waits when cleared', () => {
    const ran: string[] = [];
    const debounce = new KeyedDebounce((key) => ran.push(key), 2_000, 10_000);
    debounce.touch('a');
    debounce.clear();
    vi.advanceTimersByTime(20_000);
    expect(ran).toEqual([]);
  });
});
