import { createRequestStateCodec } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { Keyring } from '../../../encryption/lib/keyring.js';
import { rotatingRequestStateCodec } from '../rotating-state-codec.js';

const SECRET = 'a-better-auth-secret-of-enough-length';
const key = (n: number) => Buffer.alloc(32, n);
const codecOf = (keyring: Keyring) =>
  rotatingRequestStateCodec(keyring.macKeys('mcp-request-state'), (k) => createRequestStateCodec<{ card: string }>({ key: k, ttlSeconds: 60 }));

describe('rotatingRequestStateCodec', () => {
  it('mints with the newest key and reads a state any key of the keyring, or the old secret, signed', async () => {
    const before = codecOf(new Keyring([], SECRET));
    const withA = codecOf(new Keyring([{ kid: 'a', key: key(1) }], SECRET));
    const withBA = codecOf(new Keyring([{ kid: 'b', key: key(2) }, { kid: 'a', key: key(1) }], SECRET));
    const old = await before.mint({ card: 'c0' }, undefined as never);
    const a = await withA.mint({ card: 'c1' }, undefined as never);
    expect(await withBA.verify(old, undefined as never)).toEqual({ card: 'c0' });
    expect(await withBA.verify(a, undefined as never)).toEqual({ card: 'c1' });
    expect(await withA.verify(await withBA.mint({ card: 'c2' }, undefined as never), undefined as never).catch((e: Error) => e.message)).toBe('mac');
  });

  it("passes on any other refusal at once: a tampered state isn't tried with every key", async () => {
    const codec = codecOf(new Keyring([{ kid: 'a', key: key(1) }], SECRET));
    await expect(codec.verify('not-a-state', undefined as never)).rejects.toThrow('malformed');
  });
});
