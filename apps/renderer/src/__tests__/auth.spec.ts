import { createHmac } from 'node:crypto';
import { blake3 } from '@noble/hashes/blake3.js';
import { describe, expect, it } from 'vitest';
import { bearer, checkCallToken, deriveKey, KEY_CONTEXT, mintCallToken } from '../auth.js';

const encode = (text: string) => new TextEncoder().encode(text);

describe('deriveKey', () => {
  it('is BLAKE3 derive_key, as the storage service derives its download link key', () => {
    // The official BLAKE3 test vector for derive_key with an empty input.
    const vector = Buffer.from(blake3(new Uint8Array(0), { context: encode('BLAKE3 2019-12-27 16:29:52 test vectors context') })).toString('hex');
    expect(vector).toBe('2cc39783c223154fea8dfb7c1b1660f2ac2dcbd1c1de8277b0b0dd39b7e50d7d');
    expect(deriveKey('local-only-service-token')).toEqual(Buffer.from(blake3(encode('local-only-service-token'), { context: encode(KEY_CONTEXT) })));
    expect(deriveKey('local-only-service-token')).toHaveLength(32);
  });

  it('never equals the token, and changes with it', () => {
    expect(deriveKey('a-service-token-of-16').toString('utf8')).not.toContain('a-service-token');
    expect(deriveKey('a-service-token-of-16')).not.toEqual(deriveKey('a-service-token-of-17'));
  });
});

describe('call tokens', () => {
  const key = deriveKey('local-only-service-token');
  const now = 1_800_000_000;

  it('takes a token minted with the key', () => {
    expect(checkCallToken(mintCallToken(key, now), key, now)).toBeNull();
    expect(checkCallToken(mintCallToken(key, now), key, now + 64)).toBeNull();
  });

  it('refuses another key, a changed body, an expired token and one that lives too long', () => {
    expect(checkCallToken(mintCallToken(deriveKey('another-service-token'), now), key, now)).toBe('bad signature');
    const [header, , signature] = mintCallToken(key, now).split('.');
    const forged = Buffer.from(JSON.stringify({ iss: 'otterflo-api', aud: 'otterflo-design-renderer', iat: now, exp: now + 9999 })).toString('base64url');
    expect(checkCallToken(`${header}.${forged}.${signature}`, key, now)).toBe('bad signature');
    expect(checkCallToken(mintCallToken(key, now), key, now + 120)).toBe('expired');
    expect(checkCallToken(mintCallToken(key, now, 3600), key, now)).toBe('lives too long');
    expect(checkCallToken('not-a-token', key, now)).toBe('malformed');
  });

  it('refuses the raw service token, and tokens for another audience or algorithm', () => {
    expect(checkCallToken('local-only-service-token', key, now)).toBe('malformed');
    const sign = (head: object, claims: object) => {
      const h = Buffer.from(JSON.stringify(head)).toString('base64url');
      const c = Buffer.from(JSON.stringify(claims)).toString('base64url');
      return `${h}.${c}.${createHmac('sha256', key).update(`${h}.${c}`).digest('base64url')}`;
    };
    expect(checkCallToken(sign({ alg: 'HS256' }, { iss: 'otterflo-api', aud: 'otterflo-storage', iat: now, exp: now + 60 }), key, now)).toBe('wrong issuer or audience');
    expect(checkCallToken(sign({ alg: 'none' }, { iss: 'otterflo-api', aud: 'otterflo-design-renderer', iat: now, exp: now + 60 }), key, now)).toBe('wrong algorithm');
  });

  it('reads a bearer header', () => {
    expect(bearer('Bearer abc.def.ghi-jkl')).toBe('abc.def.ghi-jkl');
    expect(bearer('Basic abc')).toBeNull();
    expect(bearer(undefined)).toBeNull();
  });
});
