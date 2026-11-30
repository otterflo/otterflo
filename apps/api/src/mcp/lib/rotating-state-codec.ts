// The SDK's `requestState` codec over the keyring (encryption/lib/keyring.ts): it takes one key, so
// this keeps one codec per key, mints with the newest and verifies with each in turn. Only a wrong
// signature moves on to the next key: a state that one key signed but that expired or belongs to
// another session or method is refused as that key's codec says. Framework-free.
import type { MacKeys } from '../../encryption/lib/keyring.js';

export interface RequestStateCodecLike<T, C> {
  mint(payload: T, ctx: C): Promise<string>;
  verify(state: string, ctx: C): Promise<T>;
}

export function rotatingRequestStateCodec<T, C>(keys: MacKeys, make: (key: Buffer) => RequestStateCodecLike<T, C>): RequestStateCodecLike<T, C> {
  const signer = make(keys.sign);
  const verifiers = keys.verify.map((key) => (key.equals(keys.sign) ? signer : make(key)));
  return {
    mint: (payload, ctx) => signer.mint(payload, ctx),
    async verify(state, ctx) {
      let first: unknown = null;
      for (const codec of verifiers) {
        try {
          return await codec.verify(state, ctx);
        } catch (error) {
          first ??= error;
          // The SDK's codec says `mac` for a signature of another key; anything else is this key's answer.
          if (!(error instanceof Error) || error.message !== 'mac') throw error;
        }
      }
      throw first ?? new Error('mac');
    },
  };
}
