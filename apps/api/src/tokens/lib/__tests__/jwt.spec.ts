import { describe, expect, it } from 'vitest';
import { accessTokenClaims, rootGrants, TOKEN_TTL_SECONDS } from '../access-token.js';
import { decodeJwt, generateSigningKeyPair, jwkThumbprint, signJwt, verifyJwt } from '../jwt.js';
import { deriveKeyEncryptionKey, openPrivateKey, sealPrivateKey } from '../key-crypto.js';

const options = { issuer: 'otterflo-api', audience: 'otterflo-storage' };

describe('jwt', () => {
  it('computes RFC 7638 thumbprints (RFC 8037 A.3 vector)', () => {
    expect(jwkThumbprint({ kty: 'OKP', crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' })).toBe(
      'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k',
    );
  });

  it('signs EdDSA tokens that verify against the JWK Set', () => {
    const key = generateSigningKeyPair();
    const jwks = { keys: [{ ...key.publicJwk, kid: key.kid, alg: 'EdDSA' as const, use: 'sig' as const }] };
    const claims = accessTokenClaims({
      userId: 'user-1',
      name: 'Priya Shah',
      workspaceId: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
      roots: { '*': ['list', 'read', 'write'] },
      agent: { id: 'claude-code', name: 'Claude Code' },
      jti: 'jti-1',
    });
    const token = signJwt({ ...claims }, key);

    expect(decodeJwt(token).header).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: key.kid });
    expect(verifyJwt(token, jwks, options)).toEqual({ ...claims });
    expect(claims.exp - claims.iat).toBe(TOKEN_TTL_SECONDS);
    expect(claims.act).toEqual({ type: 'agent', id: 'claude-code', name: 'Claude Code' });
  });

  it('rejects tampered, foreign, expired and misaddressed tokens', () => {
    const key = generateSigningKeyPair();
    const other = generateSigningKeyPair();
    const jwks = { keys: [{ ...key.publicJwk, kid: key.kid, alg: 'EdDSA' as const, use: 'sig' as const }] };
    const now = Math.floor(Date.now() / 1000);
    const base = { iss: 'otterflo-api', aud: 'otterflo-storage', sub: 'u', iat: now, exp: now + 600 };

    const token = signJwt(base, key);
    const [h, , s] = token.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ ...base, sub: 'someone-else' })).toString('base64url')}.${s}`;
    expect(() => verifyJwt(forged, jwks, options)).toThrow('Bad signature');
    expect(() => verifyJwt(signJwt(base, { ...other, kid: key.kid }), jwks, options)).toThrow('Bad signature');
    expect(() => verifyJwt(signJwt(base, other), jwks, options)).toThrow('Unknown kid');
    expect(() => verifyJwt(signJwt({ ...base, exp: now - 31 }, key), jwks, options)).toThrow('Expired');
    expect(() => verifyJwt(signJwt({ ...base, exp: now - 29 }, key), jwks, options)).not.toThrow();
    expect(() => verifyJwt(signJwt({ ...base, aud: 'elsewhere' }, key), jwks, options)).toThrow('Wrong audience');
  });
});

describe('root grants', () => {
  it('gives owners and admins every root, and members their roots', () => {
    expect(rootGrants('owner', ['a'])).toEqual({ '*': ['list', 'read', 'write'] });
    expect(rootGrants('admin', [])).toEqual({ '*': ['list', 'read', 'write'] });
    expect(rootGrants('member', ['general', 'marketing', 'general'])).toEqual({
      general: ['list', 'read', 'write'],
      marketing: ['list', 'read', 'write'],
    });
    expect(accessTokenClaims({ userId: 'u', name: 'n', workspaceId: 'w', roots: {}, jti: 'j' })).not.toHaveProperty('act');
  });
});

describe('the run claim', () => {
  const base = { userId: 'u', name: 'n', workspaceId: 'w', roots: {}, jti: 'j' };
  const runId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';

  it("names a run's token's run, beside its agent", () => {
    const claims = accessTokenClaims({ ...base, agent: { id: 'opencode', name: 'OpenCode' }, runId });
    expect(claims.run).toBe(runId);
    expect(claims.act).toEqual({ type: 'agent', id: 'opencode', name: 'OpenCode' });
  });

  it('is left out without a run, and without an agent: a run acts through its agent', () => {
    expect(accessTokenClaims({ ...base, agent: { id: 'opencode', name: 'OpenCode' } })).not.toHaveProperty('run');
    expect(accessTokenClaims({ ...base, agent: { id: 'opencode', name: 'OpenCode' }, runId: null })).not.toHaveProperty('run');
    expect(accessTokenClaims({ ...base, runId })).not.toHaveProperty('run');
  });
});

describe('signing key encryption', () => {
  it('round-trips, and fails with another secret or key id', () => {
    const kek = deriveKeyEncryptionKey('a-secret-that-is-at-least-32-characters');
    const plaintext = Buffer.from('private key bytes');
    const sealed = sealPrivateKey(plaintext, kek, 'kid-1');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain(plaintext.toString('base64url'));
    expect(openPrivateKey(sealed, kek, 'kid-1')).toEqual(plaintext);
    expect(() => openPrivateKey(sealed, deriveKeyEncryptionKey('another-secret-that-is-32-characters-long'), 'kid-1')).toThrow();
    expect(() => openPrivateKey(sealed, kek, 'kid-2')).toThrow();
    expect(sealPrivateKey(plaintext, kek, 'kid-1')).not.toBe(sealed);
  });
});

describe('access token claims', () => {
  const base = { userId: 'u-1', name: 'Priya Shah', workspaceId: 'ws-1', roots: rootGrants('owner', []), jti: 'j-1', now: 1_800_000_000 };

  it('puts the device in `dev`, with or without an agent, and only when there is one', () => {
    expect(accessTokenClaims({ ...base, device: "Priya's Mac" }).dev).toBe("Priya's Mac");
    expect(accessTokenClaims({ ...base, agent: { id: 'claude-code', name: 'Claude Code' }, device: "Priya's Mac" })).toMatchObject({
      act: { type: 'agent', id: 'claude-code', name: 'Claude Code' },
      dev: "Priya's Mac",
    });
    expect('dev' in accessTokenClaims(base)).toBe(false);
    expect('dev' in accessTokenClaims({ ...base, device: null })).toBe(false);
    expect('dev' in accessTokenClaims({ ...base, device: '' })).toBe(false);
  });
});
