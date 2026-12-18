import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { callbackErrorOf, challengeOf, isState, newState, newVerifier, signInAad, signInKey } from '../sign-in-state.js';

describe("a sign-in's state and PKCE", () => {
  it('makes 32 random bytes of state and a verifier of 43 to 128 characters', () => {
    const state = newState();
    expect(Buffer.from(state, 'base64url')).toHaveLength(32);
    expect(isState(state)).toBe(true);
    expect(newState()).not.toBe(state);
    const verifier = newVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("answers the verifier's S256 challenge", () => {
    expect(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(challengeOf('abc')).toBe(createHash('sha256').update('abc').digest('base64url'));
  });

  it('takes only a state it could have made, so no other Redis key is read', () => {
    for (const value of ['', 'short', `${'a'.repeat(42)}:`, 'x'.repeat(44), undefined, 7]) expect(isState(value)).toBe(false);
  });

  it('keeps it under its own key, bound to its state', () => {
    expect(signInKey('abc')).toBe('otterflo:github:person-auth:abc');
    expect(signInAad('abc')).toBe('github-person-auth:abc');
  });

  it("words GitHub's and Otterflo Cloud's errors as the callback's", () => {
    expect(callbackErrorOf('access_denied')).toBe('denied');
    expect(callbackErrorOf('denied')).toBe('denied');
    expect(callbackErrorOf('github_account_in_use')).toBe('github_account_in_use');
    expect(callbackErrorOf('expired')).toBe('expired');
    expect(callbackErrorOf('github_unavailable')).toBe('github_unavailable');
    expect(callbackErrorOf('wrong_person')).toBe('failed');
    expect(callbackErrorOf('something_else')).toBe('failed');
    expect(callbackErrorOf(undefined)).toBe('failed');
  });
});
