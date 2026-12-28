import type { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../../storage/lib/storage-http.js';
import { INDEX_VERSION, SearchBackfillService } from '../search-backfill.service.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const MINUTE = 60_000;

/** The backfill over a fake database with one workspace, last indexed by the version before. `read` is what reading its files does. */
function setup(read: () => Promise<unknown>) {
  let version = INDEX_VERSION - 1;
  const dataSource = {
    query: async (sql: string, params: unknown[] = []) => {
      const pending = version < INDEX_VERSION;
      if (sql.includes('INSERT INTO search_state')) return pending && !(params[2] as string[]).includes(workspaceId) ? [{ workspace_id: workspaceId }] : [];
      if (sql.includes('SET index_version')) version = INDEX_VERSION;
      if (sql.includes('SELECT now()')) return [{ now: new Date() }];
      if (sql.includes('s.index_version <')) return pending ? [{ id: workspaceId }] : [];
      return [];
    },
  } as unknown as DataSource;
  const reads = vi.fn(read);
  const page = async () => ({ read: 0, last: null });
  const index = { indexMessages: page, indexComments: page, indexRuns: page, grepFloor: async () => undefined };
  const service = new SearchBackfillService(dataSource, { backfill: reads } as never, index as never, { onRunEnded: () => undefined } as never);
  return { service, reads, version: () => version };
}

describe('search backfill at start', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('SEARCH_BACKFILL_ON_BOOT', 'true');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('looks again after a while when storage was still starting, until it is done', async () => {
    let up = false;
    const { service, reads, version } = setup(async () => {
      if (!up) throw new StorageError(503, 'storage_unavailable', 'The storage service is not reachable.');
      return { files: 0, failed: 0, removed: 0, cursor: 0 };
    });
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads).toHaveBeenCalledTimes(1);
    up = true;
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(version()).toBe(INDEX_VERSION);
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(reads).toHaveBeenCalledTimes(2);
    await service.beforeApplicationShutdown();
  });
});
