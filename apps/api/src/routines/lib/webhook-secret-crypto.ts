import { hkdfSync } from 'node:crypto';
import { openPrivateKey, sealPrivateKey } from '../../tokens/lib/key-crypto.js';

/**
 * Webhook secrets are sealed the way model provider keys are (model-providers/lib/provider-key-crypto.ts):
 * AES-256-GCM, with their own key derived from BETTER_AUTH_SECRET, and the routine's id bound in
 * as additional data so a sealed secret can't be moved to another row. The API needs the secret
 * itself to check signatures, so it can't be hashed.
 */
const SALT = Buffer.from('otterflo-api');
// Still "automation", deliberately: routines were called automations when this key was first
// derived, and every stored `webhook_secret_sealed` was sealed with it. Changing the info string
// derives another key, and no stored secret would open again. A unit test pins it.
const INFO = Buffer.from('otterflo/automation-webhook-secret/v1');

export function deriveWebhookSecretKek(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

export function sealWebhookSecret(secret: string, kek: Buffer, routineId: string): string {
  return sealPrivateKey(Buffer.from(secret, 'utf8'), kek, routineId);
}

/** Throws when it was sealed with another secret or for another routine. */
export function openWebhookSecret(sealed: string, kek: Buffer, routineId: string): string {
  return openPrivateKey(sealed, kek, routineId).toString('utf8');
}
