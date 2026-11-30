import { describe, expect, it } from 'vitest';
import {
  deviceCodesOn,
  formatUserCode,
  isDeviceCode,
  newDeviceCode,
  newUserCode,
  normalizeUserCode,
  pollAnswer,
  USER_CODE_ALPHABET,
  verificationUris,
} from '../device-codes.js';

describe('runner sign-in codes', () => {
  it('makes 8 letters from the alphabet, shown with a dash', () => {
    for (let i = 0; i < 50; i++) {
      const code = newUserCode();
      expect(code).toMatch(new RegExp(`^[${USER_CODE_ALPHABET}]{8}$`));
    }
    expect(newUserCode(() => 0)).toBe('BBBBBBBB');
    expect(formatUserCode('WDJBMJHT')).toBe('WDJB-MJHT');
  });

  it('reads what a person typed, and refuses what cannot be a code', () => {
    expect(normalizeUserCode('wdjb-mjht')).toBe('WDJBMJHT');
    expect(normalizeUserCode(' WDJB MJHT ')).toBe('WDJBMJHT');
    for (const bad of ['WDJB-MJH', 'WDJB-MJHA', 'WDJB-MJH1', '', 'x'.repeat(40), 12345678]) expect(normalizeUserCode(bad)).toBeNull();
  });

  it('makes device codes of their own shape', () => {
    const minted = newDeviceCode();
    expect(minted.token).toMatch(/^ofdc_[A-Za-z0-9_-]{43}$/);
    expect(isDeviceCode(minted.token)).toBe(true);
    expect(isDeviceCode(minted.token.replace('ofdc_', 'ofrn_'))).toBe(false);
  });

  it('answers a poll as RFC 8628 does', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    const row = { status: 'pending' as const, expiresAt: new Date(now + 60_000), lastPolledAt: null, intervalSeconds: 5 };
    expect(pollAnswer(row, now)).toBe('authorization_pending');
    expect(pollAnswer({ ...row, lastPolledAt: new Date(now - 2_000) }, now)).toBe('slow_down');
    expect(pollAnswer({ ...row, lastPolledAt: new Date(now - 6_000) }, now)).toBe('authorization_pending');
    expect(pollAnswer({ ...row, status: 'approved' }, now)).toBe('token');
    expect(pollAnswer({ ...row, status: 'denied' }, now)).toBe('access_denied');
    expect(pollAnswer({ ...row, status: 'used' }, now)).toBe('expired_token');
    expect(pollAnswer({ ...row, status: 'approved', expiresAt: new Date(now) }, now)).toBe('expired_token');
  });

  it('points at the /runner page', () => {
    expect(verificationUris('https://app.otterflo.com/', 'WDJBMJHT')).toEqual({
      verificationUri: 'https://app.otterflo.com/runner',
      verificationUriComplete: 'https://app.otterflo.com/runner?code=WDJB-MJHT',
    });
    expect(deviceCodesOn({})).toBe(true);
    expect(deviceCodesOn({ RUNNER_DEVICE_CODES: 'off' })).toBe(false);
  });
});
