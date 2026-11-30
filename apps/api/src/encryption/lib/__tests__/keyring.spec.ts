import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deriveSecretKek, openSecretValue, sealSecretValue } from '../../../secrets/lib/secret-crypto.js';
import { deriveRunTokenKey } from '../../../auth/lib/run-token.js';
import { EncryptionKeysError, Keyring, newKeyEntry, parseEncryptionKeys } from '../keyring.js';
import { KMS_CONTEXT_PURPOSE, type KmsDecrypt, keyringSettings, loadKeyring } from '../load-keyring.js';

const SECRET = 'a-better-auth-secret-of-enough-length';
const A = Buffer.alloc(32, 1);
const B = Buffer.alloc(32, 2);
const entry = (kid: string, key: Buffer) => `${kid}:${key.toString('base64')}`;

/** A KMS that never reaches AWS: it "unwraps" `wrapped:<kid>` for the right context only. */
function fakeKms(keys: Record<string, Buffer>): { decrypt: KmsDecrypt; calls: Array<Record<string, string>> } {
  const calls: Array<Record<string, string>> = [];
  return {
    calls,
    decrypt: async (ciphertext, context) => {
      calls.push({ ...context });
      const [label, kid] = ciphertext.toString('utf8').split(':');
      if (label !== 'wrapped' || context.purpose !== KMS_CONTEXT_PURPOSE || context.kid !== kid || !keys[kid!]) {
        throw Object.assign(new Error('refused'), { name: 'InvalidCiphertextException' });
      }
      return keys[kid!]!;
    },
  };
}

