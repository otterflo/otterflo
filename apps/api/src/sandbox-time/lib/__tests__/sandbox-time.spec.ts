import { describe, expect, it } from 'vitest';
import { minuteRecords, monthBounds, personScope, SANDBOX_TIME_SPENT, SANDBOX_TIME_SPENT_FREE, sandboxTimeMessage, sandboxTimeOn, standardUnits, stateOf } from '../sandbox-time.js';

describe('sandbox time', () => {
  it('counts a standard sandbox as one, a bigger one in proportion, a smaller one as one', () => {
    expect(standardUnits({ vcpus: 2, memoryMb: 2048 })).toBe(1);
    expect(standardUnits({ vcpus: 4, memoryMb: 2048 })).toBe(2);
    expect(standardUnits({ vcpus: 2, memoryMb: 8192 })).toBe(4);
    expect(standardUnits({ vcpus: 1, memoryMb: 1024 })).toBe(1);
  });

  it('writes three records a minute, with the raw seconds beside the standard ones', () => {
    const rows = minuteRecords({
      ref: 'isbx_1:29765212',
      workspaceId: 'w',
      kind: 'run',
      size: { vcpus: 4, memoryMb: 4096 },
      provider: 'e2b',
      region: null,
      sessionId: 's',
      machineId: null,
      runId: 'r',
      userId: null,
      seconds: 30,
      at: new Date('2026-11-28T12:00:00Z'),
    });
    expect(rows.map((row) => [row.meter, row.quantity])).toEqual([
      ['sandbox_seconds', 60],
      ['vcpu_seconds', 120],
      ['memory_gib_seconds', 120],
    ]);
    expect(rows[0]).toMatchObject({ ref: 'isbx_1:29765212', runId: 'r', dimensions: { kind: 'run', provider: 'e2b', sessionId: 's', runId: 'r', size: { vcpus: 4, memoryMb: 4096 } } });
  });

  it('reads what billing said: used up with extra time off is spent, with it on overage', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    const resetsAt = new Date('2026-12-01T00:00:00Z');
    expect(stateOf(null, now)).toBe('included');
    expect(stateOf({ state: 'warning', overage: false, capReached: false, resetsAt }, now)).toBe('included');
    expect(stateOf({ state: 'reached', overage: false, capReached: false, resetsAt }, now)).toBe('spent');
    expect(stateOf({ state: 'reached', overage: true, capReached: false, resetsAt }, now)).toBe('overage');
    expect(stateOf({ state: 'reached', overage: true, capReached: true, resetsAt }, now)).toBe('spent');
    expect(stateOf({ state: 'reached', overage: false, capReached: false, resetsAt: new Date(now - 1) }, now)).toBe('included');
  });

  it('is off unless SANDBOX_TIME=on, and knows a month', () => {
    expect(sandboxTimeOn({})).toBe(false);
    expect(sandboxTimeOn({ SANDBOX_TIME: 'on' })).toBe(true);
    expect(monthBounds('2026-12')).toEqual({ start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') });
  });
});

describe("sandbox time at the door: the alpha's spend guard's words (contracts/plans-and-billing.md)", () => {
  const resetsAt = new Date('2027-01-01T00:00:00Z');

  it("keeps a person's own time apart from any workspace's", () => {
    expect(personScope('7D3F2C1A-4B5E-4C6D-8E9F-0A1B2C3D4E5F')).toBe('person:7d3f2c1a-4b5e-4c6d-8e9f-0a1b2c3d4e5f');
  });

  it("says whose time is used up and when it resets, before billing", () => {
    expect(sandboxTimeMessage({ scope: 'workspace', resetsAt, mode: 'alpha' })).toBe("This workspace has used this month's Otterflo cloud time. It resets on Jan 1, or run on your own runner.");
    expect(sandboxTimeMessage({ scope: 'person', resetsAt, mode: 'alpha' })).toBe(
      "You've used this month's Otterflo cloud time across your workspaces. It resets on Jan 1, or run on your own runner.",
    );
    // No plan said (a cloud from before): nothing to buy either.
    expect(sandboxTimeMessage({ scope: 'workspace', resetsAt, mode: null }, true)).not.toMatch(/credit|Upgrade/);
  });

  it("keeps the paid plans' words behind billing", () => {
    expect(sandboxTimeMessage({ scope: 'workspace', resetsAt, mode: 'billing' })).toBe(SANDBOX_TIME_SPENT);
    expect(sandboxTimeMessage({ scope: 'workspace', resetsAt, mode: 'billing' }, true)).toBe(SANDBOX_TIME_SPENT_FREE);
  });
});
