import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyedThrottle } from '../keyed-throttle.js';

describe('KeyedThrottle', () => {
  let done: string[];
  let throttle: KeyedThrottle<string>;

  beforeEach(() => {
    vi.useFakeTimers();
    done = [];
    throttle = new KeyedThrottle((item) => {
      done.push(item);
    }, 1_000);
  });
  afterEach(() => vi.useRealTimers());

  it('runs the first at once, and what follows within the time once more at its end, with the newest item', () => {
    throttle.touch('a', 'a1');
    expect(done).toEqual(['a1']);
    throttle.touch('a', 'a2');
    vi.advanceTimersByTime(900);
    throttle.touch('a', 'a3');
    expect(done).toEqual(['a1']);
    vi.advanceTimersByTime(100);
    expect(done).toEqual(['a1', 'a3']);
    // That one starts a new time.
    throttle.touch('a', 'a4');
    vi.advanceTimersByTime(999);
    expect(done).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(done).toEqual(['a1', 'a3', 'a4']);
  });

  it('runs one that came alone once, and keeps nothing of a key that is quiet', () => {
    throttle.touch('a', 'a1');
    vi.advanceTimersByTime(5_000);
    expect(done).toEqual(['a1']);
    expect(throttle.size).toBe(0);
    throttle.touch('a', 'a2');
    expect(done).toEqual(['a1', 'a2']);
  });

  it('holds each key to its own time', () => {
    throttle.touch('a', 'a1');
    throttle.touch('b', 'b1');
    throttle.touch('b', 'b2');
    expect(done).toEqual(['a1', 'b1']);
    vi.advanceTimersByTime(1_000);
    expect(done).toEqual(['a1', 'b1', 'b2']);
  });

  it('runs what waits when it is flushed, and waits for that work', async () => {
    let finish: () => void = () => undefined;
    const slow = new KeyedThrottle<string>(async (item) => {
      done.push(item);
      if (item === 'late') await new Promise<void>((resolve) => (finish = resolve));
    }, 1_000);
    slow.touch('a', 'first');
    slow.touch('a', 'late');
    slow.touch('b', 'alone');
    let flushed = false;
    const flushing = slow.flush().then(() => (flushed = true));
    expect(done).toEqual(['first', 'alone', 'late']);
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);
    finish();
    await flushing;
    expect(slow.size).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(done).toHaveLength(3);
  });
});
