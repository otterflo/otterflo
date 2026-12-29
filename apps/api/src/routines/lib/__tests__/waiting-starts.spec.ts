import { describe, expect, it } from 'vitest';
import { waitsUntil } from '../waiting-starts.js';

const at = (time: string) => new Date(`2026-11-02T${time}:00Z`);

describe('waitsUntil', () => {
  const firing = { status: 'skipped', triggerKind: 'schedule', retryUntil: at('10:00'), createdAt: at('09:00') } as const;
  const active = { state: 'active', pausedAt: null } as const;

  it('is the end of its hour while it waits', () => {
    expect(waitsUntil(firing, active, at('09:30'))).toEqual(at('10:00'));
    expect(waitsUntil(firing, active, at('10:00'))).toBeNull();
    expect(waitsUntil(firing, active, at('10:01'))).toBeNull();
  });

  it('is null for a firing that doesn’t wait', () => {
    expect(waitsUntil({ ...firing, retryUntil: null }, active, at('09:30'))).toBeNull();
    // Started, or failed to start, since.
    for (const status of ['starting', 'started', 'failed_to_start'] as const) expect(waitsUntil({ ...firing, status }, active, at('09:30'))).toBeNull();
  });

  it('is over once its routine is paused, except for one asked for by hand while it was', () => {
    const paused = (time: string) => ({ state: 'paused', pausedAt: at(time) }) as const;
    expect(waitsUntil(firing, paused('09:10'), at('09:30'))).toBeNull();
    expect(waitsUntil({ ...firing, triggerKind: 'manual' }, paused('09:10'), at('09:30'))).toBeNull();
    expect(waitsUntil({ ...firing, triggerKind: 'manual' }, paused('08:00'), at('09:30'))).toEqual(at('10:00'));
    expect(waitsUntil(firing, paused('08:00'), at('09:30'))).toBeNull();
    // Paused without a time on record: not known to be from before, so it doesn't start.
    expect(waitsUntil({ ...firing, triggerKind: 'manual' }, { state: 'paused', pausedAt: null }, at('09:30'))).toBeNull();
  });
});
