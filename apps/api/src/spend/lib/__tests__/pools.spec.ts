import { describe, expect, it } from 'vitest';
import { fitSlices, helpersUse, ownUse, parkOf, type PoolRow, poolRefusal, poolRoom, releaseOf, settledHelperUse } from '../pools.js';

const row = (over: Partial<PoolRow> = {}): PoolRow => ({
  limitCents: 500,
  borrowedCents: 0,
  spentCents: 0,
  heldCents: 0,
  pluginSpentCents: 0,
  pluginHeldCents: 0,
  reservedCents: 0,
  helpersSpentCents: 0,
  ...over,
});

describe("a lead's pool", () => {
  it("counts what the run used: what it borrowed, or spent and holds when that is more, and its plugin calls", () => {
    expect(ownUse(row({ borrowedCents: 200, spentCents: 120, heldCents: 80 }))).toBe(200);
    // A runner that reported more than it borrowed: the report counts.
    expect(ownUse(row({ borrowedCents: 100, spentCents: 130, heldCents: 0 }))).toBe(130);
    expect(ownUse(row({ borrowedCents: 100, spentCents: 100, pluginSpentCents: 5, pluginHeldCents: 2.5 }))).toBe(107.5);
  });

  it("leaves a run that started no helpers its limit less what it used, as before", () => {
    expect(poolRoom(row({ borrowedCents: 200, spentCents: 150, heldCents: 50 }))).toBe(300);
  });

  it("keeps a lead from spending its helpers' money: their slices and what the ended ones were charged come out", () => {
    const lead = row({ borrowedCents: 100, spentCents: 60, heldCents: 40, reservedCents: 250, helpersSpentCents: 70.25 });
    expect(helpersUse(lead)).toBe(320.25);
    expect(poolRoom(lead)).toBe(79.75);
    // Never more than is there: a lead whose helpers took it all has nothing left, or less.
    expect(poolRoom(row({ borrowedCents: 300, reservedCents: 250 }))).toBe(-50);
  });

  it('fits new slices in what the pool has left, in whole cents', () => {
    const lead = row({ borrowedCents: 100, spentCents: 100, reservedCents: 150 });
    expect(fitSlices(lead, 250)).toEqual({ fits: true, leftCents: 250 });
    expect(fitSlices(lead, 251)).toEqual({ fits: false, leftCents: 250 });
    // Hundredths of a cent used leave the cent below.
    expect(fitSlices(row({ borrowedCents: 0.5, spentCents: 0.5 }), 500)).toEqual({ fits: false, leftCents: 499 });
    expect(fitSlices(row({ borrowedCents: 600 }), 10)).toEqual({ fits: false, leftCents: 0 });
  });
});

describe('a park', () => {
  it('charges the turn and gives back everything held, so the waiting lead holds nothing', () => {
    // Borrowed 300, reported 180 at the last borrow, 210 at the end of the turn.
    expect(parkOf({ spentCents: 180, heldCents: 120 }, 210)).toEqual({ deltaCents: 30, heldCents: 120, spentCents: 210 });
    // A report below what the ledger has moves nothing back.
    expect(parkOf({ spentCents: 180, heldCents: 120 }, 150)).toEqual({ deltaCents: 0, heldCents: 120, spentCents: 180 });
  });

  it("reads a woken lead's second park as the run's total over all its turns", () => {
    // Spent 210 before the first park; the woken claim borrowed 100 and spent 45: the runner reports 255.
    expect(parkOf({ spentCents: 230, heldCents: 80 }, 255)).toEqual({ deltaCents: 25, heldCents: 80, spentCents: 255 });
  });
});

describe("a helper's end", () => {
  it('takes from its lead what it was charged, its plugin calls, and its own agents at depth 2', () => {
    expect(settledHelperUse({ chargedCents: 41.5, pluginSpentCents: 0, pluginHeldCents: 0, reservedCents: 0, helpersSpentCents: 0 })).toBe(41.5);
    expect(settledHelperUse({ chargedCents: 20, pluginSpentCents: 1, pluginHeldCents: 0, reservedCents: 30, helpersSpentCents: 12 })).toBe(63);
  });
});

describe("a lead's refusal", () => {
  it("says what its own limit is, and how much of it is for the agents it started", () => {
    expect(poolRefusal(row())).toEqual({
      message: 'This run has borrowed all of its own spending limit of $5.00.',
      summary: 'The run reached its spending limit of $5.00.',
    });
    expect(poolRefusal(row({ reservedCents: 250, helpersSpentCents: 70 }))).toEqual({
      message: 'This run\'s spending limit of $5.00 is used up: $3.20 of it is for the agents it started.',
      summary: 'The run reached its spending limit of $5.00, with $3.20 of it for the subagents it started.',
    });
  });
});

describe('giving back', () => {
  it('charges what was reported spent and gives back the rest of what the run borrowed', () => {
    // Borrowed $1.57 for a call that cost $0.12.
    expect(releaseOf({ borrowedCents: 157, spentCents: 0, heldCents: 157 }, 12, 0)).toEqual({
      deltaCents: 12,
      fromHeldCents: 12,
      releasedCents: 145,
      spentCents: 12,
      heldCents: 0,
      borrowedCents: 12,
    });
  });

  it('keeps what its calls in flight reserved, and never gives back more than it held', () => {
    expect(releaseOf({ borrowedCents: 200, spentCents: 50, heldCents: 150 }, 50, 40)).toMatchObject({ releasedCents: 110, heldCents: 40, borrowedCents: 90 });
    // A parked lead holds nothing: nothing goes back.
    expect(releaseOf({ borrowedCents: 30, spentCents: 30, heldCents: 0 }, 30, 0)).toMatchObject({ releasedCents: 0, heldCents: 0, borrowedCents: 30 });
    // Spend past what it borrowed (reported late) moves what it can from held.
    expect(releaseOf({ borrowedCents: 100, spentCents: 0, heldCents: 100 }, 120, 0)).toMatchObject({ deltaCents: 120, fromHeldCents: 100, releasedCents: 0, heldCents: 0, borrowedCents: 120 });
  });
});
