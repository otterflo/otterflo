// Loads the keyring at start (lib/keyring.ts): ENCRYPTION_KEYS' entries, with the `kms:` ones
// unwrapped through AWS KMS once. The AWS SDK is loaded only when there is a `kms:` entry, so a
// server without one never needs AWS. Framework-free.
import { EncryptionKeysError, ENCRYPTION_KEYS_ENV, Keyring, type KeySpec, parseEncryptionKeys, type RootKey } from './keyring.js';

/**
 * Unwraps one key: KMS Decrypt of `ciphertext` under the encryption context
 * `{ purpose: otterflo-encryption-key, kid }`, so a ciphertext made for another kid or another use
 * doesn't open. Tests pass a fake; nothing in them reaches AWS.
 */
export type KmsDecrypt = (ciphertext: Buffer, context: Readonly<Record<string, string>>) => Promise<Buffer>;

export const KMS_CONTEXT_PURPOSE = 'otterflo-encryption-key';

export interface KeyringSettings {
  /** ENCRYPTION_KEYS. */
  keys?: string;
  /** ENCRYPTION_KMS_KEY_ID: pins the KMS key the `kms:` entries were made under. Optional. */
  kmsKeyId?: string;
  /** The KMS region: AWS_REGION, then AWS_DEFAULT_REGION. */
  region?: string;
}

export function keyringSettings(env: Readonly<Record<string, string | undefined>>): KeyringSettings {
  const set = (name: string) => env[name]?.trim() || undefined;
  return { keys: set(ENCRYPTION_KEYS_ENV), kmsKeyId: set('ENCRYPTION_KMS_KEY_ID'), region: set('AWS_REGION') ?? set('AWS_DEFAULT_REGION') };
}

/** The real KMS Decrypt, with the default AWS credential chain (on the host, its instance role). */
export async function awsKmsDecrypt(settings: Omit<KeyringSettings, 'keys'>): Promise<KmsDecrypt> {
  const { KMSClient, DecryptCommand } = await import('@aws-sdk/client-kms');
  const client = new KMSClient(settings.region ? { region: settings.region } : {});
  return async (ciphertext, context) => {
    const out = await client.send(
      new DecryptCommand({
        CiphertextBlob: ciphertext,
        EncryptionContext: { ...context },
        ...(settings.kmsKeyId ? { KeyId: settings.kmsKeyId } : {}),
      }),
    );
    if (!out.Plaintext) throw new Error('KMS returned no plaintext');
    return Buffer.from(out.Plaintext);
  };
}

/** The root keys, newest first: `kms:` entries unwrapped. Throws EncryptionKeysError naming the entry, never a value. */
export async function resolveKeys(specs: readonly KeySpec[], decrypt: () => Promise<KmsDecrypt>): Promise<RootKey[]> {
  let kms: KmsDecrypt | null = null;
  const keys: RootKey[] = [];
  for (const spec of specs) {
    if ('key' in spec) {
      keys.push({ kid: spec.kid, key: spec.key });
      continue;
    }
    kms ??= await decrypt();
    let key: Buffer;
    try {
      key = await kms(spec.kms, { purpose: KMS_CONTEXT_PURPOSE, kid: spec.kid });
    } catch (error) {
      throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} (${spec.kid}): KMS couldn't unwrap the key (${error instanceof Error ? error.name : 'error'})`);
    }
    if (key.length !== 32) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} (${spec.kid}): KMS unwrapped ${key.length} bytes, not 32`);
    keys.push({ kid: spec.kid, key });
  }
  return keys;
}

/** The keyring from its settings and BETTER_AUTH_SECRET (for what was sealed and signed before it). */
export async function loadKeyring(settings: KeyringSettings, legacySecret: string, decrypt?: KmsDecrypt): Promise<Keyring> {
  return keyringFromSpecs(parseEncryptionKeys(settings.keys), settings, legacySecret, decrypt);
}

/** The keyring from ENCRYPTION_KEYS already parsed (the API's settings, config/lib/env.ts). */
export async function keyringFromSpecs(
  specs: readonly KeySpec[],
  settings: Omit<KeyringSettings, 'keys'>,
  legacySecret: string,
  decrypt?: KmsDecrypt,
): Promise<Keyring> {
  const keys = await resolveKeys(specs, async () => decrypt ?? (await awsKmsDecrypt(settings)));
  return new Keyring(keys, legacySecret);
}
