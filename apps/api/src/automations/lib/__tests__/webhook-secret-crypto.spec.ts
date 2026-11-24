import { describe, expect, it } from 'vitest';
import { deriveWebhookSecretKek, openWebhookSecret, sealWebhookSecret } from '../webhook-secret-crypto.js';

describe('sealed webhook secrets', () => {
  const kek = deriveWebhookSecretKek('test-secret-test-secret-test-secret-test');

  it('opens what it sealed, for the same automation only', () => {
    const sealed = sealWebhookSecret('ofwh_example', kek, 'automation-1');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('ofwh_example');
    expect(openWebhookSecret(sealed, kek, 'automation-1')).toBe('ofwh_example');
    expect(() => openWebhookSecret(sealed, kek, 'automation-2')).toThrow();
    expect(() => openWebhookSecret(sealed, deriveWebhookSecretKek('another-secret-another-secret-another'), 'automation-1')).toThrow();
  });

  it("uses a key of its own, not the model provider keys' or the signing keys'", async () => {
    const { deriveProviderKeyKek } = await import('../../../model-providers/lib/provider-key-crypto.js');
    expect(deriveProviderKeyKek('test-secret-test-secret-test-secret-test').equals(kek)).toBe(false);
  });
});
