// Caps on the email Otterflo sends (contracts/product-api.md, "Email caps"): sign-in codes per
// address and per client address an hour, invitations per workspace a day, and a ceiling for the
// whole deployment a day (UTC). Counted in Redis, so every API instance shares them. Framework-free.
import { createHash } from 'node:crypto';
import { clientKey } from '../../common/lib/client-address.js';

/** The caps in force. `null`: no cap. */
export interface MailCaps {
  codesPerAddressHour: number | null;
  codesPerClientHour: number | null;
  invitationsPerWorkspaceDay: number | null;
  dailyLimit: number | null;
}

/** What a server counts when a cap's setting is unset and the sign-in limits are on (production). */
export const MAIL_CAP_DEFAULTS = { codesPerAddressHour: 5, codesPerClientHour: 30, invitationsPerWorkspaceDay: 100 } as const;

export interface MailCapSettings {
  MAIL_CODES_PER_ADDRESS_HOUR?: number;
  MAIL_CODES_PER_CLIENT_HOUR?: number;
  MAIL_INVITATIONS_PER_WORKSPACE_DAY?: number;
  MAIL_DAILY_LIMIT?: number;
}

/**
 * Each cap from its setting: a number is that cap, and 0 turns it off. Unset, the per-address,
 * per-client and per-workspace caps take their defaults where the sign-in limits are on
 * (`limitsOn`: production, or AUTH_RATE_LIMIT=on) and are off elsewhere; the daily ceiling is off
 * until set, since it depends on the mail provider's plan.
 */
export function mailCapsFrom(settings: MailCapSettings, limitsOn: boolean): MailCaps {
  const pick = (value: number | undefined, fallback: number | null) => (value === undefined ? fallback : value === 0 ? null : value);
  return {
    codesPerAddressHour: pick(settings.MAIL_CODES_PER_ADDRESS_HOUR, limitsOn ? MAIL_CAP_DEFAULTS.codesPerAddressHour : null),
    codesPerClientHour: pick(settings.MAIL_CODES_PER_CLIENT_HOUR, limitsOn ? MAIL_CAP_DEFAULTS.codesPerClientHour : null),
    invitationsPerWorkspaceDay: pick(settings.MAIL_INVITATIONS_PER_WORKSPACE_DAY, limitsOn ? MAIL_CAP_DEFAULTS.invitationsPerWorkspaceDay : null),
    dailyLimit: pick(settings.MAIL_DAILY_LIMIT, null),
  };
}

const PREFIX = 'otterflo:mail-cap:';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * An address as one key, whatever its case and its `+tag` (alex+1@ is alex@: one inbox), hashed so
 * Redis never holds the address.
 */
export function capAddress(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at <= 0) return address;
  const local = address.slice(0, at).split('+')[0] || address.slice(0, at);
  return `${local}${address.slice(at)}`;
}
const addressKey = (email: string) => createHash('sha256').update(capAddress(email)).digest('hex').slice(0, 32);

/** The UTC day a moment falls on, `2026-11-30`. */
export const utcDay = (now: Date) => now.toISOString().slice(0, 10);

export const mailCapKeys = {
  codeAddress: (email: string) => `${PREFIX}code-address:${addressKey(email)}`,
  // An IPv6 client counts as its /64 (common/lib/client-address.ts).
  codeClient: (ip: string) => `${PREFIX}code-client:${clientKey(ip)}`,
  invitations: (workspaceId: string) => `${PREFIX}invitations:${workspaceId}`,
  day: (now: Date) => `${PREFIX}day:${utcDay(now)}`,
};

/** What the caps need of an ioredis client. */
export interface CapCounter {
  eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
  get(key: string): Promise<string | null>;
}

/**
 * One more against `key`: the count goes up, and a new count's window starts with it (fixed
 * windows from their first send). Answers the count and the milliseconds the window has left.
 */
const TAKE = `
local count = redis.call('INCR', KEYS[1])
local left = redis.call('PTTL', KEYS[1])
if left < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  left = tonumber(ARGV[1])
end
return { count, left }
`;

export type CapDecision = { allowed: true } | { allowed: false; reason: MailCapReason; retryAfterSeconds: number; message: string };
export type MailCapReason = 'code_address' | 'code_client' | 'invitations' | 'daily';

const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

