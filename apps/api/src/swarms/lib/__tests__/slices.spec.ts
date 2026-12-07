import { describe, expect, it } from 'vitest';
import { leadReserve, MIN_SLICE, planSlices, poolLeft, type PoolState, spentOfRun, sumSpent } from '../slices.js';

const ZERO = { costCents: 0, minutes: 0 };
const pool = (over: Partial<PoolState> = {}): PoolState => ({ budget: { maxCostCents: 500, maxMinutes: 60 }, own: ZERO, reserved: ZERO, ended: ZERO, ...over });

describe("a lead's pool", () => {
  it('is the budget less its own spend, the slices reserved and what ended helpers spent, never below 0', () => {
    expect(poolLeft(pool())).toEqual({ costCents: 500, minutes: 60 });
    expect(
      poolLeft(pool({ own: { costCents: 41.5, minutes: 6 }, reserved: { costCents: 240, minutes: 30 }, ended: { costCents: 100, minutes: 10 } })),
    ).toEqual({ costCents: 118, minutes: 14 });
    expect(poolLeft(pool({ own: { costCents: 900, minutes: 90 } }))).toEqual(ZERO);
  });

  it('keeps a fifth of the budget for combining, at least $0.50 and 5 minutes, at most what is left', () => {
    expect(leadReserve({ maxCostCents: 500, maxMinutes: 60 }, { costCents: 500, minutes: 60 })).toEqual({ costCents: 100, minutes: 12 });
    expect(leadReserve({ maxCostCents: 100, maxMinutes: 15 }, { costCents: 100, minutes: 15 })).toEqual({ costCents: 50, minutes: 5 });
    expect(leadReserve({ maxCostCents: 500, maxMinutes: 60 }, { costCents: 30, minutes: 4 })).toEqual({ costCents: 30, minutes: 4 });
  });
});

describe('slices', () => {
  it('shares what is left after the reserve equally, rounded down, for helpers that give no budget', () => {
    expect(planSlices(pool(), [undefined, undefined, undefined])).toEqual({
      slices: [
        { maxCostCents: 133, maxMinutes: 16 },
        { maxCostCents: 133, maxMinutes: 16 },
        { maxCostCents: 133, maxMinutes: 16 },
      ],
    });
  });

  it('uses a budget as asked when it fits, and shares the rest; a budget may give one of the two', () => {
    expect(planSlices(pool(), [{ maxCostCents: 200, maxMinutes: 20 }, undefined, { maxMinutes: 10 }])).toEqual({
      slices: [
        { maxCostCents: 200, maxMinutes: 20 },
        // Cost: (500 - 100 reserve - 200) / 2; minutes: (60 - 12 - 30) / 1.
        { maxCostCents: 100, maxMinutes: 18 },
        { maxCostCents: 100, maxMinutes: 10 },
      ],
    });
  });

  it('lets budgets given in full take the whole pool: the reserve is for default shares', () => {
    expect(planSlices(pool(), [{ maxCostCents: 300, maxMinutes: 40 }, { maxCostCents: 200, maxMinutes: 20 }])).toEqual({
      slices: [
        { maxCostCents: 300, maxMinutes: 40 },
        { maxCostCents: 200, maxMinutes: 20 },
      ],
    });
  });

  it("refuses, with what is left for the agents, when the default shares fall below 10 cents or 3 minutes", () => {
    // 320 cents and 18 minutes spent: 180 and 12 left, 100 and 6 of them the lead's reserve.
    const result = planSlices(pool({ budget: { maxCostCents: 500, maxMinutes: 30 }, own: { costCents: 320, minutes: 18 } }), Array(8).fill(undefined));
    expect(result).toEqual({
      problem: {
        code: 'helper_budget',
        left: { costCents: 80, minutes: 6 },
        message: 'This run has $0.80 and 6 minutes left for the agents it starts. Start fewer, or give each one less.',
      },
    });
  });

  it("refuses budgets that don't fit together, and budgets below the least a helper needs", () => {
    const over = planSlices(pool(), [{ maxCostCents: 300 }, { maxCostCents: 300 }]);
    expect(over).toMatchObject({ problem: { code: 'helper_budget', left: { costCents: 500, minutes: 48 } } });
    const small = planSlices(pool(), [{ maxCostCents: MIN_SLICE.costCents - 1, maxMinutes: 10 }]);
    expect(small).toEqual({ problem: { code: 'helper_budget', left: { costCents: 500, minutes: 60 }, message: 'Give each agent at least $0.10 and 3 minutes.' } });
  });

  it('counts what helpers going reserved and what ended ones spent', () => {
    const result = planSlices(pool({ reserved: { costCents: 240, minutes: 30 }, ended: { costCents: 60, minutes: 6 } }), [undefined, undefined]);
    // 200 cents and 24 minutes left; the reserve is still a fifth of the whole budget.
    expect(result).toEqual({ slices: [{ maxCostCents: 50, maxMinutes: 6 }, { maxCostCents: 50, maxMinutes: 6 }] });
  });

  it("reserves minutes and no money for helpers on a person's own plan, and words a local agent's pool", () => {
    expect(planSlices(pool({ own: { costCents: 500, minutes: 0 } }), [undefined, undefined], { money: false })).toEqual({
      slices: [
        { maxCostCents: 0, maxMinutes: 24 },
        { maxCostCents: 0, maxMinutes: 24 },
      ],
    });
    const result = planSlices(pool({ own: { costCents: 0, minutes: 55 } }), [undefined], { money: true, who: 'pool' });
    expect(result).toMatchObject({ problem: { message: 'Your pool has $4.00 and 0 minutes left for the agents you start. Start fewer, or give each one less.' } });
  });

  it('mixes helpers on a plan and on keys in one call: only those on keys share the money, all share the minutes', () => {
    expect(planSlices(pool(), [undefined, undefined, { maxCostCents: 300 }], { money: [false, true, false] })).toEqual({
      slices: [
        // A plan's helper reserves no money, whatever its budget says.
        { maxCostCents: 0, maxMinutes: 16 },
        { maxCostCents: 400, maxMinutes: 16 },
        { maxCostCents: 0, maxMinutes: 16 },
      ],
    });
    // With no helper on keys, the money is never checked: a pool spent on money still starts plan helpers.
    expect(planSlices(pool({ own: { costCents: 500, minutes: 0 } }), [undefined], { money: [false] })).toEqual({ slices: [{ maxCostCents: 0, maxMinutes: 48 }] });
    expect(planSlices(pool({ own: { costCents: 480, minutes: 0 } }), [undefined, undefined], { money: [false, true] })).toMatchObject({
      problem: { code: 'helper_budget', message: 'This run has $0.00 and 48 minutes left for the agents it starts. Start fewer, or give each one less.' },
    });
  });

  it("turns a helper's run into what it spent: its cost (its whole slice when unknown) and its minutes, never past its slice", () => {
    const slice = { maxCostCents: 120, maxMinutes: 15 };
    expect(spentOfRun(slice, { costCents: 41, minutes: 5.2 })).toEqual({ costCents: 41, minutes: 6 });
    expect(spentOfRun(slice, { costCents: null, minutes: 40 })).toEqual({ costCents: 120, minutes: 15 });
    expect(sumSpent([{ costCents: 41, minutes: 6 }, { costCents: 120, minutes: 15 }])).toEqual({ costCents: 161, minutes: 21 });
  });
});

