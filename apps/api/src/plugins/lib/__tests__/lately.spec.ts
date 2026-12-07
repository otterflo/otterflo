import { describe, expect, it } from 'vitest';
import { branchStep, dayCounts, type LatelyItem, pageOf, utcDayStart } from '../lately.js';

const NOW = new Date('2026-12-06T09:30:00.000Z');

const item = (id: string, at: string): LatelyItem => ({
  id,
  plugin: { id: 'p', kind: 'account', provider: 'notion', name: 'hello@acme.example' },
  summary: 'Read a page',
  effect: 'read',
  ability: { id: 'read', label: 'Read pages and databases' },
  outcome: 'ran',
  live: false,
  agent: { id: 'claude-code', name: 'Claude Code' },
  person: { userId: 'u', name: 'Sam Taylor' },
  where: null,
  decidedBy: null,
  waitingFor: null,
  runId: null,
  approvalId: null,
  items: 1,
  at,
});

describe('Lately (contracts/plugins.md, "Activity")', () => {
  it('counts the last seven UTC days, oldest first and today last', () => {
    expect(utcDayStart(NOW).toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(utcDayStart(NOW, 6).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    const days = dayCounts(
      [
        new Date('2026-11-29T23:59:59.999Z'), // before the window
        new Date('2026-11-30T00:00:00.000Z'), // the first day
        new Date('2026-12-02T12:00:00.000Z'),
        new Date('2026-12-02T13:00:00.000Z'),
        new Date('2026-12-06T00:00:00.000Z'), // today
        new Date('2026-12-06T09:29:00.000Z'),
        new Date('2026-12-07T00:00:00.000Z'), // tomorrow, from a clock ahead
      ],
      NOW,
    );
    expect(days).toEqual([1, 0, 2, 0, 0, 0, 2]);
    expect(dayCounts([], NOW)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("pages items from every place newest first, with the next page's before", () => {
    const items = [item('call:a', '2026-12-06T09:00:00.000Z'), item('query:b', '2026-12-06T08:00:00.000Z'), item('branch:c', '2026-12-06T09:10:00.000Z')];
    expect(pageOf(items, 2)).toEqual({ items: [items[2], items[0]], next: '2026-12-06T09:00:00.000Z' });
    expect(pageOf(items, 3)).toEqual({ items: [items[2], items[0], items[1]], next: null });
  });

  it("says a branch's latest step: merged, pushed to its pull request, or pushed", () => {
    const branch = { branch: 'otterflo/sup-41', repo: 'acme/app', pushedAt: new Date('2026-12-05T10:00:00Z'), prNumber: null, prTitle: null, mergedAt: null };
    expect(branchStep(branch)).toEqual({ summary: 'Pushed otterflo/sup-41 to acme/app', at: branch.pushedAt });
    expect(branchStep({ ...branch, prNumber: 12, prTitle: ' Fix the login ' })).toEqual({ summary: 'Pushed to pull request #12: Fix the login', at: branch.pushedAt });
    expect(branchStep({ ...branch, prNumber: 12, prTitle: null })?.summary).toBe('Pushed to pull request #12');
    const merged = new Date('2026-12-06T08:00:00Z');
    expect(branchStep({ ...branch, prNumber: 12, prTitle: 'Fix the login', mergedAt: merged })).toEqual({ summary: 'Merged pull request #12', at: merged });
    // Never pushed: nothing went to GitHub.
    expect(branchStep({ ...branch, pushedAt: null })).toBeNull();
  });
});
