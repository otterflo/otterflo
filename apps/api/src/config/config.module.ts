import { Global, Inject, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
// The development settings files, before anything reads the environment (lib/env-files.ts).
import './lib/env-files.js';
import { type Env, parseEnv } from './lib/env.js';

/** Injection token for the validated environment (`Env`). */
export const ENV = Symbol('ENV');

/** Injects the validated environment: `constructor(@InjectEnv() env: Env)`. */
export const InjectEnv = () => Inject(ENV);

/**
 * Loads the development settings files (the root `.env`, then `apps/api/.env`; values already set win,
 * lib/env-files.ts), then validates the environment
 * when the app is built, so a bad or missing variable stops boot with a list of every problem.
 * Validation reads `process.env` at that moment, not when this file is imported.
 */
@Global()
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  providers: [
    {
      provide: ENV,
      // ConfigService first, as before the files moved to lib/env-files.ts.
      inject: [ConfigService],
      useFactory: (): Env => parseEnv(process.env),
    },
  ],
  exports: [ENV],
})
export class AppConfigModule {}
