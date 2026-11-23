import { describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import { TaskIndexConsumer } from '../task-index.consumer.js';

const workspaceId = '0b9c6c1e-1111-4222-8333-944455556666';
const nodeId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const event = { seq: 7, workspaceId, nodeId, rootId: nodeId, parentId: null, kind: 'update', nodeKind: 'file', path: '/General/tasks/GEN-1 x.md', version: 2 };
const entry = (id: string): [string, string[]] => [id, ['event', JSON.stringify(event)]];

/** The consumer with a fake stream that says how many times it delivered the entry. */
function consumerWith(applyEvent: () => Promise<void>, deliveries: number) {
  const consumer = new TaskIndexConsumer({} as never, { applyEvent: vi.fn(applyEvent) } as never);
  const redis = { xack: vi.fn(async () => 1), xpending: vi.fn(async () => [['1-1', 'api-tasks-host', 15_000, deliveries]]) };
  (consumer as unknown as { redis: unknown }).redis = redis;
  const apply = (entries: Array<[string, string[]]>) =>
    (consumer as unknown as { apply(entries: Array<[string, string[]]>): Promise<{ read: number; acked: number }> }).apply(entries);
  return { apply, redis };
}

describe('task index consumer', () => {
  it("skips an event that keeps failing once the stream's delivery count says so", async () => {
    const broken = () => Promise.reject(new Error('the file is broken'));
    const early = consumerWith(broken, 3);
    expect(await early.apply([entry('1-1')])).toEqual({ read: 1, acked: 0 });
    expect(early.redis.xpending).toHaveBeenCalledWith('otterflo:changes', 'api-tasks', '1-1', '1-1', 1);
    expect(early.redis.xack).not.toHaveBeenCalled();

    // A restart forgets nothing: the count is the stream's.
    const late = consumerWith(broken, 8);
    expect(await late.apply([entry('1-1')])).toEqual({ read: 1, acked: 1 });
    expect(late.redis.xack).toHaveBeenCalledWith('otterflo:changes', 'api-tasks', '1-1');
  });

  it('keeps an event while storage is down, however often it was delivered', async () => {
    const down = consumerWith(() => Promise.reject(new StorageError(503, 'storage_unavailable', 'The storage service is not reachable.')), 50);
    expect(await down.apply([entry('1-1')])).toEqual({ read: 1, acked: 0 });
    expect(down.redis.xpending).not.toHaveBeenCalled();
    expect(down.redis.xack).not.toHaveBeenCalled();
  });
});
