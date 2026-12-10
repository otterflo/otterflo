import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule as BetterAuthModule } from '@thallesp/nestjs-better-auth';
import pg from 'pg';
import { ENV } from '../config/config.module.js';
import { type Env, trustedOrigins } from '../config/lib/env.js';
import { MailModule } from '../mail/mail.module.js';
import { MailCapsService } from '../mail/services/mail-caps.service.js';
import { TurnstileVerifier } from './lib/turnstile.js';
import { MailService } from '../mail/services/mail.service.js';
import { iamAuthOf, pgConnection } from '../database/lib/database-connection.js';
import { AuthProvidersController } from './controllers/auth-providers.controller.js';
import { ApiKeyAuthService } from './services/api-key-auth.service.js';
import { ApiKeyUsageService } from './services/api-key-usage.service.js';
import { AuthGuard } from './guards/auth.guard.js';
import { createAuthPool } from './lib/auth-pool.js';
import { redisRateLimitStorage } from './lib/auth-rate-limit.js';
import { type Auth, createAuth } from './lib/auth.options.js';
import { AUTH, AUTH_PG_POOL, SIGNUP_GATE } from './lib/auth.tokens.js';
import { SignupGate } from './lib/signup-gate.js';
import { RedisService } from '../redis/services/redis.service.js';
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
        return createAuthPool(pgConnection(env.DATABASE_URL, iamAuthOf(env)), (message) => logger.warn(message));
      },
    },
    {
      // Who may sign up (contracts/product-api.md, "Sign-ups"): SIGNUP_MODE and its lists, with the
      // list server admins keep read in at start.
      provide: SIGNUP_GATE,
      inject: [ENV, AUTH_PG_POOL],
      useFactory: async (env: Env, pool: pg.Pool): Promise<SignupGate> => {
        const logger = new Logger('SignUps');
        const gate = new SignupGate(
          { mode: env.SIGNUP_MODE, emails: env.SIGNUP_ALLOWED_EMAILS, domains: env.SIGNUP_ALLOWED_DOMAINS, serverAdmins: env.SERVER_ADMIN_EMAILS, waitlistUrl: env.SIGNUP_WAITLIST_URL },
          pool,
          (message) => logger.warn(message),
        );
        await gate.start();
        return gate;
      },
    },
    {
      provide: AUTH,
      inject: [ENV, AUTH_PG_POOL, MailService, SIGNUP_GATE, RedisService, MailCapsService],
      useFactory: (env: Env, pool: pg.Pool, mailer: MailService, gate: SignupGate, redis: RedisService, mailCaps: MailCapsService): Auth => {
        const logger = new Logger('BetterAuth');
        return createAuth({
          env,
          pool,
          mailer,
          gate,
          // Shared by every API instance (contracts/product-api.md, "Rate limits").
          rateLimitStorage: redisRateLimitStorage(redis.client, (message) => logger.warn(message)),
          // Sign-in codes per address and per client address (contracts/product-api.md, "Email caps").
          codeCaps: mailCaps.counter,
          // Cloudflare Turnstile on sign-up, with both keys (contracts/product-api.md, "Turnstile").
          turnstile: env.TURNSTILE_SECRET_KEY
            ? new TurnstileVerifier({
                secret: env.TURNSTILE_SECRET_KEY,
                verifyUrl: env.TURNSTILE_VERIFY_URL,
                hostnames: trustedOrigins(env).map((origin) => new URL(origin).hostname),
              })
            : null,
          onBackgroundError: (error) => logger.error(`Background task failed: ${String(error)}`),
          log: (message) => logger.log(message),
        });
      },
    },
    RunTokensService,
    ApiKeyAuthService,
    MemberActivityService,
    ApiKeyUsageService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AUTH, AUTH_PG_POOL, SIGNUP_GATE, ApiKeyAuthService, RunTokensService, MemberActivityService, ApiKeyUsageService, TypeOrmModule],
})
export class AuthModule implements OnApplicationShutdown {
  constructor(
    @Inject(AUTH_PG_POOL) private readonly pool: pg.Pool,
    @Inject(SIGNUP_GATE) private readonly gate: SignupGate,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    this.gate.stop();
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
    // JSON bodies up to 10 MB; the MCP endpoints parse their own, larger ones first (mcp/lib/mcp-body.ts).
    bodyParser: {
      json: { limit: '10mb' },
      urlencoded: { limit: '1mb', extended: true },
    },
  }),
});

@Module({ controllers: [AuthProvidersController] })
export class AuthProvidersModule {}
