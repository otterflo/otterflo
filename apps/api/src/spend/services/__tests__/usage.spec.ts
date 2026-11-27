import { describe, expect, it } from 'vitest';
import { summarize, type UsageRow } from '../usage.service.js';

const row = (over: Partial<UsageRow>): UsageRow => ({
  id: 'r-1',
  kind: 'task',
  chat_id: null,
  task_id: 'MKT-1',
  agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' },
  model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
  status: 'finished',
  usage: { inputTokens: 100, outputTokens: 10, costCents: 12.5 },
  created_at: new Date('2026-11-10T10:00:00Z'),
  user_id: 'u-alex',
  person_name: 'Alex Morgan',
  team_id: 't-mkt',
  team_name: 'Marketing',
  money: true,
  spent_cents: '12.5000',
  held_cents: '0.0000',
  priced: true,
  settled_at: new Date('2026-11-10T10:05:00Z'),
  ...over,
});

describe('usage totals', () => {
  it('adds up runs by team, person, agent and model, most first', () => {
    const usage = summarize(
      [
        row({}),
        row({
          id: 'r-2',
          kind: 'chat',
          chat_id: 'c-1',
          task_id: null,
          team_id: null,
          team_name: null,
          user_id: 'u-casey',
          person_name: 'Casey Carter',
          spent_cents: '40.0000',
          usage: { inputTokens: 5, outputTokens: 5, costCents: 40 },
        }),
        row({ id: 'r-3', status: 'running', settled_at: null, spent_cents: '3.0000', held_cents: '97.0000', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 } }),
        row({
          id: 'r-4',
          model: { provider: 'openai-compatible', id: 'llama3.3:70b' },
          priced: false,
          spent_cents: '0',
          usage: { inputTokens: 50, outputTokens: 50, costCents: null },
        }),
      ],
      { month: '2026-11', own: false, viewer: 'u-alex' },
    );
    expect(usage.scope).toBe('workspace');
    expect(usage.totals).toEqual({ costCents: 55.5, heldCents: 97, inputTokens: 155, outputTokens: 65, runs: 4, unpricedRuns: 1 });
    expect(usage.byTeam.map((group) => [group.team?.name ?? null, group.costCents, group.runs])).toEqual([
      [null, 40, 1],
      ['Marketing', 15.5, 3],
    ]);
    expect(usage.byPerson.map((group) => group.person?.name)).toEqual(['Casey Carter', 'Alex Morgan']);
    expect(usage.byModel.map((group) => group.model?.id)).toEqual(['claude-sonnet-5-5', 'llama3.3:70b']);
    // Someone else's chat run shows its cost, not its chat.
    expect(usage.topRuns[0]).toMatchObject({ runId: 'r-2', chatId: null, contentHidden: true, costCents: 40 });
    expect(usage.topRuns.map((run) => run.runId)).toEqual(['r-2', 'r-1', 'r-3', 'r-4']);
  });

  it('counts tokens but no money for runs on a person’s own plan', () => {
    const usage = summarize([row({ money: false, spent_cents: '0', usage: { inputTokens: 1_000, outputTokens: 200, costCents: null } })], {
      month: '2026-11',
      own: true,
      viewer: 'u-alex',
    });
    expect(usage.scope).toBe('own');
    expect(usage.totals).toMatchObject({ costCents: 0, inputTokens: 1_000, outputTokens: 200, unpricedRuns: 0 });
  });
});
