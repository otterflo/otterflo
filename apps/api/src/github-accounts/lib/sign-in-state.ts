// The sign-in's `state` and PKCE verifier (contracts/github-accounts.md, "Signing in"), and the
// callback's error codes. Framework-free.
import { createHash, randomBytes } from 'node:crypto';
import type { GithubProviderId } from '../../github/lib/github-provider.js';

/** How long a sign-in may take between Connect GitHub and the callback. */
export const SIGN_IN_TTL_SECONDS = 10 * 60;

/** Where a sign-in waits for its callback: read once. */
export const signInKey = (state: string) => `otterflo:github:person-auth:${state}`;

/** The additional data its sealed record is bound to. */
export const signInAad = (state: string) => `github-person-auth:${state}`;

/** What a sign-in keeps until its callback, sealed. */
export interface SignInRecord {
  userId: string;
  provider: GithubProviderId;
  returnTo: string;
  /** When it started (ms). */
  at: number;
  /** `direct`, `fake`: the PKCE verifier. */
  verifier?: string;
  /** `cloud`: Otterflo Cloud's person session. */
  sessionId?: string;
}

/** 32 random bytes, base64url. */
export const newState = () => randomBytes(32).toString('base64url');

/** A PKCE verifier: 64 characters of base64url (RFC 7636 allows 43 to 128). */
export const newVerifier = () => randomBytes(48).toString('base64url');

/** The verifier's S256 challenge. */
export const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** A state as the callback may take it: base64url, of the length `newState` makes, so a key can't be built from anything else. */
export const isState = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

/** The callback's error codes, which the web app words (contracts/github-accounts.md, "REST (product API)"). */
export const CALLBACK_ERRORS = ['denied', 'expired', 'wrong_person', 'github_account_in_use', 'github_unavailable', 'failed'] as const;
export type CallbackError = (typeof CALLBACK_ERRORS)[number];

/** An error code from GitHub (`access_denied`) or Otterflo Cloud as the callback's. */
export function callbackErrorOf(code: string | undefined): CallbackError {
  if (code === 'access_denied' || code === 'denied') return 'denied';
  return (CALLBACK_ERRORS as readonly string[]).includes(code ?? '') && code !== 'wrong_person' ? (code as CallbackError) : 'failed';
}
