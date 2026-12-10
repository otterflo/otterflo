import { describe, expect, it } from 'vitest';
import { isPlanCard, planAnswerOf, planDecisionRefusal } from '../plan-cards.js';

const plan = { kind: 'plan' as const, plan: { summary: 'Do it', steps: ['One'], details: null }, mode: 'auto' as const };

describe('plan cards (contracts/agent-runs.md, "Plan first")', () => {
  it("is propose_plan's card with the plan on it", () => {
    expect(isPlanCard({ tool: 'propose_plan', card: plan })).toBe(true);
    expect(isPlanCard({ tool: 'propose_plan', card: null })).toBe(false);
    expect(isPlanCard({ tool: 'write_file', card: plan })).toBe(false);
  });

  it('reads Approve plan, Change plan and Cancel from the decision', () => {
    expect(planAnswerOf('allow_once', false)).toBe('approved');
    expect(planAnswerOf('always_allow', false)).toBe('approved');
    expect(planAnswerOf('deny', false)).toBe('changed');
    expect(planAnswerOf('deny', true)).toBe('canceled');
  });

  it('needs what to change for Change plan, and takes cancel with deny only', () => {
    expect(planDecisionRefusal({ decision: 'allow_once' })).toBeNull();
    expect(planDecisionRefusal({ decision: 'deny', message: 'Keep the FAQ on the same page.' })).toBeNull();
    expect(planDecisionRefusal({ decision: 'deny', cancel: true })).toBeNull();
    expect(planDecisionRefusal({ decision: 'deny', message: '   ' })).toBe('Say what to change in the plan, or cancel it.');
    expect(planDecisionRefusal({ decision: 'allow_once', cancel: true })).toBe('cancel goes with deny: it cancels the plan and ends the run.');
  });
});
