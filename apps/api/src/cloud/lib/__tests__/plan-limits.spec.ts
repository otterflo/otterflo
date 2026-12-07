import { describe, expect, it } from 'vitest';
import { readMode, readPlanLimit, resetsOn } from '../plan-limits.js';

describe("Otterflo Cloud's plan limits, as the server reads them", () => {
  it("reads whose limit a refusal names, when it resets and the cloud's plan", () => {
    expect(readPlanLimit({ scope: 'person', resetsAt: '2027-01-01T00:00:00.000Z', mode: 'alpha' })).toEqual({
      scope: 'person',
      resetsAt: '2027-01-01T00:00:00.000Z',
      mode: 'alpha',
    });
    for (const scope of ['payer', 'person', 'share', 'deployment']) expect(readPlanLimit({ scope }).scope).toBe(scope);
  });

  it("reads anything unknown as the payer's own limit, with no plan said (a cloud from before the spend guard)", () => {
    expect(readPlanLimit(undefined)).toEqual({ scope: 'payer', resetsAt: null, mode: null });
    expect(readPlanLimit({ scope: 'team', resetsAt: 'soon', mode: 'gold' })).toEqual({ scope: 'payer', resetsAt: null, mode: null });
    expect(readMode('billing')).toBe('billing');
    expect(readMode(7)).toBeNull();
  });

  it("says a reset's day in UTC as the month's short name and the day", () => {
    expect(resetsOn('2027-01-01T00:00:00.000Z')).toBe('Jan 1');
    expect(resetsOn(new Date('2026-12-07T00:00:00Z'))).toBe('Dec 7');
    // Midnight UTC is still the 1st, wherever the server runs.
    expect(resetsOn('2026-12-01T00:00:00.000Z')).toBe('Dec 1');
  });
});
