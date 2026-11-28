import { describe, expect, it } from 'vitest';
import { customIdFor, hashState, newHookId, newState, parseCustomId, signPrimaryApi, STATE_PATTERN, HOOK_ID_PATTERN, verifyPrimaryApi } from '../plugin-keys.js';

const WS = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const ACCOUNT = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';

describe("an account's customId at PrimaryAPI", () => {
  it('names the workspace, whose account it is, and the account, in 78 characters', () => {
    expect(customIdFor(WS, 'workspace', ACCOUNT)).toBe(`of:${WS}:w:${ACCOUNT}`);
    expect(customIdFor(WS, 'person', ACCOUNT)).toBe(`of:${WS}:u:${ACCOUNT}`);
    expect(customIdFor(WS, 'person', ACCOUNT)).toHaveLength(78);
    expect(customIdFor(WS, 'person', ACCOUNT)).toMatch(/^[A-Za-z0-9._:/@-]+$/);
    expect(parseCustomId(customIdFor(WS, 'workspace', ACCOUNT))).toEqual({ workspaceId: WS, owner: 'workspace', accountId: ACCOUNT });
    expect(parseCustomId('acme-bakery')).toBeNull();
    expect(parseCustomId(null)).toBeNull();
  });
});

describe("PrimaryAPI's webhook signature", () => {
  const body = Buffer.from('{"type":"connected_app.needs_reauth"}');
  const secret = 'whsec_test_secret_for_signatures';

  it('accepts its own signature over the exact bytes', () => {
    expect(verifyPrimaryApi(signPrimaryApi(body, secret), body, secret)).toBe(true);
  });

  it('refuses another body, another secret, a stale or missing time, and junk', () => {
    expect(verifyPrimaryApi(signPrimaryApi(body, secret), Buffer.from('{"type":"x"}'), secret)).toBe(false);
    expect(verifyPrimaryApi(signPrimaryApi(body, 'whsec_another_secret_entirely'), body, secret)).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 600;
    expect(verifyPrimaryApi(signPrimaryApi(body, secret, old), body, secret)).toBe(false);
    expect(verifyPrimaryApi(undefined, body, secret)).toBe(false);
    expect(verifyPrimaryApi('v1=abc', body, secret)).toBe(false);
    expect(verifyPrimaryApi('t=1,v1=zz', body, secret)).toBe(false);
  });

  it('takes any of several v1 signatures (a secret being rotated)', () => {
    const at = Math.floor(Date.now() / 1000);
    const good = signPrimaryApi(body, secret, at).split(',')[1];
    expect(verifyPrimaryApi(`t=${at},v1=${'0'.repeat(64)},${good}`, body, secret)).toBe(true);
  });
});

describe('connect flow states and hook ids', () => {
  it('are random, the right shape, and only hashes are kept', () => {
    const state = newState();
    expect(state).toMatch(STATE_PATTERN);
    expect(newState()).not.toBe(state);
    expect(hashState(state)).toMatch(/^[0-9a-f]{64}$/);
    expect(newHookId()).toMatch(HOOK_ID_PATTERN);
  });
});
