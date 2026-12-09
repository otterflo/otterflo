import { describe, expect, it } from 'vitest';
import { changedRows, cutoff, RETENTION } from '../retention.js';

describe('retention', () => {
  it('keeps what the Privacy Policy says', () => {
    expect(RETENTION).toEqual({
      sessionDays: 90,
      lookupDays: 30,
      pluginActionDays: 90,
      pluginAskDays: 90,
      memoryNoteDays: 90,
      memoryDeclinedDays: 90,
      memoryForgottenDays: 180,
      memorySuggestionDays: 90,
      // contracts/skills.md, "What is stored": uses 13 months, changes and imports 90 days, a gone skill's state and source 30.
      skillUseDays: 396,
      skillChangeDays: 90,
      skillImportDays: 90,
      skillGoneDays: 30,
    });
  });

  it('counts back whole days', () => {
    expect(cutoff(new Date('2026-11-25T03:00:00.000Z'), 30).toISOString()).toBe('2026-10-26T03:00:00.000Z');
    expect(cutoff(new Date('2026-11-25T03:00:00.000Z'), 90).toISOString()).toBe('2026-08-27T03:00:00.000Z');
  });

  it("reads how many rows a statement changed, whichever way the driver answers", () => {
    expect(changedRows([[{ a: 1 }, { a: 1 }], 2])).toBe(2);
    expect(changedRows([[], 0])).toBe(0);
    expect(changedRows([{ a: 1 }, { a: 1 }, { a: 1 }])).toBe(3);
    expect(changedRows(undefined)).toBe(0);
  });
});
