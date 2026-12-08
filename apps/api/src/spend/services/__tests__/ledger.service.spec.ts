import { describe, expect, it } from 'vitest';
import { includedShort } from '../ledger.service.js';

describe('included AI with money left, but less than a call needs', () => {
  it('says how much the call needs and how much is left, and when it starts again', () => {
    expect(includedShort('month', '2026-12-01', { needCents: 118.4, leftCents: 117 })).toEqual({
      message: "This run's next call needs about $1.18 and this month's included AI has $1.17 left. Add your own model key in Settings › Models, or wait until Jan 1.",
      summary: "This month's included AI has $1.17 left, less than the run's next call needs.",
    });
    expect(includedShort('month', '2026-07-01', { needCents: 40, leftCents: 12 }).message).toContain('wait until Aug 1.');
    expect(includedShort('day', '2026-12-01', { needCents: 40, leftCents: 12 }).message).toBe(
      "This run's next call needs about $0.40 and today's included AI has $0.12 left. Add your own model key in Settings › Models, or wait until tomorrow.",
    );
    expect(includedShort('month', '2026-12-01', { needCents: 40, leftCents: 12, who: 'answer' }).summary).toBe(
      "This month's included AI has $0.12 left, less than this answer needs.",
    );
  });
});
