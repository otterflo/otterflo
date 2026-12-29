import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { InFlightService } from '../in-flight.service.js';

describe("In flight's lists (contracts/agent-swarms.md, \"In flight\")", () => {
  it("puts the oldest card first and keeps the caller's own runs at work", async () => {
    const dataSource = { query: async () => [] } as unknown as DataSource;
    const access = { membership: async () => ({ role: 'member' }) };
    const approvals = {
      list: async () => [
        { id: 'new', createdAt: new Date('2026-12-06T12:00:00Z') },
        { id: 'old', createdAt: new Date('2026-12-06T09:00:00Z') },
      ],
    };
    const activeRuns = {
      list: async () => [
        { id: 'mine', startedBy: { userId: 'u-alex', name: 'Alex Morgan' } },
        { id: 'theirs', startedBy: { userId: 'u-sam', name: 'Sam Taylor' } },
      ],
    };
    const github = { headChecks: async () => new Map() };
    const shareRoots = { rootsOf: async () => [] };
    const service = new InFlightService(dataSource, access as never, approvals as never, activeRuns as never, null as never, null as never, github as never, shareRoots as never);
    const answer = await service.of({ userId: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: null, activeWorkspaceId: 'w-1' }, 'w-1');
    expect(answer.cards.map((card) => card.id)).toEqual(['old', 'new']);
    expect(answer.runs.map((run) => run.id)).toEqual(['mine']);
    expect(answer.leads).toEqual([]);
    expect(answer.pullRequests).toEqual([]);
  });
});
