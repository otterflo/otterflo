import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { jitterSeconds, jitterSql, startsAt } from '../jitter.js';

describe('routine jitter', () => {
  it('gives each routine the same delay every time, inside the window', () => {
    const id = '6f1c3d20-0000-4000-8000-000000000001';
    const first = jitterSeconds(id, 120);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(120);
    expect(jitterSeconds(id, 120)).toBe(first);
    // Postgres prints uuids in lowercase: the same id in capitals gets the same delay.
    expect(jitterSeconds(id.toUpperCase(), 120)).toBe(first);
  });

  it('spreads routines across the window', () => {
    const delays = Array.from({ length: 400 }, () => jitterSeconds(randomUUID(), 120));
    expect(delays.every((delay) => Number.isInteger(delay) && delay >= 0 && delay < 120)).toBe(true);
    // 400 routines over 120 seconds: many different seconds, and both halves of the window.
    expect(new Set(delays).size).toBeGreaterThan(60);
    expect(delays.some((delay) => delay < 60)).toBe(true);
    expect(delays.some((delay) => delay >= 60)).toBe(true);
  });

  it('adds nothing with a window of 0', () => {
    expect(jitterSeconds(randomUUID(), 0)).toBe(0);
    expect(jitterSql('"id"', 0)).toBe('0');
    const slot = new Date('2026-11-30T09:00:00.000Z');
    expect(startsAt(slot, randomUUID(), 0)).toEqual(slot);
  });

  it('starts a slot its delay later, and says the same in SQL', () => {
    const id = '0b9e6a52-7d1f-4c3a-9e2b-1a2b3c4d5e6f';
    const slot = new Date('2026-11-30T09:00:00.000Z');
    expect(startsAt(slot, id, 120).getTime() - slot.getTime()).toBe(jitterSeconds(id, 120) * 1000);
    expect(jitterSql('a."id"', 120)).toBe(`((('x' || substr(md5(a."id"::text), 1, 7))::bit(28)::int) % 120)`);
  });
});
