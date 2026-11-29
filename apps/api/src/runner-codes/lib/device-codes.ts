// A runner's sign-in code (contracts/run-locations.md, "Signing the runner in: a code"), in the
// shape of OAuth's device authorization grant (RFC 8628). Framework-free.
import { randomInt } from 'node:crypto';
import { hashToken, isToken, mintToken, type MintedToken } from '../../runners/lib/runner-tokens.js';

/** The letters a user code is made of: no vowels, so no words, and nothing that looks like a digit. */
export const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const USER_CODE_LENGTH = 8;
/** What the runner holds and polls with: `ofdc_` and 43 characters, kept as its SHA-256 only. */
export const DEVICE_CODE_PREFIX = 'ofdc_';
/** Both codes live 10 minutes. */
export const DEVICE_CODE_TTL_SECONDS = 600;
/** How often the runner polls for its token, and how much `slow_down` adds. */
export const POLL_INTERVAL_SECONDS = 5;
export const SLOW_DOWN_SECONDS = 5;
/** Codes asked for from one address in a minute. */
export const ASKS_PER_MINUTE = 10;
/** Different codes one person may try in a minute. */
export const TRIES_PER_MINUTE = 5;
export const RATE_WINDOW_MS = 60_000;

export const DEVICE_CODE_STATUSES = ['pending', 'approved', 'denied', 'used'] as const;
export type DeviceCodeStatus = (typeof DEVICE_CODE_STATUSES)[number];
/** "Just me" (a personal server) or the workspace (a team server). */
export const DEVICE_CODE_KINDS = ['server', 'workspace'] as const;
export type DeviceCodeKind = (typeof DEVICE_CODE_KINDS)[number];

/** The token route's refusals, as RFC 8628 names them: each a `400` with this `code`. */
export const TOKEN_ERRORS = ['authorization_pending', 'slow_down', 'expired_token', 'access_denied'] as const;
export type TokenError = (typeof TOKEN_ERRORS)[number];

export const TOKEN_ERROR_MESSAGES: Record<TokenError, string> = {
  authorization_pending: 'Nobody has approved this code yet. Keep polling.',
  slow_down: 'Polled too soon. Wait longer between polls.',
  expired_token: 'This code expired. Start the sign-in again for a new one.',
  access_denied: 'This code was denied. Start the sign-in again if that was a mistake.',
};

/** What a runner sends about itself: short, plain values. */
export const RUNNER_NAME = /^[^\u0000-\u001f\u007f]{1,60}$/;
export const RUNNER_OS = /^[A-Za-z0-9 ._()/-]{1,40}$/;
export const RUNNER_ARCH = /^[A-Za-z0-9_-]{1,20}$/;
export const RUNNER_VERSION = /^[\w.+-]{1,40}$/;

/** A new user code: 8 letters from the alphabet, each picked without bias. */
export function newUserCode(pick: (max: number) => number = randomInt): string {
  let code = '';
  for (let i = 0; i < USER_CODE_LENGTH; i++) code += USER_CODE_ALPHABET[pick(USER_CODE_ALPHABET.length)]!;
  return code;
}

/** "WDJB-MJHT": how the runner and the page show it. */
export function formatUserCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * What a person typed, as a code: letters only, in any case, with or without the dash and spaces.
 * Null when it can't be one (wrong length, a letter the alphabet doesn't have), so nothing is looked up.
 */
export function normalizeUserCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const letters = value.toUpperCase().replace(/[\s-]/g, '');
  if (letters.length !== USER_CODE_LENGTH) return null;
  for (const letter of letters) if (!USER_CODE_ALPHABET.includes(letter)) return null;
  return letters;
}

/** SHA-256 of a code, in hex: what is stored and looked up. */
export const hashCode = (code: string): string => hashToken(code);

export function newDeviceCode(): MintedToken {
  return mintToken(DEVICE_CODE_PREFIX);
}

export const isDeviceCode = (value: unknown): value is string => typeof value === 'string' && isToken(value, DEVICE_CODE_PREFIX);

/** The page the runner sends people to: `<WEB_URL>/runner`, and with the code filled in. */
export function verificationUris(webUrl: string, userCode: string): { verificationUri: string; verificationUriComplete: string } {
  const base = `${webUrl.replace(/\/+$/, '')}/runner`;
  return { verificationUri: base, verificationUriComplete: `${base}?code=${formatUserCode(userCode)}` };
}

/** What the token route answers a runner's poll, from the code's row now. */
export function pollAnswer(
  row: { status: DeviceCodeStatus; expiresAt: Date; lastPolledAt: Date | null; intervalSeconds: number },
  now: number,
): 'token' | TokenError {
  if (row.status === 'used' || row.expiresAt.getTime() <= now) return 'expired_token';
  if (row.status === 'denied') return 'access_denied';
  if (row.lastPolledAt && now - row.lastPolledAt.getTime() < row.intervalSeconds * 1000) return 'slow_down';
  return row.status === 'approved' ? 'token' : 'authorization_pending';
}

/** `RUNNER_DEVICE_CODES`: `on` (the default) or `off`. */
export function deviceCodesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.RUNNER_DEVICE_CODES ?? 'on').trim().toLowerCase() !== 'off';
}

export const rateKey = (kind: 'ask' | 'try', subject: string, window: number) => `otterflo:runner-codes:${kind}:${subject}:${window}`;

export const DEVICE_CODES_OFF = "This Otterflo server doesn't let runners sign in with a code. Make a runner token in Settings › Runners instead.";
export const UNKNOWN_CODE = "There's no such code, or it expired. Check the code the server shows, or start its sign-in again.";
export const CODE_ANSWERED = 'This code was answered already.';
export const FROM_A_BROWSER = 'Approve a runner from Otterflo in your browser, signed in: not with an API key, an agent or the desktop app.';
export const TEAM_SERVERS_FOR_ADMINS = 'Only owners and admins can add a server for the whole workspace. Pick Just me to run your own work on it.';
