// Run tokens: short-lived credentials the API mints for an agent run, so the agent worker can
// use the MCP server as "<agent> for <person>". Framework-free, so tests can use it directly.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/** Prefix of run tokens: `ofr_…`. Workspace API keys start with `ofk_`. */
export const RUN_TOKEN_PREFIX = 'ofr_';

export interface RunTokenClaims {
  /** Format version. */
  v: 1;
  /** The run. */
  run: string;
  /** The person the run acts for. */
  sub: string;
  /** The run's workspace. */
  ws: string;
  /** The agent working for the person. */
  act: { id: string; name: string };
  /** Seconds since the epoch. */
  exp: number;
}

const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/run-token/v1');

/** The HMAC key for run tokens, derived from BETTER_AUTH_SECRET. */
export function deriveRunTokenKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

const sign = (payload: string, key: Buffer) => createHmac('sha256', key).update(payload).digest('base64url');

export function signRunToken(claims: RunTokenClaims, key: Buffer): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${RUN_TOKEN_PREFIX}${payload}.${sign(payload, key)}`;
}

/** The claims of a valid, unexpired token. Throws with the reason otherwise. */
export function verifyRunToken(token: string, key: Buffer, now = Math.floor(Date.now() / 1000)): RunTokenClaims {
  if (!token.startsWith(RUN_TOKEN_PREFIX)) throw new Error('Not a run token');
  const [payload, signature, ...rest] = token.slice(RUN_TOKEN_PREFIX.length).split('.');
  if (!payload || !signature || rest.length) throw new Error('Malformed run token');
  const expected = Buffer.from(sign(payload, key));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error('Bad signature');
  let claims: Partial<RunTokenClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<RunTokenClaims>;
  } catch {
    throw new Error('Malformed run token');
  }
  if (
    claims.v !== 1 ||
    typeof claims.run !== 'string' ||
    typeof claims.sub !== 'string' ||
    typeof claims.ws !== 'string' ||
    typeof claims.act?.id !== 'string' ||
    typeof claims.act?.name !== 'string' ||
    typeof claims.exp !== 'number'
  ) {
    throw new Error('Malformed run token');
  }
  if (claims.exp < now) throw new Error('Expired');
  return claims as RunTokenClaims;
}
