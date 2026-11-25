import { describe, expect, it } from 'vitest';
import { deriveWebhookSecretKek, openWebhookSecret, sealWebhookSecret } from '../webhook-secret-crypto.js';

describe('sealed webhook secrets', () => {
  const kek = deriveWebhookSecretKek('test-secret-test-secret-test-secret-test');

  it('opens what it sealed, for the same routine only', () => {
    const sealed = sealWebhookSecret('ofwh_example', kek, 'routine-1');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('ofwh_example');
    expect(openWebhookSecret(sealed, kek, 'routine-1')).toBe('ofwh_example');
    expect(() => openWebhookSecret(sealed, kek, 'routine-2')).toThrow();
    expect(() => openWebhookSecret(sealed, deriveWebhookSecretKek('another-secret-another-secret-another'), 'routine-1')).toThrow();
  });

  it('still opens a secret sealed while routines were called automations', () => {
    // Sealed with the key's info string, `otterflo/automation-webhook-secret/v1`. If this fails,
    // the derivation changed and no stored webhook secret opens any more.
    const sealed = 'v1.CDELxSdVC2t-6NEA.-qnds2vm_JGoHInTZDRLpQ.IU3T4fGQS_ss1oT-21dPtSw9fcMfdbQxjQU';
    expect(openWebhookSecret(sealed, kek, '7d0c2f4e-1b6a-4c3e-9a51-2f8e6b0d4c17')).toBe('ofwh_sealedBeforeTheRename');
  });

  it("uses a key of its own, not the model provider keys' or the signing keys'", async () => {
    const { deriveProviderKeyKek } = await import('../../../model-providers/lib/provider-key-crypto.js');
    expect(deriveProviderKeyKek('test-secret-test-secret-test-secret-test').equals(kek)).toBe(false);
  });
});
