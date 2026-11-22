import { Global, Inject, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { type Env, parseEnv } from './lib/env.js';

/** Injection token for the validated environment (`Env`). */
export const ENV = Symbol('ENV');

/** Injects the validated environment: `constructor(@InjectEnv() env: Env)`. */
export const InjectEnv = () => Inject(ENV);

/**
 * Loads `.env` into the environment (values already set win), then validates the environment
 * when the app is built, so a bad or missing variable stops boot with a list of every problem.
 * Validation reads `process.env` at that moment, not when this file is imported.
 */
@Global()
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  providers: [
    {
      provide: ENV,
      // ConfigService first, so `.env` has been loaded.
      inject: [ConfigService],
      useFactory: (): Env => parseEnv(process.env),
    },
  ],
  exports: [ENV],
})
export class AppConfigModule {}
