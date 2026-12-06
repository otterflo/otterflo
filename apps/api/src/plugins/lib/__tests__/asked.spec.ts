import { describe, expect, it } from 'vitest';
import { ASKED_DAYS, ASKED_MAX, type AskRow, rankAsked } from '../asked.js';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const ask = (provider: string, runId: string, hoursAgo: number): AskRow => ({ provider, runId, lastAt: ago(hoursAgo) });
const names: Record<string, string> = { notion: 'Notion', 'sample-app': 'Sample App', slack: 'Slack', linear: 'Linear' };
const nameOf = (provider: string) => names[provider] ?? provider;

describe('agents asked for: the ranking (contracts/plugins.md, "Agents asked for")', () => {
  it('ranks by how many runs asked, then by the newest ask, then by name', () => {
    const ranked = rankAsked(
      [
        ask('notion', 'r1', 50),
        ask('notion', 'r2', 40),
        ask('notion', 'r3', 30),
        ask('slack', 'r4', 1),
        ask('slack', 'r5', 2),
        ask('linear', 'r6', 3),
        ask('sample-app', 'r7', 3),
      ],
      { connected: new Set(), now: NOW, nameOf },
    );
    expect(ranked.map((entry) => [entry.provider, entry.runs])).toEqual([
      ['notion', 3],
      ['slack', 2],
      // The same newest ask: by name, Linear before Sample App.
      ['linear', 1],
      ['sample-app', 1],
    ]);
    expect(ranked[0]!.lastAt).toEqual(ago(30));
    expect(ranked[0]!.asks.map((one) => one.runId)).toEqual(['r3', 'r2', 'r1']);
  });

  it('counts a run once per provider, however often it asked, at its newest ask', () => {
    const ranked = rankAsked([ask('notion', 'r1', 10), ask('notion', 'r1', 2), ask('slack', 'r2', 5), ask('slack', 'r3', 6)], { connected: new Set(), now: NOW, nameOf });
    expect(ranked.map((entry) => [entry.provider, entry.runs])).toEqual([
      ['slack', 2],
      ['notion', 1],
    ]);
    expect(ranked[1]!.asks).toEqual([ask('notion', 'r1', 2)]);
  });

  it('leaves out providers the person has a plugin of, and asks older than 30 days', () => {
    const ranked = rankAsked(
      [ask('notion', 'r1', 1), ask('slack', 'r2', ASKED_DAYS * 24 + 1), ask('slack', 'r3', ASKED_DAYS * 24 - 1), ask('linear', 'r4', 1)],
      { connected: new Set(['notion']), now: NOW, nameOf },
    );
    expect(ranked.map((entry) => [entry.provider, entry.runs])).toEqual([
      ['linear', 1],
      ['slack', 1],
    ]);
    expect(rankAsked([ask('notion', 'r1', 1)], { connected: new Set(['notion']), now: NOW, nameOf })).toEqual([]);
  });

  it('lists at most twelve providers', () => {
    const rows = Array.from({ length: ASKED_MAX + 3 }, (_, index) => ask(`provider-${String(index).padStart(2, '0')}`, `r${index}`, index + 1));
    const ranked = rankAsked(rows, { connected: new Set(), now: NOW, nameOf });
    expect(ranked).toHaveLength(ASKED_MAX);
    // One run each: the newest asks first.
    expect(ranked[0]!.provider).toBe('provider-00');
  });
});
