import { describe, expect, it } from 'vitest';
import { REPORTS_PER_CLIENT, REPORTS_PER_INSTANCE, ReportLimits } from '../report-limits.js';

describe('ReportLimits', () => {
  it('takes 20 a minute from one address, then drops until the minute ends', () => {
    let now = 0;
    const limits = new ReportLimits(() => now);
    for (let i = 0; i < REPORTS_PER_CLIENT; i += 1) expect(limits.take('192.0.2.1')).toBe(true);
    expect(limits.take('192.0.2.1')).toBe(false);
    expect(limits.take('192.0.2.2')).toBe(true);
    now = 60_000;
    expect(limits.take('192.0.2.1')).toBe(true);
  });

  it('counts an IPv6 client by its /64, and caps the instance as a whole', () => {
    const limits = new ReportLimits(() => 0);
    for (let i = 0; i < REPORTS_PER_CLIENT; i += 1) expect(limits.take(`2001:db8:1:2::${i.toString(16)}`)).toBe(true);
    expect(limits.take('2001:db8:1:2::ffff')).toBe(false);

    const busy = new ReportLimits(() => 0);
    let taken = 0;
    for (let i = 0; i < REPORTS_PER_INSTANCE + 50; i += 1) if (busy.take(`198.51.${Math.floor(i / 250)}.${i % 250}`)) taken += 1;
    expect(taken).toBe(REPORTS_PER_INSTANCE);
  });
});
