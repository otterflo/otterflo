import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundPass } from '../background-pass.js';

const MINUTE = 60_000;

describe('a background pass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('looks again, after a longer wait each time, until everything is done', async () => {
    const looks: number[] = [];
    const errors: unknown[] = [];
    const start = Date.now();
    const pass = new BackgroundPass(
      async () => {
        looks.push((Date.now() - start) / MINUTE);
        if (looks.length === 2) throw new Error('storage is away');
        return looks.length === 6;
      },
      (error) => errors.push(error),
    );
    pass.start(0);
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(looks).toEqual([0, 2, 7, 22, 82, 142]);
    expect(errors).toEqual([new Error('storage is away')]);
  });

  it('waits for the look going on when it is stopped, and looks no more', async () => {
    let finish = () => undefined as void;
    const work = vi.fn(() => new Promise<boolean>((resolve) => (finish = () => resolve(false))));
    const pass = new BackgroundPass(work, () => undefined);
    pass.start(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    let stopped = false;
    void pass.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(stopped).toBe(false);
    finish();
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(stopped).toBe(true);
    expect(work).toHaveBeenCalledTimes(1);
  });
});
