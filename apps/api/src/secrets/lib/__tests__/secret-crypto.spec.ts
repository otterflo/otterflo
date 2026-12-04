import { describe, expect, it } from 'vitest';
import { deriveSecretKek, openSecretValue, sealSecretValue } from '../secret-crypto.js';

const ID = '7a1f3c2e-9b4d-4e8a-8f10-2c3d4e5f6a7b';
const OTHER_ID = '0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b';

describe('secret values at rest', () => {
  const kek = deriveSecretKek('local-only-better-auth-secret-for-tests');

  it('opens what it sealed, and seals the same value differently each time', () => {
    const value = 'sk_test_51AcmeExample0123456789';
    const sealed = sealSecretValue(value, kek, ID);
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain(value);
    expect(sealSecretValue(value, kek, ID)).not.toBe(sealed);
    expect(openSecretValue(sealed, kek, ID)).toBe(value);
  });

  it('keeps multi-line values and Unicode as they are', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----';
    expect(openSecretValue(sealSecretValue(pem, kek, ID), kek, ID)).toBe(pem);
    expect(openSecretValue(sealSecretValue('pässwörd-🦦-1234', kek, ID), kek, ID)).toBe('pässwörd-🦦-1234');
  });

  it("can't be opened for another row, with another secret, or once altered", () => {
    const sealed = sealSecretValue('hooks.acme.example/T000/B000/xyz', kek, ID);
    expect(() => openSecretValue(sealed, kek, OTHER_ID)).toThrow();
    expect(() => openSecretValue(sealed, deriveSecretKek('another-better-auth-secret'), ID)).toThrow();
    const [version, iv, tag, body] = sealed.split('.');
    // A bit of the ciphertext itself: the text's last character also carries bits nothing reads.
    const bytes = Buffer.from(body!, 'base64url');
    bytes[0] = bytes[0]! ^ 1;
    expect(() => openSecretValue([version, iv, tag, bytes.toString('base64url')].join('.'), kek, ID)).toThrow();
  });

  it('uses a key of its own, not the model provider keys’ one', async () => {
    const { deriveProviderKeyKek } = await import('../../../model-providers/lib/provider-key-crypto.js');
    expect(deriveSecretKek('same-secret').equals(deriveProviderKeyKek('same-secret'))).toBe(false);
  });
});
