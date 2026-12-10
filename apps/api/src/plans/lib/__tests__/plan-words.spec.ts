import { describe, expect, it } from 'vitest';
import {
  approvedText,
  changeText,
  cleanPlan,
  expiredText,
  NOT_PLANNING_TEXT,
  PLAN_TOOL_DESCRIPTION,
  planCardText,
  planFirstGoesTo,
  planFirstRefusedAt,
  planHoldSeconds,
  placesForPlan,
} from '../plan-words.js';

describe("propose_plan's words (contracts/agent-runs.md, \"Plan first\")", () => {
  it('tells any agent to research first, that changes wait for approval, and what each answer means', () => {
    expect(PLAN_TOOL_DESCRIPTION).toContain('first research with tools that only read');
    expect(PLAN_TOOL_DESCRIPTION).toContain('changes are blocked until a plan is approved');
    expect(PLAN_TOOL_DESCRIPTION).toContain('"Approved. Go ahead."');
    expect(PLAN_TOOL_DESCRIPTION).toContain(NOT_PLANNING_TEXT);
    expect(NOT_PLANNING_TEXT).toBe('Not in plan mode; go ahead.');
  });

  it('answers an approved plan with its steps, numbered', () => {
    expect(approvedText(['Read /Marketing/pricing.md', 'Write /Marketing/pricing-faq.md'])).toBe(
      'Approved. Go ahead.\n\nThe plan:\n1. Read /Marketing/pricing.md\n2. Write /Marketing/pricing-faq.md',
    );
  });

  it("passes the person's feedback on, and says to propose again", () => {
    expect(changeText('  Keep the FAQ on the same page. ')).toBe(
      'The person wants changes to the plan: Keep the FAQ on the same page.\n\nRevise the plan, then call propose_plan again. Changes stay blocked until a plan is approved.',
    );
    expect(changeText(null)).toMatch(/^The person wants changes to the plan\.\n\n/);
  });

  it('says how long it waited when nobody answered, and to change nothing', () => {
    expect(expiredText(300)).toBe(
      "Nobody answered your plan within 5 minutes, so changes stay blocked. Don't make changes: end your turn with your plan as your answer, so the person can read it and reply.",
    );
    expect(expiredText(60)).toContain('within 1 minute,');
    expect(expiredText(90)).toContain('within 90 seconds,');
  });

  it("titles the card with the plan's summary, in one line of at most 80 characters", () => {
    const card = planCardText('Claude Code', 'Move the pricing FAQ\ninto its own page.');
    expect(card).toEqual({ title: 'Plan: Move the pricing FAQ into its own page.', details: 'Claude Code wants to carry out this plan. Nothing changes until you approve it.' });
    const long = planCardText('Otterflo', 'x'.repeat(200));
    expect([...long.title]).toHaveLength(80);
    expect(long.title.endsWith('…')).toBe(true);
  });

  it('keeps the plan trimmed, without blank steps, and details null when empty', () => {
    expect(cleanPlan({ summary: ' Do it ', steps: [' One ', '  ', 'Two'], details: '   ' })).toEqual({ summary: 'Do it', steps: ['One', 'Two'], details: null });
    expect(cleanPlan({ summary: 'Do it', steps: ['One'], details: '## Risks' })).toEqual({ summary: 'Do it', steps: ['One'], details: '## Risks' });
  });
});

describe('where a run that plans first may go (contracts/agent-runs.md, "Plan first")', () => {
  it("refuses a start that names a person's own Mac, server or cloud machine", () => {
    for (const where of ['mac:3f8e1c2a-0000-4000-8000-000000000001', 'SERVER:3f8e1c2a-0000-4000-8000-000000000001', 'machine']) expect(planFirstRefusedAt(where)).toBe(true);
    for (const where of [null, undefined, 'auto', 'cloud', 'docker', 'runner:3f8e1c2a-0000-4000-8000-000000000001']) expect(planFirstRefusedAt(where)).toBe(false);
  });

  it("never to a person's own Mac, server or cloud machine", () => {
    for (const kind of ['mac', 'server', 'machine']) expect(planFirstGoesTo(kind)).toBe(false);
    for (const kind of ['cloud', 'runner']) expect(planFirstGoesTo(kind)).toBe(true);
    const places = [{ kind: 'mac' }, { kind: 'cloud' }, { kind: 'server' }, { kind: 'runner' }, { kind: 'machine' }];
    expect(placesForPlan(places, true).map((place) => place.kind)).toEqual(['cloud', 'runner']);
    expect(placesForPlan(places, false)).toEqual(places);
  });

  it("holds a plan for less than Codex's own MCP timeout, and as long as any card for other agents", () => {
    expect(planHoldSeconds('codex', 300)).toBe(50);
    expect(planHoldSeconds('codex', 30)).toBe(30);
    expect(planHoldSeconds('claude-code', 300)).toBe(300);
    expect(planHoldSeconds(null, 300)).toBe(300);
  });
});
