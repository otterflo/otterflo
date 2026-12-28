import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import { LOOK_AFTER_MS, LOOKED_KEY, SecondLookService } from '../second-look.service.js';

const MINUTE = 60_000;
const START = Date.parse('2026-12-01T09:00:00.000Z');

/** A server with a fake database, Redis and indexes. `moves` are the folders that moved, with when it was written down. */
function setup() {
  const kept = new Map<string, string>();
  const moves: Array<{ at: number; name: string }> = [];
  const dataSource = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "activity"')) return moves.filter((move) => move.at >= Date.parse(String(params[0]))).map((move) => ({ event: move.name }));
      return [{ now: new Date(Date.now() - MINUTE).toISOString() }];
    },
  };
  const client = {
    get: async (key: string) => kept.get(key) ?? null,
    set: async (key: string, value: string, only?: string) => void (only === 'NX' && kept.has(key) ? null : kept.set(key, value)),
  };
  const applied: string[] = [];
  const index = (name: string) => ({ applyEvent: vi.fn(async (event: unknown) => void applied.push(`${name}: ${String(event)}`)) });
  const [search, tasks, skills] = [index('search'), index('tasks'), index('skills')];
  const start = async () => {
    const server = new SecondLookService(dataSource as never, { client } as never, search as never, tasks as never, skills as never);
    await server.onApplicationBootstrap();
    return server;
  };
  return { start, moves, applied, tasks, looked: () => Date.parse(kept.get(LOOKED_KEY)!) };
}

describe("a second look at folders' moves", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it('applies the moves since the first start once more, half an hour after a start, and the next time those since then', async () => {
    const { start, moves, applied, looked } = setup();
    moves.push({ at: START - 10 * MINUTE, name: 'before' });
    // Stopped before its look, as when people go back to the version before.
    const first = await start();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    await first.beforeApplicationShutdown();
    moves.push({ at: START + 20 * MINUTE, name: 'meanwhile' });
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(applied).toEqual([]);

    const second = await start();
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS);
    expect(applied).toEqual(['search: meanwhile', 'tasks: meanwhile', 'skills: meanwhile']);
    expect(looked()).toBe(Date.now() - MINUTE);
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    await second.beforeApplicationShutdown();

    moves.push({ at: Date.now(), name: 'later' });
    const third = await start();
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS);
    expect(applied.slice(3)).toEqual(['search: later', 'tasks: later', 'skills: later']);
    await third.beforeApplicationShutdown();
  });

  it('looks at all of them again when storage was away, and goes on past one that fails by itself', async () => {
    const { start, moves, applied, tasks, looked } = setup();
    const server = await start();
    moves.push({ at: START + MINUTE, name: 'one' }, { at: START + 2 * MINUTE, name: 'two' });
    tasks.applyEvent.mockRejectedValueOnce(new Error('That name is not text.')).mockRejectedValueOnce(new StorageError(503, 'storage_unavailable', 'The storage service is not reachable.'));
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS);
    expect(applied).toEqual(['search: one', 'skills: one', 'search: two']);
    expect(looked()).toBe(START - MINUTE);
    applied.length = 0;
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(applied).toEqual(['search: one', 'tasks: one', 'skills: one', 'search: two', 'tasks: two', 'skills: two']);
    expect(looked()).toBe(Date.now() - MINUTE);
    await server.beforeApplicationShutdown();
  });
});
