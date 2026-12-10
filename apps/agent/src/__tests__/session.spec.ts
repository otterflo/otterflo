import { describe, expect, it } from 'vitest';
import { checklistEntries, permissionAnswerOf, permissionOf, refusalText } from '../session.js';

describe("the runner's reason for a refusal", () => {
  it('reads it beside the outcome or in it, and words the refusal for the model by it', () => {
    const deny = { outcome: 'selected', optionId: 'reject_once' };
    const plan = permissionAnswerOf({ outcome: deny, _meta: { otterflo: { code: 'plan_pending', reason: ' Send your plan with propose_plan first. ' } } });
    expect(plan).toEqual({ permission: 'denied', code: 'plan_pending', reason: 'Send your plan with propose_plan first.' });
    expect(refusalText(plan, 'Run npm test')).toBe('Send your plan with propose_plan first.');
    const off = permissionAnswerOf({ outcome: { ...deny, _meta: { otterflo: { code: 'rule_off', reason: 'Commands are off.' } } } });
    expect(refusalText(off, 'Run npm test')).toBe("Commands are off. Don't try it again; carry on without it, or say what you need in your last message.");
    // An older runner says nothing: the person said no. A cancel is a stop, reason or not.
    const bare = permissionAnswerOf({ outcome: deny });
    expect(bare).toEqual({ permission: 'denied', reason: null, code: null });
    expect(refusalText(bare, 'Run npm test')).toBe("The person you work for said no to Run npm test. Don't try it again; carry on without it, or say what you need in your last message.");
    expect(refusalText(permissionAnswerOf({ outcome: { outcome: 'cancelled' }, _meta: { otterflo: { reason: 'Ended.' } } }), 'Run npm test')).toBe('Stopped: this call did not run.');
    // A reason that isn't text is none.
    expect(permissionAnswerOf({ outcome: deny, _meta: { otterflo: { reason: 42, code: '' } } })).toEqual({ permission: 'denied', reason: null, code: null });
  });
});

describe("plan first's refusal, as the runner sends it", () => {
  it("shows the model plan first's own words for a sandbox call held back while the run plans, and never 'don't try again'", () => {
    // The runner's whole answer to the built-in agent's request while its run plans first: apps/runner/src/acp.rs's test
    // of the built-in agent under plan first checks it sends exactly this.
    const plan =
      'Changes wait until your plan is approved. If propose_plan already answered "Approved. Go ahead.", try again in a moment; if not, research with tools that only read, then call propose_plan.';
    const answer = permissionAnswerOf({ outcome: { outcome: 'selected', optionId: 'reject_once' }, _meta: { otterflo: { code: 'plan_pending', reason: plan } } });
    expect(answer).toEqual({ permission: 'denied', code: 'plan_pending', reason: plan });
    expect(refusalText(answer, 'Run npm test')).toBe(plan);
  });
});

describe('the session', () => {
  it("reads the runner's answer to a permission request", () => {
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'allow_once' } })).toBe('allowed');
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'allow_always' } })).toBe('allowed');
    expect(permissionOf({ outcome: { outcome: 'selected', optionId: 'reject_once' } })).toBe('denied');
    expect(permissionOf({ outcome: { outcome: 'cancelled' } })).toBe('cancelled');
    expect(permissionOf(null)).toBe('cancelled');
  });

  it('turns a checklist into ACP plan entries, and says plainly what is wrong with one', () => {
    expect(checklistEntries({ items: [{ text: ' Read ', status: 'done' }, { text: 'Write', status: 'in_progress' }, { text: 'Send', status: 'pending' }] })).toEqual([
      { content: 'Read', priority: 'medium', status: 'completed' },
      { content: 'Write', priority: 'medium', status: 'in_progress' },
      { content: 'Send', priority: 'medium', status: 'pending' },
    ]);
    expect(() => checklistEntries({})).toThrow('update_checklist needs items');
    expect(() => checklistEntries({ items: [{ text: 'Read', status: 'started' }] })).toThrow('Item 1 needs text and a status: pending, in_progress or done.');
  });
});
