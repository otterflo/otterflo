import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type JwksKey, looksLikeJwt, verifyAccessToken } from '../jwt.js';

const ISSUER = 'https://api.acme.example/api/auth';
const ACME = 'https://api.acme.example/mcp/w/0b9c2f4e-1111-4a5b-9c3d-acacacacacac';
const NOW = Date.UTC(2026, 10, 28, 12) / 1000;

function keyPair(alg: 'EdDSA' | 'ES256') {
  const pair = alg === 'EdDSA' ? generateKeyPairSync('ed25519') : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const row: JwksKey = { id: randomUUID(), publicKey: JSON.stringify(pair.publicKey.export({ format: 'jwk' })), alg, expiresAt: null };
  return { row, privateKey: pair.privateKey };
}

function token(key: ReturnType<typeof keyPair>, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const head = Buffer.from(JSON.stringify({ alg: key.row.alg, kid: key.row.id, ...header })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const data = Buffer.from(`${head}.${body}`);
  const signature = key.row.alg === 'EdDSA' ? sign(null, data, key.privateKey) : sign('sha256', data, { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${signature.toString('base64url')}`;
}

const claims = (extra: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  sub: 'user-1',
  aud: ACME,
  azp: 'client-1',
  scope: 'workspace offline_access',
  exp: NOW + 600,
  ofc: 'connection-1',
  ws: 'workspace-1',
  ...extra,
});

describe("an agent's access token", () => {
  it('reads a good token signed with EdDSA or ES256', () => {
    for (const alg of ['EdDSA', 'ES256'] as const) {
      const key = keyPair(alg);
      const checked = verifyAccessToken(token(key, claims()), [key.row], { issuer: ISSUER, audience: ACME, now: NOW * 1000 });
      expect(checked).toEqual({
        ok: true,
        payload: { sub: 'user-1', aud: [ACME], azp: 'client-1', scope: ['workspace', 'offline_access'], exp: NOW + 600, ofc: 'connection-1', ws: 'workspace-1' },
      });
    }
  });

  it("refuses another workspace's audience, another issuer, and an expired token", () => {
    const key = keyPair('EdDSA');
    const check = (value: Record<string, unknown>) => verifyAccessToken(token(key, claims(value)), [key.row], { issuer: ISSUER, audience: ACME, now: NOW * 1000 });
    expect(check({ aud: 'https://api.acme.example/mcp/w/11111111-2222-4333-8444-555555555555' })).toEqual({ ok: false, problem: 'audience' });
    expect(check({ aud: ['https://api.acme.example/mcp'] })).toEqual({ ok: false, problem: 'audience' });
    expect(check({ iss: 'https://evil.example/api/auth' })).toEqual({ ok: false, problem: 'issuer' });
    expect(check({ exp: NOW - 60 })).toEqual({ ok: false, problem: 'expired' });
    expect(check({ exp: undefined })).toEqual({ ok: false, problem: 'expired' });
  });

  it('refuses a changed token, an unknown key, and an algorithm the key was not made for', () => {
    const key = keyPair('EdDSA');
    const other = keyPair('EdDSA');
    const good = token(key, claims());
    const [head, , signature] = good.split('.');
    const changed = `${head}.${Buffer.from(JSON.stringify(claims({ sub: 'user-2' }))).toString('base64url')}.${signature}`;
    const expected = { issuer: ISSUER, audience: ACME, now: NOW * 1000 };
    expect(verifyAccessToken(changed, [key.row], expected)).toEqual({ ok: false, problem: 'signature' });
    expect(verifyAccessToken(good, [other.row], expected)).toEqual({ ok: false, problem: 'signature' });
    expect(verifyAccessToken(token(key, claims(), { alg: 'none' }), [key.row], expected)).toEqual({ ok: false, problem: 'signature' });
    expect(verifyAccessToken(token(key, claims(), { alg: 'HS256' }), [key.row], expected)).toEqual({ ok: false, problem: 'signature' });
    expect(verifyAccessToken('ofk_abc', [key.row], expected)).toEqual({ ok: false, problem: 'malformed' });
  });

  it('tells JWTs from keys and run tokens', () => {
    expect(looksLikeJwt('eyJh.eyJz.c2ln')).toBe(true);
    expect(looksLikeJwt('ofk_abc123')).toBe(false);
    expect(looksLikeJwt('ofr_abc.def')).toBe(false);
  });
});
