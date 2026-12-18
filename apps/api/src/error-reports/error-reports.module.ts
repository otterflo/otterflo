import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { ErrorReportsController } from './controllers/error-reports.controller.js';
import { ErrorContextInterceptor } from './interceptors/error-context.interceptor.js';
import { ERROR_SINK, errorSinkFor } from './lib/error-sink.js';
import { environmentSecrets } from './lib/scrub.js';
import { ErrorReportsService } from './services/error-reports.service.js';

/**
 * Opt-in error tracking with PostHog (contracts/product-api.md, "Error tracking"): off unless
 * POSTHOG_PROJECT_TOKEN is set. Global, so any service can report a handled failure that hides its
 * cause (`ErrorReportsService.report`).
 */
@Global()
@Module({
  controllers: [ErrorReportsController],
  providers: [
    { provide: ERROR_SINK, inject: [ENV], useFactory: (env: Env) => errorSinkFor(env, environmentSecrets(process.env)) },
    ErrorReportsService,
    { provide: APP_INTERCEPTOR, useClass: ErrorContextInterceptor },
  ],
  exports: [ErrorReportsService],
})
export class ErrorReportsModule {}
