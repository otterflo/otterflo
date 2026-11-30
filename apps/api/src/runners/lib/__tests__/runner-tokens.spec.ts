import { describe, expect, it } from 'vitest';
import { mcpCredentialFromHeaders, apiKeyFromHeaders } from '../../../auth/lib/api-key-header.js';
import { bearerToken, hashToken, isToken, mintToken, RUN_LEASE_PREFIX, RUNNER_TOKEN_PREFIX, TOKEN_START_LENGTH } from '../runner-tokens.js';

describe('runner tokens and run leases', () => {
  it('mints random tokens that are stored as their SHA-256 only', () => {
    const one = mintToken(RUNNER_TOKEN_PREFIX);
    const two = mintToken(RUNNER_TOKEN_PREFIX);
    expect(one.token).toMatch(/^ofrn_[A-Za-z0-9_-]{43}$/);
    expect(one.token).not.toBe(two.token);
    expect(one.hash).toBe(hashToken(one.token));
    expect(one.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(one.hash).not.toContain(one.token.slice(5));
    expect(one.start).toBe(one.token.slice(0, TOKEN_START_LENGTH));
    expect(mintToken(RUN_LEASE_PREFIX).token).toMatch(/^ofrl_/);
  });

  it('reads only a well-formed bearer token with the right prefix', () => {
    const { token } = mintToken(RUNNER_TOKEN_PREFIX);
    const lease = mintToken(RUN_LEASE_PREFIX).token;
    expect(bearerToken(`Bearer ${token}`, RUNNER_TOKEN_PREFIX)).toBe(token);
    expect(bearerToken(`bearer   ${token} `, RUNNER_TOKEN_PREFIX)).toBe(token);
    // A lease is not a runner token, nor the other way round; a run's MCP token (ofr_) is neither.
    expect(bearerToken(`Bearer ${lease}`, RUNNER_TOKEN_PREFIX)).toBeNull();
    expect(bearerToken(`Bearer ${token}`, RUN_LEASE_PREFIX)).toBeNull();
    expect(bearerToken(`Bearer ofr_${token.slice(5)}`, RUNNER_TOKEN_PREFIX)).toBeNull();
    expect(bearerToken(`Bearer ${token}x`, RUNNER_TOKEN_PREFIX)).toBeNull();
    expect(bearerToken(token, RUNNER_TOKEN_PREFIX)).toBeNull();
    expect(bearerToken(undefined, RUNNER_TOKEN_PREFIX)).toBeNull();
    expect(isToken('ofrn_short', RUNNER_TOKEN_PREFIX)).toBe(false);
  });

  it('is never taken for an API key or a run token', () => {
    const { token } = mintToken(RUNNER_TOKEN_PREFIX);
    const lease = mintToken(RUN_LEASE_PREFIX).token;
    for (const value of [token, lease]) {
      expect(apiKeyFromHeaders({ authorization: `Bearer ${value}` })).toBeNull();
      expect(mcpCredentialFromHeaders({ authorization: `Bearer ${value}` })).toBeNull();
    }
  });
});