describe('a model call each', () => {
  const opus = { cents: 34, model: 'claude-opus-5-5' };

  it('starts helpers whose slices each hold a model call of their model', () => {
    expect(planSlices(pool(), [undefined, undefined], { money: true, calls: [opus, opus] })).toEqual({
      slices: [
        { maxCostCents: 200, maxMinutes: 24 },
        { maxCostCents: 200, maxMinutes: 24 },
      ],
    });
  });

  it('refuses up front, saying why, when the pool cannot give each one a call', () => {
    // $1.70 left, $1.00 of it kept for combining: two get $0.35 each, three would get $0.23.
    const tight = pool({ own: { costCents: 330, minutes: 0 } });
    expect(planSlices(tight, [undefined, undefined, undefined], { money: true, calls: [opus, opus, opus] })).toEqual({
      problem: {
        code: 'helper_budget',
        left: { costCents: 70, minutes: 48 },
        message: 'This run has $0.70 left for the agents it starts, and each needs at least $0.34 for one model call on claude-opus-5-5. Start fewer.',
      },
    });
    // Before, the same three would each have started with $0.23 and stopped at their first call.
    expect(planSlices(tight, [undefined, undefined, undefined])).toHaveProperty('slices');
    expect(planSlices(tight, [undefined, undefined], { money: true, calls: [opus, opus] })).toHaveProperty('slices');
  });

  it("refuses a budget given below a call, and leaves helpers on a person's plan out", () => {
    expect(planSlices(pool(), [{ maxCostCents: 20 }], { money: true, calls: [opus] })).toEqual({
      problem: { code: 'helper_budget', left: { costCents: 500, minutes: 48 }, message: 'Give each agent at least $0.34 (one model call on claude-opus-5-5) and 3 minutes.' },
    });
    expect(planSlices(pool(), [{ maxCostCents: 20 }], { money: [false], calls: [opus] })).toHaveProperty('slices');
    // A call cheaper than 10 cents needs the 10 cents it always did.
    expect(planSlices(pool(), [{ maxCostCents: 9 }], { money: true, calls: [{ cents: 4, model: 'claude-haiku-5-5' }] })).toMatchObject({
      problem: { message: 'Give each agent at least $0.10 and 3 minutes.' },
    });
  });
});

describe("what the money caps have left", () => {
  const opus = { cents: 34, model: 'claude-opus-5-5' };
  const allowance = (leftCents: number) => ({ leftCents, name: "This month's included AI" });

  it('offers slices that fit in what the included allowance has left, not the pool alone', () => {
    // $2.50 left of the month's allowance, $5.00 in the pool: the allowance binds.
    expect(planSlices(pool(), [undefined, undefined], { money: true, calls: [opus, opus], room: allowance(250) })).toEqual({
      slices: [
        { maxCostCents: 75, maxMinutes: 24 },
        { maxCostCents: 75, maxMinutes: 24 },
      ],
    });
    // More left than the pool: the pool binds, as before.
    expect(planSlices(pool(), [undefined], { money: true, calls: [opus], room: allowance(900) })).toEqual({ slices: [{ maxCostCents: 400, maxMinutes: 48 }] });
  });

  it("refuses up front, naming the allowance, when it can't give each agent a call", () => {
    // The QA's card: $1.29 left, and it offered $1.35 each.
    expect(planSlices(pool(), [undefined, undefined], { money: true, calls: [opus, opus], room: allowance(129) })).toEqual({
      problem: {
        code: 'helper_budget',
        left: { costCents: 29, minutes: 48 },
        message: "This month's included AI has $1.29 left, $0.29 of it for the agents this run starts, and each needs at least $0.34 for one model call on claude-opus-5-5. Start fewer.",
      },
    });
  });
});
