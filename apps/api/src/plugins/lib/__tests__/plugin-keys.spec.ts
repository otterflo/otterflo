import { describe, expect, it } from 'vitest';
import { hashState, newState, STATE_PATTERN } from '../plugin-keys.js';

describe("a connect flow's return state", () => {
  it('is 32 random bytes, base64url, stored as its SHA-256 only', () => {
    const state = newState();
    expect(state).toMatch(STATE_PATTERN);
    expect(newState()).not.toBe(state);
    expect(hashState(state)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashState(state)).not.toContain(state);
  });
});
