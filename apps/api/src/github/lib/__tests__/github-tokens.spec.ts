import { describe, expect, it } from 'vitest';
import { deriveSetupStateKey, gitProxyToken, readSetupState, signSetupState } from '../github-tokens.js';

describe('tokens for GitHub', () => {
  const secret = deriveSetupStateKey('a-better-auth-secret-of-enough-length');

  it("gives a run one token per repo for the git proxy: the same each time, never another run's", () => {
    const token = gitProxyToken('service-token-1234', 'run-1', 'mount-1');
    expect(token).toMatch(/^ofg_[A-Za-z0-9_-]{43}$/);
    expect(gitProxyToken('service-token-1234', 'run-1', 'mount-1')).toBe(token);
    expect(gitProxyToken('service-token-1234', 'run-2', 'mount-1')).not.toBe(token);
    expect(gitProxyToken('service-token-1234', 'run-1', 'mount-2')).not.toBe(token);
    expect(gitProxyToken('another-service-token', 'run-1', 'mount-1')).not.toBe(token);
  });

  it("signs the install link's state, which expires and can't be changed", () => {
    const now = Date.UTC(2026, 10, 27, 10);
    const state = signSetupState(secret, { workspaceId: 'w1', userId: 'u1', exp: now / 1000 + 600 });
    expect(readSetupState(secret, state, now)).toEqual({ workspaceId: 'w1', userId: 'u1', exp: now / 1000 + 600 });
    expect(readSetupState(secret, state, now + 601_000)).toBeNull();
    expect(readSetupState(deriveSetupStateKey('another-secret-of-enough-length!!'), state, now)).toBeNull();
    // Any of several keys: a state signed before a key was added still reads.
    expect(readSetupState([deriveSetupStateKey('a-newer-key-of-enough-length!!!!!'), secret], state, now)?.workspaceId).toBe('w1');
    const [body, mac] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ workspaceId: 'w2', userId: 'u1', exp: now / 1000 + 600 })).toString('base64url');
    expect(readSetupState(secret, `${forged}.${mac}`, now)).toBeNull();
    expect(readSetupState(secret, `${body}`, now)).toBeNull();
    expect(readSetupState(secret, undefined, now)).toBeNull();
  });
});
