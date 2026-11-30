import { Global, Logger, Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { Keyring } from './lib/keyring.js';
import { keyringSettings, loadKeyring } from './lib/load-keyring.js';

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
        // Read here until ENCRYPTION_KEYS joins env.ts's schema; keyringSettings validates nothing itself.
        const keyring = await loadKeyring(keyringSettings(process.env), env.BETTER_AUTH_SECRET);
        if (keyring.configured) new Logger('Keyring').log(`Encryption keys: ${keyring.keys.map((k) => k.kid).join(', ')} (${keyring.currentKid} seals)`);
        return keyring;
      },
    },
  ],
  exports: [Keyring],
})
export class EncryptionModule {}
