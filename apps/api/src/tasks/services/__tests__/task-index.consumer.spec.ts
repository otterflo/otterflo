import { describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import { failuresKey, MAX_FAILURES, TaskIndexConsumer } from '../task-index.consumer.js';

const workspaceId = '0b9c6c1e-1111-4222-8333-944455556666';
const nodeId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const event = { seq: 7, workspaceId, nodeId, rootId: nodeId, parentId: null, kind: 'update', nodeKind: 'file', path: '/General/tasks/GEN-1 x.md', version: 2 };
const entry = (id: string): [string, string[]] => [id, ['event', JSON.stringify(event)]];

/**
 * The consumer with a fake Redis: a stream that has delivered the entry `deliveries` times, and
 * the counters of failures. `applyEvent` answers each call in turn.
 */
function consumerWith(applyEvent: () => Promise<void>, deliveries = 1) {
  const consumer = new TaskIndexConsumer({} as never, { applyEvent: vi.fn(applyEvent) } as never);
  const counters = new Map<string, number>();
  const redis = {
    xack: vi.fn(async () => 1),
    xpending: vi.fn(async () => [['1-1', 'api-tasks-host', 15_000, deliveries]]),
    incr: vi.fn(async (key: string) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return counters.get(key)!;
    }),
    expire: vi.fn(async () => 1),
    del: vi.fn(async (...keys: string[]) => {
      for (const key of keys) counters.delete(key);
      return keys.length;
    }),
  };
  (consumer as unknown as { redis: unknown }).redis = redis;
  const apply = (entries: Array<[string, string[]]>) =>
    (consumer as unknown as { apply(entries: Array<[string, string[]]>): Promise<{ read: number; acked: number }> }).apply(entries);
  return { apply, redis, counters };
}

describe('task index consumer', () => {
  it('skips an event once it has failed MAX_FAILURES times for a reason of its own', async () => {
    const broken = consumerWith(() => Promise.reject(new Error('the file is broken')));
    for (let i = 1; i < MAX_FAILURES; i++) expect(await broken.apply([entry('1-1')])).toEqual({ read: 1, acked: 0 });
    expect(broken.counters.get(failuresKey('1-1'))).toBe(MAX_FAILURES - 1);
    expect(broken.redis.expire).toHaveBeenCalledWith(failuresKey('1-1'), 86_400);
    expect(broken.redis.xack).not.toHaveBeenCalled();

    expect(await broken.apply([entry('1-1')])).toEqual({ read: 1, acked: 1 });
    expect(broken.redis.xack).toHaveBeenCalledWith('otterflo:changes', 'api-tasks', '1-1');
    // Skipped: its count goes with it.
    expect(broken.counters.has(failuresKey('1-1'))).toBe(false);
  });

  it("doesn't count re-deliveries while storage was down: one failure after a long outage doesn't skip the event", async () => {
    // The stream re-delivered it every 20 seconds for minutes while storage was down.
    const outage = consumerWith(() => Promise.reject(new StorageError(503, 'storage_unavailable', 'The storage service is not reachable.')), 50);
    for (let i = 0; i < 10; i++) expect(await outage.apply([entry('1-1')])).toEqual({ read: 1, acked: 0 });
    expect(outage.redis.incr).not.toHaveBeenCalled();
    expect(outage.redis.xack).not.toHaveBeenCalled();

    // Back up, one failure of its own (Postgres out of connections, say): it is retried, not skipped.
    const after = consumerWith(() => Promise.reject(Object.assign(new Error('too many connections'), { code: '53300' })), 50);
    expect(await after.apply([entry('1-1')])).toEqual({ read: 1, acked: 0 });
    expect(after.counters.get(failuresKey('1-1'))).toBe(1);
    expect(after.redis.xack).not.toHaveBeenCalled();
  });

  it('forgets the failures of an event once it applies', async () => {
    let calls = 0;
    const flaky = consumerWith(() => (++calls < 3 ? Promise.reject(new Error('not yet')) : Promise.resolve()));
    await flaky.apply([entry('1-1')]);
    await flaky.apply([entry('1-1')]);
    expect(flaky.counters.get(failuresKey('1-1'))).toBe(2);
    expect(await flaky.apply([entry('1-1')])).toEqual({ read: 1, acked: 1 });
    expect(flaky.counters.has(failuresKey('1-1'))).toBe(false);
  });
});
