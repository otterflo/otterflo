import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { IMAGES_PER_MINUTE, limitImageRate } from '../image-tools.service.js';

/** Redis's counters, in memory; `down` makes every call fail, as Redis out of reach does. */
function counters(down = false) {
  const counts = new Map<string, number>();
  return {
    incr: async (key: string) => {
      if (down) throw new Error('Connection is closed.');
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
    expire: async () => 1,
  };
}

describe('how many images one person makes a minute (contracts/model-routing.md, "Images")', () => {
  it(`allows ${IMAGES_PER_MINUTE} a minute, then refuses until the next minute`, async () => {
    const redis = counters();
    const at = new Date('2026-12-09T18:42:07Z');
    for (let n = 0; n < IMAGES_PER_MINUTE; n++) await limitImageRate(redis, 'u1', at);
    const refused = await limitImageRate(redis, 'u1', at).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).code).toBe('rate_limited');
    // Another person, and the next minute, start again.
    await expect(limitImageRate(redis, 'u2', at)).resolves.toBeUndefined();
    await expect(limitImageRate(redis, 'u1', new Date('2026-12-09T18:43:07Z'))).resolves.toBeUndefined();
  });

  it("fails closed while Redis can't count", async () => {
    const refused = await limitImageRate(counters(true), 'u1').catch((error: unknown) => error);
    expect((refused as AppError).code).toBe('unavailable');
  });
});
