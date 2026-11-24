// Runner tokens and run leases (contracts/remote-runners.md, "Tokens"). Both are random, shown
// once, and stored as their SHA-256 only. Framework-free.
import { createHash, randomBytes } from 'node:crypto';

/** A remote runner's token: its channel, for one workspace. Not `ofr_`, which is a run's MCP token. */
export const RUNNER_TOKEN_PREFIX = 'ofrn_';
/** One run's calls from the runner that claimed it. */
export const RUN_LEASE_PREFIX = 'ofrl_';
/** Characters kept in clear (prefix included) to tell runner tokens apart. */
export const TOKEN_START_LENGTH = 12;
/** The header that carries a run's lease on the MCP relay path. */
export const RUN_LEASE_HEADER = 'otterflo-run-lease';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface MintedToken {
  token: string;
  hash: string;
  start: string;
}

/** SHA-256 of a token, in hex: what is stored and looked up. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** A new token: the prefix and 32 random bytes in base64url (43 characters). */
export function mintToken(prefix: string): MintedToken {
  const token = `${prefix}${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token), start: token.slice(0, TOKEN_START_LENGTH) };
}

/** Whether a value is a well-formed token with this prefix (checked before any lookup). */
export function isToken(value: string | null | undefined, prefix: string): value is string {
  return !!value && value.startsWith(prefix) && TOKEN_PATTERN.test(value.slice(prefix.length));
}

/** The bearer token in an `Authorization` header, when it has this prefix. */
export function bearerToken(header: string | undefined, prefix: string): string | null {
  if (!header || !/^bearer\s+/i.test(header)) return null;
  const token = header.replace(/^bearer\s+/i, '').trim();
  return isToken(token, prefix) ? token : null;
}
