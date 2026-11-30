import { describe, expect, it } from 'vitest';
import { checkSchedule, dueSlots, isTimeZone, localDateTime, nextSlot, ScheduleError, slotText } from '../cron.js';

describe('schedules', () => {
  it('takes five cron fields in an IANA time zone, tidied', () => {
    expect(checkSchedule('  0   9 * *   1 ', 'Europe/London')).toBe('0 9 * * 1');
    expect(checkSchedule('*/5 * * * *', 'UTC')).toBe('*/5 * * * *');
    expect(checkSchedule('0,30 8-17 * * 1-5', 'America/New_York')).toBe('0,30 8-17 * * 1-5');
  });

  it('refuses seconds, aliases, nonsense and unknown time zones', () => {
    expect(() => checkSchedule('0 0 9 * * 1', 'UTC')).toThrow(ScheduleError);
    expect(() => checkSchedule('@daily', 'UTC')).toThrow(/five fields/);
    expect(() => checkSchedule('nope nope nope nope nope', 'UTC')).toThrow(/not a schedule/);
    expect(() => checkSchedule('0 9 * * 1', 'Mars/Olympus')).toThrow(/not a time zone/);
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('')).toBe(false);
  });

  it('refuses schedules that fire more often than every 5 minutes, within an hour and across one', () => {
    expect(() => checkSchedule('* * * * *', 'UTC')).toThrow(/at most every 5 minutes/);
    expect(() => checkSchedule('*/4 * * * *', 'UTC')).toThrow(/at most every 5 minutes/);
    expect(() => checkSchedule('0,3 9 * * *', 'UTC')).toThrow(/at most every 5 minutes/);
    // 09:58 and then 10:01: three minutes apart across the hour.
    expect(() => checkSchedule('1,58 9-10 * * *', 'UTC')).toThrow(/at most every 5 minutes/);
    expect(() => checkSchedule('1,58 23,0 * * *', 'UTC')).toThrow(/at most every 5 minutes/);
    // One hour only: 09:01 and 09:58 are far apart, and nothing follows 09:58 until tomorrow.
    expect(checkSchedule('1,58 9 * * *', 'UTC')).toBe('1,58 9 * * *');
  });

  it('refuses a schedule that never fires', () => {
    expect(() => checkSchedule('0 9 31 2 *', 'UTC')).toThrow(ScheduleError);
  });

  it('finds the next slot in the time zone', () => {
    // 09:00 in London in November is 09:00 UTC; in June, 08:00 UTC.
    expect(nextSlot('0 9 * * 1', 'Europe/London', new Date('2026-11-23T08:59:00Z'))?.toISOString()).toBe('2026-11-23T09:00:00.000Z');
    expect(nextSlot('0 9 * * 1', 'Europe/London', new Date('2026-11-23T09:00:00Z'))?.toISOString()).toBe('2026-11-30T09:00:00.000Z');
    expect(nextSlot('0 9 * * *', 'Europe/London', new Date('2026-06-01T00:00:00Z'))?.toISOString()).toBe('2026-06-01T08:00:00.000Z');
  });

  it('follows daylight saving time: a skipped time fires once, an hour later; a repeated time fires once', () => {
    // 2026-03-08: New York's clocks go from 02:00 to 03:00, so 02:30 doesn't happen that day.
    const spring = [nextSlot('30 2 * * *', 'America/New_York', new Date('2026-03-07T12:00:00Z'))!];
    spring.push(nextSlot('30 2 * * *', 'America/New_York', spring[0]!)!);
    expect(spring.map((slot) => slot.toISOString())).toEqual(['2026-03-08T07:30:00.000Z', '2026-03-09T06:30:00.000Z']);
    // 2026-11-01: 01:00–02:00 happens twice; 01:30 fires the first time only.
    const fall = [nextSlot('30 1 * * *', 'America/New_York', new Date('2026-10-31T12:00:00Z'))!];
    fall.push(nextSlot('30 1 * * *', 'America/New_York', fall[0]!)!);
    expect(fall.map((slot) => slot.toISOString())).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-02T06:30:00.000Z']);
  });

  it('lists the slots due since the last one: the latest, then older ones newest first, capped', () => {
    const from = new Date('2026-11-23T09:00:00Z');
    expect(dueSlots('0 * * * *', 'UTC', from, new Date('2026-11-23T09:00:10Z'))).toEqual({ latest: from, older: [] });
    const { latest, older } = dueSlots('0 * * * *', 'UTC', from, new Date('2026-11-23T12:30:00Z'));
    expect(latest?.toISOString()).toBe('2026-11-23T12:00:00.000Z');
    expect(older.map((slot) => slot.toISOString())).toEqual(['2026-11-23T11:00:00.000Z', '2026-11-23T10:00:00.000Z', '2026-11-23T09:00:00.000Z']);
    expect(dueSlots('0 * * * *', 'UTC', from, new Date('2026-11-30T00:00:00Z'), 5).older).toHaveLength(5);
    expect(dueSlots('0 * * * *', 'UTC', new Date('2026-11-24T00:00:00Z'), from)).toEqual({ latest: null, older: [] });
  });

  it('writes slots as people read them in the time zone', () => {
    expect(slotText(new Date('2026-11-23T09:00:00Z'), 'Europe/London')).toBe('Monday 23 November 09:00');
    expect(slotText(new Date('2026-11-23T09:00:00Z'), 'Asia/Kolkata')).toBe('Monday 23 November 14:30');
    expect(localDateTime(new Date('2026-11-23T23:30:00Z'), 'Asia/Tokyo')).toEqual({ date: '2026-11-24', time: '08:30' });
  });
});
