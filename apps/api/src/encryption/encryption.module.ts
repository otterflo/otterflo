import { Global, Logger, Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { Keyring } from './lib/keyring.js';
import { keyringFromSpecs } from './lib/load-keyring.js';

/**
 * The encryption keyring (lib/keyring.ts), loaded once at start: ENCRYPTION_KEYS, its `kms:` keys
 * unwrapped. A bad entry stops the API from starting, naming the entry and never its value.
 */
@Global()
@Module({
  providers: [
    {
      provide: Keyring,
      inject: [ENV],
      useFactory: async (env: Env): Promise<Keyring> => {
        // ENCRYPTION_KEYS is parsed with the other settings (config/lib/env.ts): a bad entry never gets this far.
        const keyring = await keyringFromSpecs(
          env.ENCRYPTION_KEYS,
          { kmsKeyId: env.ENCRYPTION_KMS_KEY_ID, region: env.AWS_REGION ?? env.AWS_DEFAULT_REGION },
          env.BETTER_AUTH_SECRET,
        );
        if (keyring.configured) new Logger('Keyring').log(`Encryption keys: ${keyring.keys.map((k) => k.kid).join(', ')} (${keyring.currentKid} seals)`);
        return keyring;
      },
    },
  ],
  exports: [Keyring],
})
export class EncryptionModule {}
