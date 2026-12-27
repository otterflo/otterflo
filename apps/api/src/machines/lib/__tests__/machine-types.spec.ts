import { describe, expect, it } from 'vitest';
import {
  changesOf,
  cleanAccount,
  cleanPlanLimit,
  expiresAt,
  inputLines,
  machineSecrets,
  maySignIn,
  OFF_GRACE_MS,
  offNotice,
  offStep,
  RENEW_MS,
} from '../machine-types.js';

const DAY = 24 * 3_600_000;

describe('the account a probe reports', () => {
  it('keeps the method, the email, the plan and when the sign-in ends, and nothing else', () => {
    expect(
      cleanAccount({ method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: '2026-12-20T17:04:11.000Z', accessToken: 'never-kept', orgName: 'Acme' }),
    ).toEqual({ method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: '2026-12-20T17:04:11.000Z' });
    // The runner sends the time without milliseconds; it's kept the way every other time is.
    expect(cleanAccount({ loginExpiresAt: '2026-12-20T17:04:11Z' })).toMatchObject({ loginExpiresAt: '2026-12-20T17:04:11.000Z' });
  });

  it('drops what isn\'t what it should be', () => {
    expect(cleanAccount({ method: 'x'.repeat(41), email: 'not an email', plan: '<b>Max</b>', loginExpiresAt: 'soon' })).toEqual({
      method: null,
      email: null,
      plan: null,
      loginExpiresAt: null,
    });
    expect(cleanAccount(null)).toBeNull();
    expect(cleanAccount(['claude.ai'])).toBeNull();
  });
});

describe("a runner's report", () => {
  const now = new Date('2026-11-28T12:00:00Z');

  it('signs in and out, and a probe counts as a use', () => {
    expect(changesOf({ state: 'ready' }, { state: 'ready', signIn: 'signed_in', account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max' }, claudeCodeVersion: '2.1.330' }, now)).toEqual({
      state: 'ready',
      signIn: 'signed_in',
      account: { method: 'claude.ai', email: 'alex@acme.example', plan: 'Max', loginExpiresAt: null },
      claudeCodeVersion: '2.1.330',
      lastUsedAt: now,
    });
    expect(changesOf({ state: 'ready' }, { state: 'ready', signIn: 'signed_out', account: { email: 'alex@acme.example' } }, now)).toEqual({
      state: 'ready',
      signIn: 'signed_out',
      account: null,
      lastUsedAt: now,
    });
    expect(changesOf({ state: 'ready' }, { state: 'paused' }, now)).toEqual({ state: 'paused' });
  });

  it('ends a machine with its reason, a lost sandbox when it names none, and never brings a gone one back', () => {
    expect(changesOf({ state: 'ready' }, { state: 'gone', reason: 'forgotten' }, now)).toEqual({ state: 'gone', endedAt: now, endReason: 'forgotten' });
    expect(changesOf({ state: 'paused' }, { state: 'gone', reason: 'whatever' }, now)).toEqual({ state: 'gone', endedAt: now, endReason: 'sandbox_lost' });
    expect(changesOf({ state: 'gone' }, { state: 'ready', signIn: 'signed_in' }, now)).toBeNull();
  });

  it('ignores a state or a sign-in it doesn\'t know, and a version that isn\'t one', () => {
    expect(changesOf({ state: 'ready' }, { state: 'asleep', signIn: 'signing_in', claudeCodeVersion: 'rm -rf /' }, now)).toEqual({ claudeCodeVersion: null });
  });
});

describe('the machine', () => {
  it('is forgotten its retention after its last use, and has no end once gone', () => {
    const lastUsedAt = new Date('2026-11-28T12:00:00Z');
    expect(expiresAt({ state: 'paused', lastUsedAt }, 30)).toEqual(new Date(lastUsedAt.getTime() + 30 * DAY));
    expect(expiresAt({ state: 'gone', lastUsedAt }, 30)).toBeNull();
  });

  it('signs in again only when signed out or within 3 days of the sign-in ending', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    const ends = (ms: number) => ({ signIn: 'signed_in' as const, account: { method: 'claude.ai', email: null, plan: 'Max', loginExpiresAt: new Date(now + ms).toISOString() } });
    expect(maySignIn({ signIn: 'signed_out', account: null }, now)).toBe(true);
    expect(maySignIn(ends(RENEW_MS + DAY), now)).toBe(false);
    expect(maySignIn(ends(RENEW_MS - DAY), now)).toBe(true);
    expect(maySignIn({ signIn: 'signed_in', account: { method: 'claude.ai', email: null, plan: 'Max', loginExpiresAt: null } }, now)).toBe(false);
  });
});

