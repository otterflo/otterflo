import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLEANED_KEY, TaskIndexCleanupService } from '../task-index-cleanup.service.js';

const MINUTE = 60_000;
const [acme, studio] = ['0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', '6f1c3d20-1111-4222-8333-944455556666'];

/** The clean-up with two workspaces and a fake Redis. `readable` says whose team folders can be read. */
function setup(readable: Set<string>) {
  const cleaned = new Set<string>();
  const client = {
    smembers: async (key: string) => (key === CLEANED_KEY ? [...cleaned] : []),
    sadd: async (_key: string, id: string) => void cleaned.add(id),
  };
  const forgetAllLeft = vi.fn(async (workspaceId: string) => readable.has(workspaceId));
  const service = new TaskIndexCleanupService({ query: async () => [{ id: acme }, { id: studio }] } as never, { forgetAllLeft } as never, { client } as never);
  return { service, forgetAllLeft };
}

describe('task index clean-up at start', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('TASKS_CLEANUP_ON_BOOT', 'true');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('cleans up each workspace once, and looks again later at one whose files could not be read', async () => {
    const readable = new Set([acme]);
    const { service, forgetAllLeft } = setup(readable);
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(forgetAllLeft.mock.calls).toEqual([[acme], [studio]]);
    readable.add(studio);
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(forgetAllLeft.mock.calls).toEqual([[acme], [studio], [studio]]);

    // The next start has nothing left to do.
    service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(forgetAllLeft).toHaveBeenCalledTimes(3);
    await service.beforeApplicationShutdown();
  });
});
