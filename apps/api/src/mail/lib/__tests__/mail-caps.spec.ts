import { describe, expect, it } from 'vitest';
import { type CapCounter, capAddress, MAIL_CAP_DEFAULTS, type MailCaps, MailCapCounter, mailCapKeys, mailCapsFrom, secondsToUtcMidnight, utcDay } from '../mail-caps.js';

/** Redis's INCR + PEXPIRE windows in memory, on a clock the test moves. */
class FakeRedis implements CapCounter {
  readonly store = new Map<string, { count: number; endsAt: number }>();
  down = false;
  constructor(readonly clock: { now: number }) {}

  private live(key: string) {
    const entry = this.store.get(key);
    if (entry && entry.endsAt <= this.clock.now) this.store.delete(key);
    return this.store.get(key);
  }

  async eval(_script: string, _numkeys: number, key: string, windowMs: string): Promise<unknown> {
    if (this.down) throw new Error('connect ECONNREFUSED');
    const entry = this.live(key) ?? { count: 0, endsAt: this.clock.now + Number(windowMs) };
    entry.count += 1;
    this.store.set(key, entry);
    return [entry.count, entry.endsAt - this.clock.now];
  }

  async get(key: string): Promise<string | null> {
    if (this.down) throw new Error('connect ECONNREFUSED');
    const entry = this.live(key);
    return entry ? String(entry.count) : null;
  }
}

const NOON = Date.parse('2026-11-30T12:00:00Z');
const caps: MailCaps = { codesPerAddressHour: 2, codesPerClientHour: 3, invitationsPerWorkspaceDay: 2, dailyLimit: 4 };

function setup(overrides: Partial<MailCaps> = {}) {
  const clock = { now: NOON };
  const redis = new FakeRedis(clock);
  const logs: string[] = [];
  const counter = new MailCapCounter({ ...caps, ...overrides }, redis, (message) => logs.push(message), () => new Date(clock.now));
  return { clock, redis, logs, counter };
}

describe('mailCapsFrom', () => {
  it('uses the defaults only where the sign-in limits are on, and never a daily ceiling unless set', () => {
    expect(mailCapsFrom({}, true)).toEqual({ ...MAIL_CAP_DEFAULTS, dailyLimit: null });
    expect(mailCapsFrom({}, false)).toEqual({ codesPerAddressHour: null, codesPerClientHour: null, invitationsPerWorkspaceDay: null, dailyLimit: null });
  });

  it('takes a setting as the cap, and 0 as no cap, wherever it runs', () => {
    const settings = { MAIL_CODES_PER_ADDRESS_HOUR: 0, MAIL_CODES_PER_CLIENT_HOUR: 7, MAIL_INVITATIONS_PER_WORKSPACE_DAY: 9, MAIL_DAILY_LIMIT: 90 };
    const expected = { codesPerAddressHour: null, codesPerClientHour: 7, invitationsPerWorkspaceDay: 9, dailyLimit: 90 };
    expect(mailCapsFrom(settings, true)).toEqual(expected);
    expect(mailCapsFrom(settings, false)).toEqual(expected);
    expect(mailCapsFrom({ MAIL_DAILY_LIMIT: 0 }, true).dailyLimit).toBeNull();
  });
});

