import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { RedisService } from '../../../redis/services/redis.service.js';
import { BATCH, SWEEP_LOCK_KEY, SWEEP_LOCK_MS } from '../../lib/retention.js';
import { RetentionService } from '../retention.service.js';

const NOW = new Date('2026-11-25T03:00:00.000Z');
const DAY = 24 * 60 * 60_000;

/** A database that answers each statement with the next count of rows for its kind, as `[rows, count]`. */
function fakeDatabase(counts: { sessions?: number[]; deleted?: number[]; cleared?: number[]; actions?: number[]; asks?: number[]; memory?: number[] }, failing?: 'sessions' | 'lookups') {
  const calls: Array<{ kind: string; params: unknown[] }> = [];
  const next = (list: number[] | undefined) => list?.shift() ?? 0;
  const dataSource = {
    query: async (sql: string, params: unknown[]) => {
      const kind = sql.includes('"sessions"')
        ? 'sessions'
        : sql.includes('"memory_')
          ? 'memory'
        : sql.includes('"skill_')
          ? 'skills'
        : sql.includes('"plugin_calls"')
          ? 'actions'
          : sql.includes('"plugin_asks"') || sql.includes('"plugin_requests"')
            ? 'asks'
            : sql.startsWith('DELETE')
              ? 'deleted'
              : 'cleared';
      calls.push({ kind, params });
      if (failing === 'sessions' && kind === 'sessions') throw new Error('sessions table is locked');
      if (failing === 'lookups' && (kind === 'deleted' || kind === 'cleared')) throw new Error('lookups table is locked');
      const count = next(counts[kind as keyof typeof counts]);
      return [Array.from({ length: count }, () => ({ '?column?': 1 })), count];
    },
  };
  return { dataSource: dataSource as unknown as DataSource, calls };
}

/** Redis with a lock that `set … NX` takes once, or that is away. */
function fakeRedis(state: { away?: boolean } = {}) {
  const held = new Map<string, unknown[]>();
  const client = {
    set: async (key: string, ...args: unknown[]) => {
      if (state.away) throw new Error('Connection is closed.');
      if (held.has(key)) return null;
      held.set(key, args);
      return 'OK';
    },
  };
  return { redis: { client } as unknown as RedisService, held };
}

describe('the retention sweep', () => {
  it('deletes sessions by the time they ended 90 days ago and forgets lookups by 30, a day early, in batches', async () => {
    const { dataSource, calls } = fakeDatabase({ sessions: [BATCH, 3], deleted: [2], cleared: [BATCH, BATCH, 0], actions: [7], asks: [2, 1] });
    const service = new RetentionService(dataSource, fakeRedis().redis);
    expect(await service.sweep(NOW)).toEqual({ sessions: BATCH + 3, lookupsDeleted: 2, lookupsCleared: 2 * BATCH, pluginActions: 7, pluginAsks: 3, memory: 0, skills: 0 });
    expect(calls.map((call) => call.kind)).toEqual(['sessions', 'sessions', 'deleted', 'cleared', 'cleared', 'cleared', 'actions', 'asks', 'asks', 'memory', 'memory', 'memory', 'memory', 'skills', 'skills', 'skills', 'skills', 'skills', 'skills']);
    expect(calls[0]!.params).toEqual([new Date(NOW.getTime() - 89 * DAY), BATCH]);
    expect(calls[2]!.params).toEqual([new Date(NOW.getTime() - 29 * DAY), BATCH]);
    // Plugin actions: 90 days after their call (contracts/plugins.md, "Actions"); asks and requests: 90 days too.
    expect(calls[6]!.params).toEqual([new Date(NOW.getTime() - 89 * DAY), BATCH]);
    expect(calls[7]!.params).toEqual([new Date(NOW.getTime() - 89 * DAY), BATCH]);
    // Memory (contracts/memory.md, "What is stored"): notes 90 days, Not nows 90, tombstones 180, answered suggestions 90.
    expect(calls.slice(9, 13).map((call) => call.params[0])).toEqual([89, 89, 179, 89].map((days) => new Date(NOW.getTime() - days * DAY)));
    // Skills (contracts/skills.md, "What is stored"): Ask first's cards past their time expire, then uses 13 months, changes and imports 90 days, gone skills' states and sources 30.
    expect(calls.slice(13).map((call) => call.params[0])).toEqual([NOW, ...[395, 89, 89, 29, 29].map((days) => new Date(NOW.getTime() - days * DAY))]);
  });

  it('runs one step when the other fails', async () => {
    const lookupsFail = fakeDatabase({ sessions: [4] }, 'lookups');
    expect(await new RetentionService(lookupsFail.dataSource, fakeRedis().redis).sweep(NOW)).toEqual({ sessions: 4, lookupsDeleted: 0, lookupsCleared: 0, pluginActions: 0, pluginAsks: 0, memory: 0, skills: 0 });
    const sessionsFail = fakeDatabase({ deleted: [1], cleared: [5] }, 'sessions');
    expect(await new RetentionService(sessionsFail.dataSource, fakeRedis().redis).sweep(NOW)).toEqual({ sessions: 0, lookupsDeleted: 1, lookupsCleared: 5, pluginActions: 0, pluginAsks: 0, memory: 0, skills: 0 });
  });

  it('sweeps once a day across instances: the one that takes the lock', async () => {
    const { redis, held } = fakeRedis();
    const first = new RetentionService(fakeDatabase({ sessions: [1] }).dataSource, redis);
    const second = new RetentionService(fakeDatabase({ sessions: [1] }).dataSource, redis);
    expect(await first.runIfDue(NOW)).toEqual({ sessions: 1, lookupsDeleted: 0, lookupsCleared: 0, pluginActions: 0, pluginAsks: 0, memory: 0, skills: 0 });
    expect(await second.runIfDue(NOW)).toBeNull();
    expect(await first.runIfDue(NOW)).toBeNull();
    expect(held.get(SWEEP_LOCK_KEY)).toEqual([expect.any(String), 'PX', SWEEP_LOCK_MS, 'NX']);
    expect(SWEEP_LOCK_MS).toBeLessThan(DAY);
  });

  it('waits while Redis is away, rather than sweep on every instance', async () => {
    const { dataSource, calls } = fakeDatabase({ sessions: [1] });
    expect(await new RetentionService(dataSource, fakeRedis({ away: true }).redis).runIfDue(NOW)).toBeNull();
    expect(calls).toEqual([]);
  });
});
