// Ed25519 JWTs (alg EdDSA) with node:crypto. Signing is all the API needs; `verifyJwt` is
// here for tests and the mock storage service, and checks only what the storage service does.
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject, sign, verify } from 'node:crypto';
import type { Ed25519PublicJwk } from '../entities/signing-key.entity.js';

export interface Jwk extends Ed25519PublicJwk {
  kid: string;
  alg: 'EdDSA';
  use: 'sig';
}

export interface JwkSet {
  keys: Jwk[];
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** RFC 7638 thumbprint of an Ed25519 public key: the key's id. */
export function jwkThumbprint(jwk: Ed25519PublicJwk): string {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  return createHash('sha256').update(canonical).digest('base64url');
}

export function generateSigningKeyPair(): { kid: string; privateKey: KeyObject; publicJwk: Ed25519PublicJwk } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const exported = publicKey.export({ format: 'jwk' });
  const publicJwk: Ed25519PublicJwk = { kty: 'OKP', crv: 'Ed25519', x: exported.x! };
  return { kid: jwkThumbprint(publicJwk), privateKey, publicJwk };
}

export function signJwt(payload: Record<string, unknown>, key: { kid: string; privateKey: KeyObject }): string {
  const input = `${encode({ alg: 'EdDSA', typ: 'JWT', kid: key.kid })}.${encode(payload)}`;
  const signature = sign(null, Buffer.from(input), key.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

export function decodeJwt(token: string): { header: Record<string, unknown>; payload: Record<string, unknown> } {
  const [header, payload] = token.split('.');
  if (!header || !payload) throw new Error('Not a JWT');
  return {
    header: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')),
    payload: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
  };
}

export interface VerifyOptions {
  issuer: string;
  audience: string;
  /** Seconds of clock skew allowed. */
  leeway?: number;
  now?: number;
}

/** Verifies signature, issuer, audience and lifetime. Throws with the reason on failure. */
export function verifyJwt(token: string, jwks: JwkSet, options: VerifyOptions): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Not a JWT');
  const { header, payload } = decodeJwt(token);
  if (header.alg !== 'EdDSA') throw new Error(`Unexpected alg ${String(header.alg)}`);
  const jwk = jwks.keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error(`Unknown kid ${String(header.kid)}`);
  const publicKey = createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: 'jwk' });
  const valid = verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2]!, 'base64url'));
  if (!valid) throw new Error('Bad signature');
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const leeway = options.leeway ?? 30;
  if (payload.iss !== options.issuer) throw new Error('Wrong issuer');
  if (payload.aud !== options.audience) throw new Error('Wrong audience');
  if (typeof payload.exp !== 'number' || payload.exp + leeway < now) throw new Error('Expired');
  if (typeof payload.iat === 'number' && payload.iat - leeway > now) throw new Error('Issued in the future');
  return payload;
}
