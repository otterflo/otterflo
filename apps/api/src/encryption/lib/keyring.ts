// The encryption keyring (docs/self-hosting/encryption-keys.md): the keys that seal what the API
// stores encrypted and sign the tokens it makes, apart from BETTER_AUTH_SECRET, so either can be
// rotated alone. Framework-free.
//
// ENCRYPTION_KEYS is `kid:key` entries, comma-separated, newest first: each key 32 random bytes in
// base64, or on hosted `kid:kms:<KMS ciphertext>`, unwrapped once at start (lib/load-keyring.ts); lib/key-specs.ts parses it. The first
// key seals and signs; every key opens and verifies. Each use gets its own key from a root key with
// HKDF and a purpose label (lib/purposes.ts), and every value sealed with the keyring names its key:
// `v2.<kid>.<iv>.<tag>.<ciphertext>`.
//
// Values sealed before the keyring, `v1.<iv>.<tag>.<ciphertext>` with a key derived from
// BETTER_AUTH_SECRET, still open, read-only: `node dist/cli.js keys reseal` moves them onto the newest
// key. With ENCRYPTION_KEYS unset, the API seals and signs exactly as it did before (v1, from
// BETTER_AUTH_SECRET), so development, self-hosters and tests don't change.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { ENCRYPTION_KEYS_ENV, EncryptionKeysError, KEY_BYTES } from './key-specs.js';
import { type Purpose, PURPOSES } from './purposes.js';

export { ENCRYPTION_KEYS_ENV, EncryptionKeysError, type KeySpec, newKeyEntry, parseEncryptionKeys } from './key-specs.js';

const LEGACY = 'v1';
const VERSION = 'v2';
const SALT = Buffer.from('otterflo-api/encryption-keys');

/** A root key of the keyring. */
export interface RootKey {
  kid: string;
  key: Buffer;
}

/** Seals and opens one purpose's values; `aad` binds a value to its row. */
export interface Sealer {
  /** Sealed with the newest key (`v2`), or as before the keyring (`v1`) when there is none. */
  seal(plaintext: Buffer | string, aad: string): string;
  /** Opens a value sealed with any key of the keyring, or the old way. Throws when none opens it. */
  open(sealed: string, aad: string): Buffer;
  openText(sealed: string, aad: string): string;
  /** The key a value was sealed with: its kid, or `legacy` for the old way. */
  keyOf(sealed: string): string;
  /** Whether `keys reseal` would seal it again: sealed the old way or with an older key, while there is a keyring. */
  needsReseal(sealed: string): boolean;
}

/** HMAC keys for one purpose: sign with the first, accept a signature from any. */
export interface MacKeys {
  sign: Buffer;
  verify: readonly Buffer[];
}

export class Keyring {
  private readonly derived = new Map<string, Buffer>();
  private readonly byKid: Map<string, Buffer>;

  constructor(
    readonly keys: readonly RootKey[],
    private readonly legacySecret: string,
  ) {
    this.byKid = new Map(keys.map((k) => [k.kid, k.key]));
    if (this.byKid.size !== keys.length) throw new EncryptionKeysError('Each key of the keyring needs a kid of its own');
  }

  /** Whether ENCRYPTION_KEYS is set: otherwise everything is sealed and signed as before it. */
  get configured(): boolean {
    return this.keys.length > 0;
  }

  /** The kid that seals and signs now, or null without a keyring. */
  get currentKid(): string | null {
    return this.keys[0]?.kid ?? null;
  }

  /** The purpose's key from one root key. */
  keyFor(purpose: Purpose, kid: string): Buffer {
    const cacheKey = `${kid}\0${purpose}`;
    let key = this.derived.get(cacheKey);
    if (!key) {
      const root = this.byKid.get(kid);
      if (!root) throw new Error(`No key ${kid} in ${ENCRYPTION_KEYS_ENV}`);
      key = Buffer.from(hkdfSync('sha256', root, SALT, Buffer.from(`otterflo/${purpose}`), KEY_BYTES));
      this.derived.set(cacheKey, key);
    }
    return key;
  }

  /** The purpose's key the old way, from BETTER_AUTH_SECRET. */
  legacyKey(purpose: Purpose): Buffer {
    const cacheKey = `\0legacy\0${purpose}`;
    let key = this.derived.get(cacheKey);
    if (!key) {
      key = PURPOSES[purpose].legacy(this.legacySecret);
      this.derived.set(cacheKey, key);
    }
    return key;
  }

  /** The key that seals and signs now: the newest key's, or the old one without a keyring. */
  current(purpose: Purpose): Buffer {
    const kid = this.currentKid;
    return kid ? this.keyFor(purpose, kid) : this.legacyKey(purpose);
  }

  /**
   * Signing keys for tokens that carry no kid: sign with the newest, verify with every key of the
   * keyring and the old one, so turning the keyring on or adding a key ends no token in flight.
   */
  macKeys(purpose: Purpose): MacKeys {
    const verify = [...this.keys.map((k) => this.keyFor(purpose, k.kid)), this.legacyKey(purpose)];
    return { sign: this.current(purpose), verify };
  }

  sealer(purpose: Purpose): Sealer {
    return {
      seal: (plaintext, aad) => {
        const data = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
        const kid = this.currentKid;
        if (!kid) return [LEGACY, ...encrypt(this.legacyKey(purpose), data, aad)].join('.');
        return [VERSION, kid, ...encrypt(this.keyFor(purpose, kid), data, aad)].join('.');
      },
      open: (sealed, aad) => this.open(purpose, sealed, aad),
      openText: (sealed, aad) => this.open(purpose, sealed, aad).toString('utf8'),
      keyOf: (sealed) => keyOf(sealed),
      needsReseal: (sealed) => this.configured && keyOf(sealed) !== this.currentKid,
    };
  }

  private open(purpose: Purpose, sealed: string, aad: string): Buffer {
    const parts = sealed.split('.');
    if (parts[0] === LEGACY && parts.length === 4) return decrypt(this.legacyKey(purpose), parts.slice(1), aad);
    if (parts[0] === VERSION && parts.length === 5) {
      const kid = parts[1]!;
      if (!this.byKid.has(kid)) throw new Error(`Sealed with key ${kid}, which isn't in ${ENCRYPTION_KEYS_ENV}`);
      return decrypt(this.keyFor(purpose, kid), parts.slice(2), aad);
    }
    throw new Error('Unknown sealed value format');
  }
}

function keyOf(sealed: string): string {
  const parts = sealed.split('.');
  if (parts[0] === VERSION && parts.length === 5) return parts[1]!;
  return 'legacy';
}

function encrypt(key: Buffer, plaintext: Buffer, aad: string): string[] {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')];
}

function decrypt(key: Buffer, [iv, tag, ciphertext]: string[], aad: string): Buffer {
  if (!iv || !tag || !ciphertext) throw new Error('Unknown sealed value format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]);
}