describe('ENCRYPTION_KEYS', () => {
  it('reads kid:key entries newest first, and kms: ones to unwrap', () => {
    const specs = parseEncryptionKeys(` k2:${B.toString('base64')} , k1:kms:${Buffer.from('wrapped:k1').toString('base64')}`);
    expect(specs.map((s) => [s.kid, 'key' in s ? 'key' : 'kms'])).toEqual([
      ['k2', 'key'],
      ['k1', 'kms'],
    ]);
    expect(parseEncryptionKeys(undefined)).toEqual([]);
    expect(parseEncryptionKeys('  ')).toEqual([]);
  });

  it('stops on any bad entry, naming it and never its value', () => {
    const bad = [
      ['nokid', /entry #1: expected kid:key/],
      [`bad kid:${A.toString('base64')}`, /entry #1: the kid/],
      [`k1:${A.toString('base64')},k1:${B.toString('base64')}`, /entry #2 \(k1\): the kid is used twice/],
      ['k1:c2hvcnQ=', /entry #1 \(k1\): the key must be 32 random bytes/],
      ['k1:not base64!', /entry #1 \(k1\): the key must be/],
      ['k1:kms:', /kms: must be followed by base64/],
      [`k1:${A.toString('base64')},`, /entry #2: expected kid:key/],
    ] as const;
    for (const [raw, message] of bad) {
      let error: unknown = null;
      try {
        parseEncryptionKeys(raw);
      } catch (e) {
        error = e;
      }
      expect(error, raw).toBeInstanceOf(EncryptionKeysError);
      expect((error as Error).message).toMatch(message);
      expect((error as Error).message).not.toContain(A.toString('base64'));
    }
  });

  it('makes new entries of 32 random bytes', () => {
    const made = newKeyEntry('k3', () => B);
    expect(parseEncryptionKeys(made)).toEqual([{ kid: 'k3', key: B }]);
    expect(() => newKeyEntry('no good')).toThrow(EncryptionKeysError);
  });

  it('unwraps kms: keys once at start, with the kid in the encryption context, and only when there is one', async () => {
    const kms = fakeKms({ k1: A });
    const keyring = await loadKeyring({ keys: `k2:${B.toString('base64')},k1:kms:${Buffer.from('wrapped:k1').toString('base64')}` }, SECRET, kms.decrypt);
    expect(keyring.keys.map((k) => k.kid)).toEqual(['k2', 'k1']);
    expect(keyring.keys[1]!.key.equals(A)).toBe(true);
    expect(kms.calls).toEqual([{ purpose: KMS_CONTEXT_PURPOSE, kid: 'k1' }]);
    // A ciphertext made for another kid doesn't open, and the message says which entry.
    await expect(loadKeyring({ keys: `k9:kms:${Buffer.from('wrapped:k1').toString('base64')}` }, SECRET, kms.decrypt)).rejects.toThrow(
      /ENCRYPTION_KEYS \(k9\): KMS couldn't unwrap the key \(InvalidCiphertextException\)/,
    );
    // No kms: entry, no KMS at all: the real client is never asked for.
    const plain = await loadKeyring({ keys: entry('k1', A) }, SECRET, async () => {
      throw new Error('KMS called');
    });
    expect(plain.currentKid).toBe('k1');
  });

  it('takes its settings from the environment', () => {
    expect(keyringSettings({ ENCRYPTION_KEYS: ' x ', ENCRYPTION_KMS_KEY_ID: 'alias/k', AWS_DEFAULT_REGION: 'us-east-2' })).toEqual({
      keys: 'x',
      kmsKeyId: 'alias/k',
      region: 'us-east-2',
    });
  });
});

describe('Keyring', () => {
  it('without ENCRYPTION_KEYS seals and signs exactly as before it: v1, from BETTER_AUTH_SECRET', () => {
    const keyring = new Keyring([], SECRET);
    expect(keyring.configured).toBe(false);
    const sealer = keyring.sealer('secret-value');
    const sealed = sealer.seal('hello', 'row-1');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(openSecretValue(sealed, deriveSecretKek(SECRET), 'row-1')).toBe('hello');
    expect(sealer.needsReseal(sealed)).toBe(false);
    expect(keyring.macKeys('run-token').sign.equals(deriveRunTokenKey(SECRET))).toBe(true);
    expect(keyring.legacyKey('mcp-request-state').equals(createHmac('sha256', SECRET).update('otterflo:mcp:request-state').digest())).toBe(true);
  });

  it('seals with the newest key, naming it, and opens what any key or the old secret sealed', () => {
    const old = sealSecretValue('before', deriveSecretKek(SECRET), 'row-1');
    const withA = new Keyring([{ kid: 'a', key: A }], SECRET).sealer('secret-value');
    const sealedA = withA.seal('under a', 'row-2');
    expect(sealedA.startsWith('v2.a.')).toBe(true);
    const withBA = new Keyring(
      [
        { kid: 'b', key: B },
        { kid: 'a', key: A },
      ],
      SECRET,
    ).sealer('secret-value');
    expect(withBA.openText(old, 'row-1')).toBe('before');
    expect(withBA.openText(sealedA, 'row-2')).toBe('under a');
    expect(withBA.seal('under b', 'row-3').startsWith('v2.b.')).toBe(true);
    expect([withBA.needsReseal(old), withBA.needsReseal(sealedA), withBA.needsReseal(withBA.seal('x', 'r'))]).toEqual([true, true, false]);
    expect([withBA.keyOf(old), withBA.keyOf(sealedA)]).toEqual(['legacy', 'a']);
  });

  it("refuses a value bound to another row, another purpose's key, or a key that's gone", () => {
    const keyring = new Keyring([{ kid: 'a', key: A }], SECRET);
    const sealed = keyring.sealer('secret-value').seal('x', 'row-1');
    expect(() => keyring.sealer('secret-value').open(sealed, 'row-2')).toThrow();
    expect(() => keyring.sealer('source-password').open(sealed, 'row-1')).toThrow();
    expect(() => new Keyring([{ kid: 'b', key: B }], SECRET).sealer('secret-value').open(sealed, 'row-1')).toThrow(/key a, which isn't in ENCRYPTION_KEYS/);
    expect(() => keyring.sealer('secret-value').open('v9.nope', 'row-1')).toThrow(/Unknown sealed value format/);
  });

  it('signs with the newest key and verifies with every key and the old secret', () => {
    const keyring = new Keyring(
      [
        { kid: 'b', key: B },
        { kid: 'a', key: A },
      ],
      SECRET,
    );
    const keys = keyring.macKeys('run-token');
    expect(keys.sign.equals(keyring.keyFor('run-token', 'b'))).toBe(true);
    expect(keys.verify).toHaveLength(3);
    expect(keys.verify[2]!.equals(deriveRunTokenKey(SECRET))).toBe(true);
    // Each purpose has its own key.
    expect(keyring.keyFor('run-token', 'b').equals(keyring.keyFor('github-setup-state', 'b'))).toBe(false);
  });
});
