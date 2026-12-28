import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillIndexConsumer } from '../skill-index.consumer.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const MINUTE = 60_000;

/** The consumer with a fake Redis whose stream stays quiet, and an index with one workspace to read. */
function setup(lease: { held: boolean }) {
  let pending = true;
  const quiet = { on: () => undefined, xgroup: async () => 'OK', xreadgroup: () => new Promise(() => undefined), disconnect: () => undefined };
  const client = { duplicate: () => quiet, set: async () => (lease.held ? null : 'OK'), del: async () => 1 };
  const reindex = vi.fn(async () => {
    pending = false;
  });
  const index = { pendingWorkspaces: async () => (pending ? [workspaceId] : []), reindex };
  return { consumer: new SkillIndexConsumer({ client } as never, index as never), reindex };
}

describe('skills backfill at start', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('SKILLS_BACKFILL_ON_BOOT', 'true');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('looks again after a while at a workspace that another API instance held, until it is done', async () => {
    const lease = { held: true };
    const { consumer, reindex } = setup(lease);
    consumer.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reindex).not.toHaveBeenCalled();
    // The other instance stopped before it was done.
    lease.held = false;
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(reindex).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE);
    expect(reindex).toHaveBeenCalledTimes(1);
  });
});
