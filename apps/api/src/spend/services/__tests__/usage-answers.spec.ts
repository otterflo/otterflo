import { describe, expect, it } from 'vitest';
import { summarize, withAnswers, type UsageRow } from '../usage.service.js';

const run: UsageRow = {
  id: 'r-1',
  kind: 'task',
  chat_id: null,
  task_id: 'MKT-1',
  agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
  model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
  status: 'finished',
  usage: { inputTokens: 100, outputTokens: 10, costCents: 12.5 },
  created_at: new Date('2026-12-01T10:00:00Z'),
  user_id: 'u-alex',
  person_name: 'Alex Morgan',
  team_id: 't-mkt',
  team_name: 'Marketing',
  money: true,
  spent_cents: '12.5000',
  held_cents: '0.0000',
  priced: true,
  settled_at: new Date('2026-12-01T10:05:00Z'),
};

describe('search answers in usage', () => {
  it('count in the total and their person’s row, never as runs', () => {
    const usage = withAnswers(summarize([run], { month: '2026-12', own: false, viewer: 'u-alex' }), [
      { user_id: 'u-alex', person_name: 'Alex Morgan', count: 3, spent_cents: '1.2500', held_cents: '0.0000', input_tokens: '3000', output_tokens: '90' },
      { user_id: 'u-sam', person_name: 'Sam Taylor', count: 1, spent_cents: '0.5000', held_cents: '0.2500', input_tokens: '900', output_tokens: '20' },
    ]);
    expect(usage.answers).toEqual({ count: 4, costCents: 1.75, heldCents: 0.25, inputTokens: 3900, outputTokens: 110 });
    expect(usage.totals).toMatchObject({ costCents: 14.25, heldCents: 0.25, inputTokens: 4000, outputTokens: 120, runs: 1 });
    expect(usage.byPerson.map((group) => [group.person?.name, group.costCents, group.runs])).toEqual([
      ['Alex Morgan', 13.75, 1],
      ['Sam Taylor', 0.5, 0],
    ]);
    // Runs' own lists don't change.
    expect(usage.byTeam).toHaveLength(1);
    expect(usage.topRuns).toHaveLength(1);
  });

  it('are none in a month without them', () => {
    expect(withAnswers(summarize([], { month: '2026-12', own: true, viewer: 'u-alex' }), []).answers).toEqual({ count: 0, costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0 });
  });
});

describe('dictation in usage (contracts/spend.md, "Dictation")', () => {
  it('counts in the total and its person’s row, with the seconds it added up, never as runs', () => {
    const usage = withAnswers(
      summarize([run], { month: '2026-12', own: false, viewer: 'u-alex' }),
      [
        { user_id: 'u-sam', person_name: 'Sam Taylor', count: 3, spent_cents: '0.2250', held_cents: '0.0000', input_tokens: '0', output_tokens: '0', seconds: '30.00' },
        { user_id: 'u-alex', person_name: 'Alex Morgan', count: 1, spent_cents: '0.0450', held_cents: '4.5000', input_tokens: '0', output_tokens: '0', seconds: '6.00' },
      ],
      'dictation',
    );
    expect(usage.dictation).toEqual({ count: 4, costCents: 0.27, heldCents: 4.5, inputTokens: 0, outputTokens: 0, seconds: 36 });
    expect(usage.totals.costCents).toBeCloseTo(12.77, 4);
    expect(usage.totals.runs).toBe(1);
    expect(usage.byPerson.find((group) => group.person?.userId === 'u-sam')).toMatchObject({ costCents: 0.225, runs: 0 });
    // The other lines carry no seconds.
    expect(withAnswers(summarize([], { month: '2026-12', own: false, viewer: 'u-alex' }), [], 'images').images).toEqual({ count: 0, costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0 });
  });
});
