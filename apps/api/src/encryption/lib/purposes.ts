// What the keyring's keys are for (lib/keyring.ts): each purpose gets its own key from a root key,
// and keeps the way its key was derived from BETTER_AUTH_SECRET before the keyring, so what was
// sealed or signed then still opens and verifies. Framework-free.
import { createHmac, hkdfSync } from 'node:crypto';
import { deriveRunTokenKey } from '../../auth/lib/run-token.js';
import { deriveCacheKey } from '../../design-data/lib/result-cache.js';
import { deriveSetupStateKey } from '../../github/lib/github-tokens.js';
import { deriveProviderKeyKek } from '../../model-providers/lib/provider-key-crypto.js';
import { deriveWebhookSecretKek } from '../../routines/lib/webhook-secret-crypto.js';
import { deriveSecretKek } from '../../secrets/lib/secret-crypto.js';
import { deriveSourcePasswordKek } from '../../sources/lib/password-crypto.js';
import { deriveKeyEncryptionKey } from '../../tokens/lib/key-crypto.js';

export const PURPOSES = {
  /** Workspace secrets, the Otterflo Cloud link's key, events secret and verifier, connect flows' URLs and mail passwords. */
  'secret-value': { legacy: deriveSecretKek },
  /** Model providers' API keys. */
  'model-provider-key': { legacy: deriveProviderKeyKek },
  /** Routines' webhook secrets. */
  'routine-webhook-secret': { legacy: deriveWebhookSecretKek },
  /** Data sources' passwords. */
  'source-password': { legacy: deriveSourcePasswordKek },
  /** The storage tokens' signing keys (their private keys at rest). */
  'signing-key': { legacy: deriveKeyEncryptionKey },
  /** Design data's cached results in Redis. */
  'design-data-cache': { legacy: deriveCacheKey },
  /** Run tokens (`ofr_`). */
  'run-token': { legacy: deriveRunTokenKey },
  /** The GitHub install link's signed state. */
  'github-setup-state': { legacy: deriveSetupStateKey },
  /** The MCP server's signed `requestState` for approval cards. */
  'mcp-request-state': { legacy: (secret: string) => createHmac('sha256', secret).update('otterflo:mcp:request-state').digest() },
  /** Memory's fingerprints of facts (contracts/memory.md, "The index"), so tombstones never keep text. */
  'memory-fingerprint': { legacy: (secret: string) => createHmac('sha256', secret).update('otterflo:memory:fingerprint').digest() },
  /** Where a page of History ended (history/lib/cursor.ts), which can be at something its reader may not know of. */
  'history-cursor': { legacy: (secret: string) => createHmac('sha256', secret).update('otterflo:history:cursor').digest() },
  /**
   * The owner tags plugin accounts carry at Otterflo Cloud, before they were random ids kept in the
   * database (plugins/services/owner-tags.service.ts): only to store the tags already in use.
   */
  'cloud-owner-tag': {
    legacy: (secret: string) =>
      Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('otterflo-api'), Buffer.from('otterflo/cloud-owner-tag/v1'), 32)),
  },
  /**
   * People's own GitHub tokens (contracts/github-accounts.md, "Tokens"): `github_person_links`'
   * access and refresh tokens, each bound to its row and field.
   */
  'github-user-token': {
    legacy: (secret: string) =>
      Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('otterflo-api'), Buffer.from('otterflo/github-user-token/v1'), 32)),
  },
} satisfies Record<string, { legacy: (secret: string) => Buffer }>;

export type Purpose = keyof typeof PURPOSES;
