import { describe, expect, it } from 'vitest';
import type { UsageDto } from '../../dto/spend.dto.js';
import { withSandboxTime } from '../usage.service.js';

const group = (extra: Partial<UsageDto['byTeam'][number]>) => ({ costCents: 0, inputTokens: 0, outputTokens: 0, runs: 1, ...extra });

describe("Usage's sandbox time", () => {
  it("adds the month's seconds, and each team's, person's and agent's", () => {
    const usage = {
      month: '2026-11',
      scope: 'workspace',
      totals: { costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0, runs: 2, unpricedRuns: 0 },
      byTeam: [group({ team: { id: 't1', name: 'Engineering' } }), group({ team: null })],
      byPerson: [group({ person: { userId: 'u1', name: 'Alex Morgan' } }), group({ person: { userId: 'u2', name: 'Sam Taylor' } })],
      byAgent: [group({ agent: { id: 'claude-code', name: 'Claude Code' } })],
      byModel: [],
      topRuns: [],
    } as unknown as UsageDto;
    withSandboxTime(usage, {
      includedSeconds: 100,
      usedSeconds: 130,
      overageSeconds: 30,
      byTeam: new Map<string | null, number>([['t1', 90], [null, 40]]),
      byPerson: new Map([['u1', 130]]),
      byAgent: new Map([['claude-code', 130]]),
    });
    expect(usage.sandbox).toEqual({ includedSeconds: 100, usedSeconds: 130, overageSeconds: 30 });
    expect(usage.totals.sandboxSeconds).toBe(130);
    expect(usage.byTeam.map((g) => g.sandboxSeconds)).toEqual([90, 40]);
    expect(usage.byPerson.map((g) => g.sandboxSeconds)).toEqual([130, 0]);
    expect(usage.byAgent[0]!.sandboxSeconds).toBe(130);
  });
});
