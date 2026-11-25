import { symmetricDecrypt } from 'better-auth/crypto';
import { describe, expect, it } from 'vitest';
import { looksEncrypted, sealIdToken } from '../oauth-tokens.js';

const SECRET = 'x'.repeat(32);
/** A Google id token's shape: three base64url parts joined by dots. */
const ID_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMDk4NzY1NDMyMSIsImVtYWlsIjoicHJpeWFAZmVybndheS5leGFtcGxlIn0.c2lnbmF0dXJl';

describe('Google tokens at rest', () => {
  it('tells Better Auth ciphertext from the tokens Google gives', () => {
    expect(looksEncrypted('ya29.a0AfB_byC-access')).toBe(false);
    expect(looksEncrypted('1//0gFernwayRefresh-token')).toBe(false);
    expect(looksEncrypted(ID_TOKEN)).toBe(false);
    expect(looksEncrypted('0a1b2c3d')).toBe(true);
    expect(looksEncrypted('$ba$1$0a1b')).toBe(true);
    expect(looksEncrypted('abc')).toBe(false);
  });

  it('encrypts the id token with the secret, as Better Auth encrypts the others', async () => {
    const sealed = await sealIdToken(ID_TOKEN, SECRET);
    expect(sealed).not.toBe(ID_TOKEN);
    expect(looksEncrypted(sealed!)).toBe(true);
    expect(await symmetricDecrypt({ key: SECRET, data: sealed! })).toBe(ID_TOKEN);
    // Again: already encrypted, so left as it is. Nothing: nothing.
    expect(await sealIdToken(sealed, SECRET)).toBe(sealed);
    expect(await sealIdToken(null, SECRET)).toBeNull();
    expect(await sealIdToken(undefined, SECRET)).toBeUndefined();
    expect(await sealIdToken('', SECRET)).toBe('');
  });

  it('uses the current key when the secrets rotate', async () => {
    const key = { keys: new Map([[2, 'y'.repeat(32)]]), currentVersion: 2, legacySecret: SECRET };
    const sealed = await sealIdToken(ID_TOKEN, key);
    expect(sealed!.startsWith('$ba$2$')).toBe(true);
    expect(await symmetricDecrypt({ key, data: sealed! })).toBe(ID_TOKEN);
  });
});