describe('MailCapCounter', () => {
  it('lets two codes a hour go to one address, whatever its case, then says when to try again', async () => {
    const { clock, counter } = setup();
    expect(await counter.code('alex@acme.example', '10.0.0.1')).toEqual({ allowed: true });
    expect(await counter.code(' Alex@Acme.example ', '10.0.0.2')).toEqual({ allowed: true });
    clock.now += 20 * 60 * 1000;
    const refused = await counter.code('ALEX@acme.example', '10.0.0.3');
    expect(refused).toMatchObject({ allowed: false, reason: 'code_address', retryAfterSeconds: 40 * 60 });
    expect(refused.allowed === false && refused.message).toBe('Too many codes went to this address. Try again in 40 minutes.');
    // Another address is counted on its own.
    expect(await counter.code('sam@acme.example', '10.0.0.4')).toEqual({ allowed: true });
    // A new window starts an hour after the first code.
    clock.now = NOON + 60 * 60 * 1000;
    expect(await counter.code('alex@acme.example', '10.0.0.5')).toEqual({ allowed: true });
  });

  it('counts codes asked for from one client address, across addresses', async () => {
    const { counter } = setup({ codesPerAddressHour: null });
    for (const name of ['alex', 'sam', 'dana']) expect(await counter.code(`${name}@acme.example`, '10.0.0.9')).toEqual({ allowed: true });
    expect(await counter.code('lee@acme.example', '10.0.0.9')).toMatchObject({ allowed: false, reason: 'code_client', retryAfterSeconds: 3600 });
    expect(await counter.code('lee@acme.example', '10.0.0.10')).toEqual({ allowed: true });
  });

  it('counts alex+anything@ as alex@, and one IPv6 /64 as one client address', async () => {
    const { counter } = setup({ codesPerClientHour: null });
    expect(await counter.code('alex+1@acme.example', '10.0.0.1')).toEqual({ allowed: true });
    expect(await counter.code('Alex+news@acme.example', '10.0.0.2')).toEqual({ allowed: true });
    expect(await counter.code('alex@acme.example', '10.0.0.3')).toMatchObject({ allowed: false, reason: 'code_address' });
    expect(mailCapKeys.codeClient('2001:db8:1:2::1')).toBe(mailCapKeys.codeClient('2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
    expect(mailCapKeys.codeClient('2001:db8:1:2::1')).not.toBe(mailCapKeys.codeClient('2001:db8:1:3::1'));
  });

  it('strips only the local part\'s +tag and case from an address', () => {
    expect(capAddress(' Alex+1@Acme.example ')).toBe('alex@acme.example');
    expect(capAddress('alex+a+b@acme.example')).toBe('alex@acme.example');
    expect(capAddress('alex@acme+x.example')).toBe('alex@acme+x.example');
    expect(capAddress('+tag@acme.example')).toBe('+tag@acme.example');
  });

  it('never keeps an address in Redis, only its hash', async () => {
    const { redis, counter } = setup();
    await counter.code('alex@acme.example', '10.0.0.1');
    expect([...redis.store.keys()].some((key) => key.includes('alex'))).toBe(false);
    expect(mailCapKeys.codeAddress('Alex@acme.example')).toBe(mailCapKeys.codeAddress('alex@acme.example'));
  });

  it('lets a workspace send its invitations for the day, each workspace on its own', async () => {
    const { clock, counter } = setup({ dailyLimit: null });
    expect(await counter.invitation('ws-1')).toEqual({ allowed: true });
    expect(await counter.invitation('ws-1')).toEqual({ allowed: true });
    const refused = await counter.invitation('ws-1');
    expect(refused).toMatchObject({ allowed: false, reason: 'invitations', retryAfterSeconds: 24 * 3600 });
    expect(refused.allowed === false && refused.message).toBe('This workspace sent its 2 invitations for today. Try again tomorrow.');
    expect(await counter.invitation('ws-2')).toEqual({ allowed: true });
    clock.now += 24 * 3600 * 1000;
    expect(await counter.invitation('ws-1')).toEqual({ allowed: true });
  });

  it('stops all email at the daily ceiling until midnight UTC, and codes and invitations with it', async () => {
    const { clock, counter } = setup({ codesPerAddressHour: null, codesPerClientHour: null, invitationsPerWorkspaceDay: null });
    for (let i = 0; i < 4; i += 1) expect(await counter.send()).toEqual({ allowed: true });
    expect(await counter.send()).toMatchObject({ allowed: false, reason: 'daily', retryAfterSeconds: 12 * 3600 });
    expect(await counter.code('alex@acme.example', '10.0.0.1')).toMatchObject({ allowed: false, reason: 'daily' });
    expect(await counter.invitation('ws-1')).toMatchObject({ allowed: false, reason: 'daily' });
    // The next UTC day has its own count.
    clock.now = Date.parse('2026-12-01T00:00:01Z');
    expect(await counter.peekDaily()).toEqual({ allowed: true });
    expect(await counter.send()).toEqual({ allowed: true });
  });

  it('lets mail through while Redis is away, and says so once', async () => {
    const { redis, logs, counter } = setup();
    redis.down = true;
    expect(await counter.code('alex@acme.example', '10.0.0.1')).toEqual({ allowed: true });
    expect(await counter.invitation('ws-1')).toEqual({ allowed: true });
    expect(await counter.send()).toEqual({ allowed: true });
    expect(logs).toEqual(['Email caps let mail through while Redis is away: connect ECONNREFUSED']);
    redis.down = false;
    expect(await counter.send()).toEqual({ allowed: true });
    redis.down = true;
    await counter.send();
    expect(logs).toHaveLength(2);
  });

  it('counts the UTC day and the time left in it', () => {
    expect(utcDay(new Date('2026-11-30T23:59:59Z'))).toBe('2026-11-30');
    expect(secondsToUtcMidnight(new Date('2026-11-30T23:59:00Z'))).toBe(60);
    expect(secondsToUtcMidnight(new Date(NOON))).toBe(12 * 3600);
  });
});
