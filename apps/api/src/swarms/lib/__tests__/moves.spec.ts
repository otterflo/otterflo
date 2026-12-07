import { describe, expect, it } from 'vitest';
import { cantMoveWords, isRunOfHelper, MOVE_STOPPER, moveOfHelper } from '../moves.js';

const SLICE = { maxCostCents: 200, maxMinutes: 20 };
const started = new Date('2026-12-07T10:00:00Z');

describe('a moved helper', () => {
  it('belongs to its helper by its runs, or by its swarm and task while its row still names the old run', () => {
    const row = { swarmId: 's1', taskId: 'DEV-14', runIds: ['r1'] };
    expect(isRunOfHelper(row, { id: 'r1', swarmId: 's1', taskId: 'DEV-14' })).toBe(true);
    // A run a move just started: its row doesn't list it yet, but its swarm and task name the helper.
    expect(isRunOfHelper(row, { id: 'r2', swarmId: 's1', taskId: 'dev-14' })).toBe(true);
    expect(isRunOfHelper(row, { id: 'r3', swarmId: 's2', taskId: 'DEV-14' })).toBe(false);
    expect(isRunOfHelper(row, { id: 'r4', swarmId: null, taskId: 'DEV-14' })).toBe(false);
  });

  it('carries what its slice has left, after what its old run spent', () => {
    const run = { usage: { costCents: 55.4 }, startedAt: started, finishedAt: new Date(started.getTime() + 6.5 * 60_000) };
    expect(moveOfHelper({ slice: SLICE, plan: null }, run, new Date())).toEqual({ budget: { maxCostCents: 144, maxMinutes: 13 }, spent: { costCents: 55.4, minutes: 7 } });
    // Still going: its minutes count to now.
    const going = { usage: { costCents: 0 }, startedAt: started, finishedAt: null };
    expect(moveOfHelper({ slice: SLICE, plan: null }, going, new Date(started.getTime() + 4 * 60_000))).toEqual({ budget: { maxCostCents: 200, maxMinutes: 16 }, spent: { costCents: 0, minutes: 4 } });
    // Never started: the whole slice.
    expect(moveOfHelper({ slice: SLICE, plan: null }, { usage: { costCents: 0 }, startedAt: null, finishedAt: null }, new Date())).toEqual({ budget: SLICE, spent: { costCents: 0, minutes: 0 } });
  });

  it("can't be carried on its person's plan, past its slice, or with a cost nobody knows", () => {
    const run = { usage: { costCents: 0 }, startedAt: null, finishedAt: null };
    expect(moveOfHelper({ slice: SLICE, plan: { where: 'mac:m1' } }, run, new Date())).toEqual({ cannot: "it runs on its person's own plan, where the run that started it runs" });
    expect(moveOfHelper({ slice: SLICE, plan: null }, { ...run, usage: { costCents: 199.5 } }, new Date())).toEqual({ cannot: 'its share of the budget is spent' });
    expect(moveOfHelper({ slice: SLICE, plan: null }, { usage: { costCents: 0 }, startedAt: started, finishedAt: new Date(started.getTime() + 20 * 60_000) }, new Date())).toEqual({
      cannot: 'its share of the budget is spent',
    });
    // An unpriced model's spend counts as its whole slice, as when a helper ends.
    expect(moveOfHelper({ slice: SLICE, plan: null }, { ...run, usage: { costCents: null } }, new Date())).toEqual({ cannot: 'its share of the budget is spent' });
  });

  it('says why it stopped instead, and stops as one its lead may start again', () => {
    expect(cantMoveWords('Claude Code', 'alex-server', 'its share of the budget is spent')).toBe(
      "Claude Code was started by another run, and it can't carry on at alex-server with what it was given (its share of the budget is spent), so it stopped. The run that started it hears, and can start it again.",
    );
    expect(MOVE_STOPPER).toEqual({ kind: 'lead_ended', name: 'Its move' });
  });
});