describe("the terminal's input, as the runner reads it", () => {
  it('is the keystrokes in base64 and the size, a line each', () => {
    expect(inputLines({ data: 'abc#123\r' })).toEqual([JSON.stringify({ data: Buffer.from('abc#123\r').toString('base64') })]);
    expect(inputLines({ cols: 120, rows: 40 })).toEqual(['{"cols":120,"rows":40}']);
    expect(inputLines({ data: '' })).toEqual([]);
  });
});

describe('a machine turned off', () => {
  const since = new Date('2026-11-28T12:00:00Z');
  const now = since.getTime();

  it('goes off when the server or the workspace turns machines off, and back on as it was', () => {
    const on = { offReason: null, offSince: null };
    expect(offStep(on, null, now)).toEqual({ kind: 'none' });
    expect(offStep(on, 'workspace', now)).toEqual({ kind: 'off', reason: 'workspace' });
    expect(offStep({ offReason: 'workspace', offSince: since }, null, now + DAY)).toEqual({ kind: 'on' });
  });

  it('is forgotten only after 7 days still off, whichever turned it off', () => {
    const off = { offReason: 'workspace' as const, offSince: since };
    expect(offStep(off, 'workspace', now + OFF_GRACE_MS - 1)).toEqual({ kind: 'none' });
    // The server turned off too: the notice says so, and the clock runs on from the first day.
    expect(offStep(off, 'server', now + DAY)).toEqual({ kind: 'off', reason: 'server' });
    expect(offStep(off, 'server', now + OFF_GRACE_MS)).toEqual({ kind: 'forget' });
  });

  it('tells its person why, and the day it is deleted', () => {
    expect(offNotice({ offReason: 'workspace', offSince: since })).toEqual({
      reason: 'workspace',
      since,
      deletesAt: new Date(now + OFF_GRACE_MS),
      message: "Your cloud machine is off because this workspace turned Claude Code off. It's deleted on December 5, 2026 unless it's turned back on.",
    });
    expect(offNotice({ offReason: 'server', offSince: since })!.message).toBe(
      "Your cloud machine is off because this server stopped offering cloud machines. It's deleted on December 5, 2026 unless it's turned back on.",
    );
    expect(offNotice({ offReason: 'suspended', offSince: since })!.message).toBe(
      "Your cloud machine is off because this workspace is suspended. It's deleted on December 5, 2026 unless it's turned back on.",
    );
    expect(offNotice({ offReason: null, offSince: null })).toBeNull();
  });
});

describe('a run on a machine', () => {
  it("gets none of the secrets that would take Claude Code off the person's plan", () => {
    const secrets = ['ANTHROPIC_API_KEY', 'anthropic_base_url', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'STRIPE_KEY', 'GITHUB_TOKEN'].map((name) => ({ name, id: name }));
    expect(machineSecrets(secrets).map((secret) => secret.name)).toEqual(['STRIPE_KEY', 'GITHUB_TOKEN']);
  });

  it("keeps the plan's limit as the runner sends it", () => {
    expect(cleanPlanLimit({ window: 'five_hour', resetsAt: '2026-11-28T15:40:00Z', extra: 1 })).toEqual({ window: 'five_hour', resetsAt: '2026-11-28T15:40:00.000Z' });
    expect(cleanPlanLimit({ window: 'seven_day', resetsAt: 'soon' })).toEqual({ window: 'seven_day', resetsAt: null });
    expect(cleanPlanLimit({ window: '<b>', resetsAt: null })).toBeNull();
    expect(cleanPlanLimit('five_hour')).toBeNull();
  });
});
