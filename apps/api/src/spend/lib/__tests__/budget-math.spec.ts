import { describe, expect, it } from 'vitest';
import {
  bindingBudget,
  budgetLabel,
  dollars,
  isSpent,
  levelsReached,
  monthKey,
  monthName,
  monthOf,
  parseMonth,
  percentOf,
  planGrant,
  refusalSummary,
  remaining,
  startRefusal,
  subjectsOf,
  waitingMessage,
  waitingSummary,
} from '../budget-math.js';
import type { BudgetState } from '../spend-types.js';

const budget = (over: Partial<BudgetState> = {}): BudgetState => ({
  budgetId: 'b-1',
  scope: 'team',
  subjectId: 't-1',
  name: 'Marketing',
  limitCents: 10_000,
  spentCents: 0,
  heldCents: 0,
  ...over,
});

describe('months', () => {
  it('counts in calendar months, in UTC', () => {
    expect(monthOf(new Date('2026-11-30T23:59:59Z'))).toBe('2026-11-01');
    expect(monthOf(new Date('2026-12-01T00:00:00Z'))).toBe('2026-12-01');
    expect(parseMonth('2026-11')).toBe('2026-11-01');
    expect(parseMonth('2026-13')).toBeNull();
    expect(parseMonth('November')).toBeNull();
    expect(monthKey('2026-11-01')).toBe('2026-11');
    expect(monthName('2026-11-01')).toBe('November');
  });
});

describe('what a budget has left', () => {
  it('takes away what was spent and what runs hold now', () => {
    expect(remaining(budget({ spentCents: 6_000.25, heldCents: 300 }))).toBe(3_699.75);
    expect(isSpent(budget({ spentCents: 9_999.5 }))).toBe(true);
    expect(isSpent(budget({ spentCents: 9_000, heldCents: 1_000 }))).toBe(true);
    expect(isSpent(budget({ spentCents: 9_998 }))).toBe(false);
    expect(dollars(10_000)).toBe('$100.00');
    expect(dollars(-5)).toBe('$0.00');
  });
});

describe('slices', () => {
  it('grants the most that fits in every budget and in the run, in whole cents', () => {
    const team = budget({ spentCents: 9_950.5 });
    const workspace = budget({ budgetId: 'b-2', scope: 'workspace', subjectId: 'w-1', name: 'Acme', limitCents: 1_000_000 });
    expect(planGrant({ budgets: [team, workspace], runRemainingCents: 500, minCents: 10, wantCents: 100 })).toEqual({ grantedCents: 49 });
    // While another run holds money in it: half of the 49.50 left (contracts/spend.md, "Sizing holds"), never less than the call's floor.
    const shared = { ...team, spentCents: 9_900.5, heldCents: 50 };
    expect(planGrant({ budgets: [shared, workspace], runRemainingCents: 500, minCents: 10, wantCents: 100 })).toEqual({ grantedCents: 24 });
    expect(planGrant({ budgets: [shared, workspace], runRemainingCents: 500, minCents: 40, wantCents: 100 })).toEqual({ grantedCents: 40 });
    // What the run holds itself isn't another run's.
    expect(planGrant({ budgets: [shared, workspace], runRemainingCents: 500, minCents: 10, wantCents: 100, runHeldCents: 50 })).toEqual({ grantedCents: 49 });
    // No budget: only the run's own limit.
    expect(planGrant({ budgets: [], runRemainingCents: 500, minCents: 30, wantCents: 100 })).toEqual({ grantedCents: 100 });
    expect(planGrant({ budgets: [], runRemainingCents: 60, minCents: 30, wantCents: 100 })).toEqual({ grantedCents: 60 });
    // A call that needs more than a slice asks for it.
    expect(planGrant({ budgets: [workspace], runRemainingCents: 5_000, minCents: 250.2, wantCents: 100 })).toEqual({ grantedCents: 251 });
  });

  it('refuses less than the call needs, naming the budget with the least left', () => {
    const team = budget({ spentCents: 9_990 });
    const person = budget({ budgetId: 'b-3', scope: 'person', subjectId: 'u-1', name: 'Alex Morgan', spentCents: 9_995 });
    const workspace = budget({ budgetId: 'b-2', scope: 'workspace', subjectId: 'w-1', name: 'Acme', limitCents: 1_000_000 });
    expect(planGrant({ budgets: [team, person, workspace], runRemainingCents: 500, minCents: 20, wantCents: 100 })).toEqual({ refused: person, retryable: false });
    expect(planGrant({ budgets: [workspace], runRemainingCents: 10, minCents: 20, wantCents: 100 })).toEqual({ refused: 'run', retryable: false });
  });

  it("shares a small allowance between runs going at once instead of letting the first take it", () => {
    // The QA's $5 included allowance: each call's worst case is $1.57, its floor $0.34.
    let held = 0;
    const grants: number[] = [];
    for (let run = 0; run < 4; run++) {
      const allowance = budget({ budgetId: 'included:month', scope: 'workspace', limitCents: 500, heldCents: held });
      const grant = planGrant({ budgets: [allowance], runRemainingCents: 500, minCents: 34, wantCents: 157 });
      expect(grant).toHaveProperty('grantedCents');
      grants.push((grant as { grantedCents: number }).grantedCents);
      held += grants.at(-1)!;
    }
    expect(grants).toEqual([157, 157, 93, 46]);
    expect(held).toBeLessThanOrEqual(500);
  });

  it("says a refusal is retryable when only other runs' holds stand in the way", () => {
    const allowance = budget({ budgetId: 'included:month', scope: 'workspace', limitCents: 500, spentCents: 100, heldCents: 380 });
    expect(planGrant({ budgets: [allowance], runRemainingCents: 500, minCents: 34, wantCents: 157, runHeldCents: 0 })).toEqual({ refused: allowance, retryable: true });
    // What this run holds itself doesn't come back to it.
    expect(planGrant({ budgets: [allowance], runRemainingCents: 500, minCents: 34, wantCents: 157, runHeldCents: 380 })).toEqual({ refused: allowance, retryable: false });
    // Spent is spent.
    const spent = budget({ limitCents: 500, spentCents: 480, heldCents: 10 });
    expect(planGrant({ budgets: [spent], runRemainingCents: 500, minCents: 34, wantCents: 157 })).toEqual({ refused: spent, retryable: false });
  });

  it('names the narrowest budget when several have as little left', () => {
    const team = budget({ spentCents: 10_000 });
    const person = budget({ budgetId: 'b-3', scope: 'person', subjectId: 'u-1', name: 'Alex Morgan', spentCents: 10_000 });
    const workspace = budget({ budgetId: 'b-2', scope: 'workspace', subjectId: 'w-1', name: 'Acme', spentCents: 10_000 });
    expect(bindingBudget([workspace, team, person])).toBe(person);
    expect(bindingBudget([workspace, team])).toBe(team);
    expect(bindingBudget([budget()])).toBeNull();
  });
});

