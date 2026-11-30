import { describe, expect, it } from 'vitest';
import { readRunLocationEnv } from '../run-location-env.js';

describe('the run locations settings', () => {
  it('defaults to 30 seconds and 3 reroutes', () => {
    expect(readRunLocationEnv({})).toEqual({ claimWithinSeconds: 30, maxReroutes: 3 });
    expect(readRunLocationEnv({ CLAIM_WITHIN_SECONDS: '45', MAX_REROUTES: '0' })).toEqual({ claimWithinSeconds: 45, maxReroutes: 0 });
  });

  it('stops on a bad value, saying which', () => {
    expect(() => readRunLocationEnv({ MAX_REROUTES: 'lots' })).toThrow('MAX_REROUTES must be a whole number from 0 to 20, not "lots".');
  });
});
