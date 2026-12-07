import { describe, expect, it } from 'vitest';
import { CAPS, fillDays, ONBOARDING_STEPS, windowStart } from '../scoreboard.js';

describe("the scoreboard's window", () => {
  it('starts at midnight UTC, `days` days back with today the last', () => {
    const now = new Date('2026-12-06T18:30:00.000Z');
    expect(windowStart(now, 7).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(windowStart(now, 30).toISOString()).toBe('2026-11-07T00:00:00.000Z');
  });

  it('has every day, oldest first, with zeros for days without a count', () => {
    const now = new Date('2026-12-06T18:30:00.000Z');
    const days = fillDays(windowStart(now, 7), now, new Map([['2026-12-01', 3], ['2026-12-06', 1]]));
    expect(days).toEqual([
      { day: '2026-11-30', count: 0 },
      { day: '2026-12-01', count: 3 },
      { day: '2026-12-02', count: 0 },
      { day: '2026-12-03', count: 0 },
      { day: '2026-12-04', count: 0 },
      { day: '2026-12-05', count: 0 },
      { day: '2026-12-06', count: 1 },
    ]);
  });

  it("lists the contract's steps and caps, in its order", () => {
    expect(ONBOARDING_STEPS).toEqual(['signed_up', 'company', 'teams', 'people', 'tools', 'finished', 'first_answer']);
    expect(CAPS).toEqual(['run_spending_limit', 'run_time_limit', 'spend_budget', 'budget_reached', 'included_month', 'included_day', 'sandbox_time', 'routine_skips']);
  });
});
