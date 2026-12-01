import { describe, expect, it } from 'vitest';
import { Busy, Limiter } from '../limiter.js';

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};

describe('Limiter', () => {
  it('runs at most `running` at once, queues `waiting` more and turns the rest away', async () => {
    const limiter = new Limiter(2, 1);
    let peak = 0;
    let now = 0;
    const gates = [gate(), gate(), gate()];
    const work = (index: number) => async () => {
      now += 1;
      peak = Math.max(peak, now);
      await gates[index]!.opened;
      now -= 1;
      return index;
    };
    const first = limiter.run(work(0));
    const second = limiter.run(work(1));
    const third = limiter.run(work(2));
    await expect(limiter.run(async () => 99)).rejects.toBeInstanceOf(Busy);
    expect(limiter.load).toEqual({ active: 2, waiting: 1 });
    gates[0]!.open();
    expect(await first).toBe(0);
    // The freed slot went straight to the one waiting: still two drawing, none waiting.
    expect(limiter.load).toEqual({ active: 2, waiting: 0 });
    gates[1]!.open();
    gates[2]!.open();
    expect(await Promise.all([second, third])).toEqual([1, 2]);
    expect(peak).toBe(2);
    expect(limiter.load).toEqual({ active: 0, waiting: 0 });
  });

  it('lets a waiting call give up when its deadline passes', async () => {
    const limiter = new Limiter(1, 4);
    const held = gate();
    const running = limiter.run(() => held.opened);
    const deadline = new AbortController();
    const waiting = limiter.run(async () => 'never', deadline.signal);
    deadline.abort(new Error('timeout'));
    await expect(waiting).rejects.toThrow('timeout');
    expect(limiter.load.waiting).toBe(0);
    held.open();
    await running;
    expect(limiter.load.active).toBe(0);
  });

  it('frees the slot when the work fails', async () => {
    const limiter = new Limiter(1, 0);
    await expect(limiter.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await limiter.run(async () => 'ok')).toBe('ok');
  });
});
