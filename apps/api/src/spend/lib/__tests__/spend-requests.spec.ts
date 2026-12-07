import { describe, expect, it } from 'vitest';
import { planGrant } from '../budget-math.js';
import { shownStatus, withAllowances } from '../spend-requests.js';
import type { BudgetState } from '../spend-types.js';

const now = new Date('2026-11-23T12:00:00Z');
const later = new Date('2026-11-30T12:00:00Z');
const earlier = new Date('2026-11-23T11:00:00Z');

describe('shownStatus', () => {
  it('shows a request being answered as pending', () => {
    expect(shownStatus('deciding', later, now)).toBe('pending');
  });

  it('shows a pending request past its expiry as expired', () => {
    expect(shownStatus('pending', earlier, now)).toBe('expired');
    expect(shownStatus('pending', later, now)).toBe('pending');
  });

  it('keeps an answer, whenever it expires', () => {
    expect(shownStatus('allowed', earlier, now)).toBe('allowed');
    expect(shownStatus('denied', earlier, now)).toBe('denied');
    expect(shownStatus('raised', earlier, now)).toBe('raised');
  });
});

describe('withAllowances', () => {
  const marketing: BudgetState = { budgetId: 'b-team', scope: 'team', subjectId: 't', name: 'Marketing', limitCents: 600, spentCents: 600, heldCents: 0 };
  const acme: BudgetState = { budgetId: 'b-ws', scope: 'workspace', subjectId: 'w', name: 'Acme Software', limitCents: 10_000, spentCents: 900, heldCents: 0 };

  it("stretches only the allowed budget's limit, by the allowance", () => {
    const stretched = withAllowances([marketing, acme], new Map([['b-team', 500]]));
    expect(stretched.map((budget) => budget.limitCents)).toEqual([1_100, 10_000]);
    // The budgets themselves are left as they are.
    expect(marketing.limitCents).toBe(600);
  });

  it('lets an allowed run borrow up to the allowance past a spent budget, and no more', () => {
    const budgets = withAllowances([marketing, acme], new Map([['b-team', 500]]));
    // Half of what is left at a time (contracts/spend.md, "Sizing holds"), and all of it for a call that needs it.
    expect(planGrant({ budgets, runRemainingCents: 2_000, minCents: 1, wantCents: 800 })).toEqual({ grantedCents: 250 });
    expect(planGrant({ budgets, runRemainingCents: 2_000, minCents: 500, wantCents: 800 })).toEqual({ grantedCents: 500 });
    const after = withAllowances([{ ...marketing, heldCents: 500 }, acme], new Map([['b-team', 500]]));
    const refused = planGrant({ budgets: after, runRemainingCents: 1_500, minCents: 1, wantCents: 100 });
    expect('refused' in refused && refused.refused !== 'run' && refused.refused.budgetId).toBe('b-team');
  });

  it('leaves every budget as it is without an allowance', () => {
    expect(withAllowances([marketing], new Map())).toEqual([marketing]);
  });
});
