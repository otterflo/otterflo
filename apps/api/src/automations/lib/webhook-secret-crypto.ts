import { hkdfSync } from 'node:crypto';
import { openPrivateKey, sealPrivateKey } from '../../tokens/lib/key-crypto.js';

/**
 * Webhook secrets are sealed the way model provider keys are (model-providers/lib/provider-key-crypto.ts):
 * AES-256-GCM, with their own key derived from BETTER_AUTH_SECRET, and the automation's id bound in
 * as additional data so a sealed secret can't be moved to another row. The API needs the secret
 * itself to check signatures, so it can't be hashed.
 */
const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/automation-webhook-secret/v1');

export function deriveWebhookSecretKek(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

export function sealWebhookSecret(secret: string, kek: Buffer, automationId: string): string {
  return sealPrivateKey(Buffer.from(secret, 'utf8'), kek, automationId);
}

/** Throws when it was sealed with another secret or for another automation. */
export function openWebhookSecret(sealed: string, kek: Buffer, automationId: string): string {
  return openPrivateKey(sealed, kek, automationId).toString('utf8');
}
