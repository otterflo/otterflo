import { describe, expect, it } from 'vitest';
import { afterSeen, baselineOf, type Visit, VISIT_GAP_MS } from '../visits.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 6, 9, 0) + minutes * 60_000);
const gap = VISIT_GAP_MS / 60_000;

describe('baselineOf', () => {
  it('is null before a first visit, and while the first visit goes on', () => {
    expect(baselineOf(null, at(0))).toBeNull();
    const first: Visit = { last: { at: at(0), seq: 10 }, previous: null };
    expect(baselineOf(first, at(gap - 1))).toBeNull();
  });

  it('starts at the end of the previous visit, and stays put while this one goes on', () => {
    const visit: Visit = { last: { at: at(0), seq: 40 }, previous: { at: at(-600), seq: 12 } };
    expect(baselineOf(visit, at(5))).toEqual({ at: at(-600), seq: 12 });
    expect(baselineOf(visit, at(gap - 1))).toEqual({ at: at(-600), seq: 12 });
  });

  it('moves to the last look once the gap is long enough: that visit is over', () => {
    const visit: Visit = { last: { at: at(0), seq: 40 }, previous: { at: at(-600), seq: 12 } };
    expect(baselineOf(visit, at(gap))).toEqual({ at: at(0), seq: 40 });
    expect(baselineOf(visit, at(24 * 60))).toEqual({ at: at(0), seq: 40 });
  });
});

describe('afterSeen', () => {
  it('starts the first visit with nothing before it', () => {
    expect(afterSeen(null, at(0), 7)).toEqual({ last: { at: at(0), seq: 7 }, previous: null });
  });

  it('extends the visit within the gap, keeping where the previous one ended', () => {
    const visit: Visit = { last: { at: at(0), seq: 40 }, previous: { at: at(-600), seq: 12 } };
    expect(afterSeen(visit, at(10), 44)).toEqual({ last: { at: at(10), seq: 44 }, previous: { at: at(-600), seq: 12 } });
  });

  it('starts a new visit after the gap: the last look ends the visit before', () => {
    const visit: Visit = { last: { at: at(0), seq: 40 }, previous: { at: at(-600), seq: 12 } };
    expect(afterSeen(visit, at(gap + 5), 51)).toEqual({ last: { at: at(gap + 5), seq: 51 }, previous: { at: at(0), seq: 40 } });
  });

  it('agrees with baselineOf: the baseline a look leaves is the one a read at that moment saw', () => {
    const visit: Visit = { last: { at: at(0), seq: 40 }, previous: { at: at(-600), seq: 12 } };
    for (const minutes of [1, gap - 1, gap, 5 * 60]) {
      expect(afterSeen(visit, at(minutes), 60).previous).toEqual(baselineOf(visit, at(minutes)));
    }
  });

  it('keeps the later mark when a look comes from behind the last one', () => {
    const visit: Visit = { last: { at: at(10), seq: 40 }, previous: null };
    expect(afterSeen(visit, at(9), 41)).toEqual({ last: { at: at(10), seq: 40 }, previous: null });
  });
});
