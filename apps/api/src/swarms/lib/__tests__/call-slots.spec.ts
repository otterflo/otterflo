import { describe, expect, it } from 'vitest';
import { CallSlots } from '../call-slots.js';

describe('CallSlots', () => {
  it('lets `size` calls per key at work at once and turns the next away, each key on its own', () => {
    const slots = new CallSlots(2);
    const first = slots.take('run:r-1');
    const second = slots.take('run:r-1');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(slots.take('run:r-1')).toBeNull();
    // Another caller has slots of its own.
    expect(slots.take('run:r-2')).not.toBeNull();
    expect(slots.atWork('run:r-1')).toBe(2);
  });

  it('gives a slot back once, however often its release is called', () => {
    const slots = new CallSlots(1);
    const release = slots.take('key:k-1')!;
    release();
    release();
    expect(slots.atWork('key:k-1')).toBe(0);
    const again = slots.take('key:k-1');
    expect(again).not.toBeNull();
    // The first release, called again, doesn't free the new holder's slot.
    release();
    expect(slots.take('key:k-1')).toBeNull();
    again!();
    expect(slots.atWork('key:k-1')).toBe(0);
  });
});
