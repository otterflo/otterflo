// Checking an agent's OAuth access token on the MCP server (contracts/agents-anywhere.md,
// "Tokens"): a JWT that Better Auth's JWT plugin signed with a key from its `jwks` table. Only the
// signature, `iss`, `aud` and the times are checked here; the connection and the membership are
// the caller's to check. Node's own crypto, no JOSE library: the algorithms the plugin uses only.
import { createPublicKey, type JsonWebKeyInput, type KeyObject, verify } from 'node:crypto';

/** A row of Better Auth's `jwks` table, as far as checking a signature needs. */
export interface JwksKey {
  id: string;
  /** The public JWK, as JSON. */
  publicKey: string;
  /** Null: the plugin's default, EdDSA. */
  alg: string | null;
  expiresAt: Date | null;
}

/** What the server reads from a good token. */
export interface AccessTokenPayload {
  sub: string;
  aud: string[];
  azp: string | null;
  scope: string[];
  exp: number;
  /** The connection (`ofc`) and its workspace (`ws`), from `customAccessTokenClaims`. */
  ofc: string | null;
  ws: string | null;
}

/** Why a token doesn't work: each answers `401` with `error="invalid_token"`. */
export type TokenProblem = 'malformed' | 'signature' | 'issuer' | 'audience' | 'expired';

const HASHES: Record<string, string> = { ES256: 'sha256', ES384: 'sha384', ES512: 'sha512', RS256: 'sha256', PS256: 'sha256' };
/** A few seconds for clocks that differ. */
const LEEWAY_SECONDS = 5;

const keyCache = new WeakMap<JwksKey, KeyObject>();

function base64url(part: string): Buffer | null {
  return /^[A-Za-z0-9_-]*$/.test(part) ? Buffer.from(part, 'base64url') : null;
}

function json(part: string): Record<string, unknown> | null {
  const bytes = base64url(part);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function publicKeyOf(key: JwksKey): KeyObject | null {
  const cached = keyCache.get(key);
  if (cached) return cached;
  try {
    const made = createPublicKey({ key: JSON.parse(key.publicKey) as JsonWebKeyInput['key'], format: 'jwk' });
    keyCache.set(key, made);
    return made;
  } catch {
    return null;
  }
}

function signatureMatches(alg: string, data: Buffer, signature: Buffer, key: KeyObject): boolean {
  try {
    if (alg === 'EdDSA') return verify(null, data, key, signature);
    const hash = HASHES[alg];
    if (!hash) return false;
    if (alg.startsWith('ES')) return verify(hash, data, { key, dsaEncoding: 'ieee-p1363' }, signature);
    if (alg === 'PS256') return verify(hash, data, { key, padding: 6 /* RSA_PKCS1_PSS_PADDING */, saltLength: 32 }, signature);
    return verify(hash, data, key, signature);
  } catch {
    return false;
  }
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : [];

/**
 * The token's payload when its signature, issuer, audience and times are good; else why not. The
 * key is the one its `kid` names, of the algorithm that key was made for (never the token's say).
 */
export function verifyAccessToken(
  token: string,
  keys: readonly JwksKey[],
  expected: { issuer: string; audience: string; now?: number },
): { ok: true; payload: AccessTokenPayload } | { ok: false; problem: TokenProblem } {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, problem: 'malformed' };
  const header = json(parts[0]!);
  const claims = json(parts[1]!);
  const signature = base64url(parts[2]!);
  if (!header || !claims || !signature) return { ok: false, problem: 'malformed' };
  const key = typeof header.kid === 'string' ? keys.find((each) => each.id === header.kid) : undefined;
  const alg = key?.alg ?? 'EdDSA';
  const publicKey = key ? publicKeyOf(key) : null;
  if (!key || !publicKey || header.alg !== alg) return { ok: false, problem: 'signature' };
  if (!signatureMatches(alg, Buffer.from(`${parts[0]}.${parts[1]}`), signature, publicKey)) return { ok: false, problem: 'signature' };

  const now = Math.floor((expected.now ?? Date.now()) / 1000);
  if (claims.iss !== expected.issuer) return { ok: false, problem: 'issuer' };
  const audience = strings(claims.aud);
  if (!audience.includes(expected.audience)) return { ok: false, problem: 'audience' };
  const exp = typeof claims.exp === 'number' ? claims.exp : null;
  if (exp === null || exp + LEEWAY_SECONDS < now) return { ok: false, problem: 'expired' };
  if (typeof claims.nbf === 'number' && claims.nbf - LEEWAY_SECONDS > now) return { ok: false, problem: 'expired' };
  if (typeof claims.sub !== 'string' || !claims.sub) return { ok: false, problem: 'malformed' };
  return {
    ok: true,
    payload: {
      sub: claims.sub,
      aud: audience,
      azp: typeof claims.azp === 'string' ? claims.azp : null,
      scope: typeof claims.scope === 'string' ? claims.scope.split(' ').filter(Boolean) : strings(claims.scope),
      exp,
      ofc: typeof claims.ofc === 'string' ? claims.ofc : null,
      ws: typeof claims.ws === 'string' ? claims.ws : null,
    },
  };
}

/** Whether a bearer credential looks like a JWT (three base64url parts), not a key or a run token. */
export function looksLikeJwt(token: string): boolean {
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}
