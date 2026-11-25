import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule as BetterAuthModule } from '@thallesp/nestjs-better-auth';
import pg from 'pg';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { MailModule } from '../mail/mail.module.js';
import { MailService } from '../mail/services/mail.service.js';
import { AuthProvidersController } from './controllers/auth-providers.controller.js';
import { ApiKeyAuthService } from './services/api-key-auth.service.js';
import { ApiKeyUsageService } from './services/api-key-usage.service.js';
import { AuthGuard } from './guards/auth.guard.js';
import { createAuthPool } from './lib/auth-pool.js';
import { type Auth, createAuth } from './lib/auth.options.js';
import { AUTH, AUTH_PG_POOL } from './lib/auth.tokens.js';
import { MemberActivityService } from '../members/services/member-activity.service.js';
import { RunTokensService } from './services/run-tokens.service.js';
import { Account } from './entities/account.entity.js';
import { Session } from './entities/session.entity.js';
import { User } from '../users/entities/user.entity.js';
import { Verification } from './entities/verification.entity.js';

/**
 * The Better Auth instance (AUTH), its Postgres pool, and the global AuthGuard, which also notes
 * members' activity and API keys' use. Better Auth's routes are mounted at /api/auth by
 * AuthRoutesModule.
 */
@Global()
@Module({
  imports: [MailModule, TypeOrmModule.forFeature([User, Session, Account, Verification])],
  providers: [
    {
      provide: AUTH_PG_POOL,
      inject: [ENV],
      useFactory: (env: Env) => {
        const logger = new Logger('AuthDatabase');
        return createAuthPool(env.DATABASE_URL, (message) => logger.warn(message));
      },
    },
    {
      provide: AUTH,
      inject: [ENV, AUTH_PG_POOL, MailService],
      useFactory: (env: Env, pool: pg.Pool, mailer: MailService): Auth => {
        const logger = new Logger('BetterAuth');
        return createAuth({
          env,
          pool,
          mailer,
          onBackgroundError: (error) => logger.error(`Background task failed: ${String(error)}`),
        });
      },
    },
    RunTokensService,
    ApiKeyAuthService,
    MemberActivityService,
    ApiKeyUsageService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AUTH, AUTH_PG_POOL, ApiKeyAuthService, RunTokensService, MemberActivityService, ApiKeyUsageService, TypeOrmModule],
})
export class AuthModule implements OnApplicationShutdown {
  constructor(@Inject(AUTH_PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Serves Better Auth at /api/auth and parses request bodies for every other route
 * (Better Auth reads its own). CORS is set up in configureApp().
 */
export const AuthRoutesModule = BetterAuthModule.forRootAsync({
  isGlobal: false,
  disableGlobalAuthGuard: true,
  inject: [AUTH],
  useFactory: (auth: Auth) => ({
    auth,
    disableTrustedOriginsCors: true,
    // MCP write_file sends whole files as JSON, so allow more than the usual 100 KB.
    bodyParser: {
      json: { limit: '10mb' },
      urlencoded: { limit: '1mb', extended: true },
    },
  }),
});

@Module({ controllers: [AuthProvidersController] })
export class AuthProvidersModule {}