export const MAIL_CAP_MESSAGES = {
  code_address: (seconds: number) => `Too many codes went to this address. Try again in ${minutes(seconds)} minutes.`,
  code_client: (seconds: number) => `Too many codes were asked for from this network. Try again in ${minutes(seconds)} minutes.`,
  invitations: (max: number) => `This workspace sent its ${max} invitations for today. Try again tomorrow.`,
  daily: () => "Otterflo can't send more email today. Try again tomorrow.",
} as const;

/** Seconds from `now` to the next UTC midnight. */
export const secondsToUtcMidnight = (now: Date) => {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
};

/**
 * The caps over a counter. While Redis is away every cap lets mail through (Better Auth's own
 * limits still count in memory), and `log` hears about it once until Redis answers again.
 */
export class MailCapCounter {
  private warned = false;

  constructor(
    private readonly caps: MailCaps,
    private readonly redis: CapCounter,
    private readonly log: (message: string) => void = () => undefined,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get settings(): MailCaps {
    return this.caps;
  }

  /** A sign-in code for `email`, asked for from `ip`: counts against both hourly caps and peeks at the daily ceiling. */
  async code(email: string, ip: string | null | undefined): Promise<CapDecision> {
    const daily = await this.peekDaily();
    if (!daily.allowed) return daily;
    if (this.caps.codesPerAddressHour !== null) {
      const taken = await this.take(mailCapKeys.codeAddress(email), HOUR_MS, this.caps.codesPerAddressHour);
      if (taken) return { allowed: false, reason: 'code_address', retryAfterSeconds: taken, message: MAIL_CAP_MESSAGES.code_address(taken) };
    }
    if (this.caps.codesPerClientHour !== null) {
      const taken = await this.take(mailCapKeys.codeClient(ip ?? ''), HOUR_MS, this.caps.codesPerClientHour);
      if (taken) return { allowed: false, reason: 'code_client', retryAfterSeconds: taken, message: MAIL_CAP_MESSAGES.code_client(taken) };
    }
    return { allowed: true };
  }

  /** An invitation from `workspaceId`: counts against its daily cap and peeks at the deployment's. */
  async invitation(workspaceId: string): Promise<CapDecision> {
    const daily = await this.peekDaily();
    if (!daily.allowed) return daily;
    if (this.caps.invitationsPerWorkspaceDay === null) return { allowed: true };
    const taken = await this.take(mailCapKeys.invitations(workspaceId), DAY_MS, this.caps.invitationsPerWorkspaceDay);
    return taken
      ? { allowed: false, reason: 'invitations', retryAfterSeconds: taken, message: MAIL_CAP_MESSAGES.invitations(this.caps.invitationsPerWorkspaceDay) }
      : { allowed: true };
  }

  /** One email about to go out: counts against the deployment's daily ceiling. */
  async send(): Promise<CapDecision> {
    if (this.caps.dailyLimit === null) return { allowed: true };
    const now = this.now();
    const taken = await this.take(mailCapKeys.day(now), 2 * DAY_MS, this.caps.dailyLimit, secondsToUtcMidnight(now));
    return taken ? this.dailyRefusal(now) : { allowed: true };
  }

  /** Whether the daily ceiling still has room, without counting. */
  async peekDaily(): Promise<CapDecision> {
    if (this.caps.dailyLimit === null) return { allowed: true };
    const now = this.now();
    try {
      const count = Number((await this.redis.get(mailCapKeys.day(now))) ?? 0);
      this.warned = false;
      return count >= this.caps.dailyLimit ? this.dailyRefusal(now) : { allowed: true };
    } catch (error) {
      this.away(error);
      return { allowed: true };
    }
  }

  private dailyRefusal(now: Date): CapDecision {
    return { allowed: false, reason: 'daily', retryAfterSeconds: secondsToUtcMidnight(now), message: MAIL_CAP_MESSAGES.daily() };
  }

  /**
   * Counts one against `key` (a window of `windowMs` from its first count). Answers 0 while there
   * is room, else the seconds until there is (`until`, when the window is a calendar day).
   */
  private async take(key: string, windowMs: number, max: number, until?: number): Promise<number> {
    try {
      const [count, left] = (await this.redis.eval(TAKE, 1, key, String(windowMs))) as [number, number];
      this.warned = false;
      if (Number(count) <= max) return 0;
      return until ?? Math.max(1, Math.ceil(Number(left) / 1000));
    } catch (error) {
      this.away(error);
      return 0;
    }
  }

  private away(error: unknown): void {
    if (!this.warned) this.log(`Email caps let mail through while Redis is away: ${error instanceof Error ? error.message : String(error)}`);
    this.warned = true;
  }
}