describe('who a run charges', () => {
  it('charges the person, the team and the workspace, in the order the ledger locks them', () => {
    expect(subjectsOf({ workspaceId: 'w', userId: 'u', teamId: 't' })).toEqual([
      { scope: 'person', id: 'u' },
      { scope: 'team', id: 't' },
      { scope: 'workspace', id: 'w' },
    ]);
  });

  it('charges a chat run, which has no team, to its person and the workspace', () => {
    expect(subjectsOf({ workspaceId: 'w', userId: 'u', teamId: null })).toEqual([
      { scope: 'person', id: 'u' },
      { scope: 'workspace', id: 'w' },
    ]);
  });
});

describe('the Inbox levels', () => {
  it('reaches 80% and 100% of the limit', () => {
    expect(levelsReached(10_000, 7_999.99)).toEqual([]);
    expect(levelsReached(10_000, 8_000)).toEqual([80]);
    expect(levelsReached(10_000, 10_000)).toEqual([80, 100]);
    expect(percentOf(10_000, 8_123)).toBe(81);
  });
});

describe('messages', () => {
  it('names the budget and its month', () => {
    expect(budgetLabel(budget(), '2026-11-01')).toBe("Marketing's budget for November");
    expect(budgetLabel(budget({ name: 'Ops Ninjas' }), '2026-11-01')).toBe("Ops Ninjas' budget for November");
    expect(budgetLabel(budget({ scope: 'workspace', name: 'Acme' }), '2026-11-01')).toBe("The Acme workspace's budget for November");
    expect(refusalSummary(budget({ spentCents: 10_000 }), '2026-11-01')).toBe("Marketing's budget for November is spent.");
    expect(refusalSummary(budget({ spentCents: 9_960 }), '2026-11-01')).toBe("Marketing's budget for November has $0.40 left, less than the next model call could cost.");
    expect(startRefusal(budget({ spentCents: 10_000 }), '2026-11-01')).toBe("Marketing's budget for November is spent: $100.00 of $100.00. An owner or admin can raise it.");
    expect(startRefusal(budget({ spentCents: 9_500, heldCents: 500 }), '2026-11-01')).toBe(
      "Marketing's budget for November is waiting on other runs' reservations: $95.00 of $100.00 is spent, and $5.00 is held by runs going now. Try again when they finish, or an owner or admin can raise it.",
    );
    // Short only of other runs' holds: it says so, never that the budget is spent.
    expect(waitingSummary(budget({ spentCents: 9_885, heldCents: 100 }), '2026-11-01')).toBe(
      "Marketing's budget for November is waiting on other runs' reservations: $1.15 is left, and runs going now hold $1.00 of it.",
    );
    expect(waitingMessage(budget({ spentCents: 9_885, heldCents: 115 }), '2026-11-01')).toBe(
      "Marketing's budget for November is waiting on other runs' reservations: $1.15 is left, and runs going now hold $1.15 of it. Try again when they finish.",
    );
  });
});
