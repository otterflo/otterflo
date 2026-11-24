import type { NestExpressApplication } from '@nestjs/platform-express';
import { LIMITS } from './automations/lib/automation-types.js';
import { hookBodyParser } from './automations/lib/hook-body.js';
import { clientIpMiddleware } from './auth/lib/client-ip.js';
import { ErrorFilter } from './common/filters/error.filter.js';
import { createValidationPipe } from './common/lib/validation.js';
import { type Env, trustedOrigins, trustProxySetting } from './config/lib/env.js';
import { setupOpenApi } from './openapi.js';

/**
 * HTTP settings shared by main.ts and the e2e tests. Call before `listen()`/`init()`: the
 * middleware registered here runs before Better Auth's handler, which mounts on init.
 */
export function configureApp(app: NestExpressApplication, env: Env): void {
  // nginx sits in front: trust its X-Forwarded-* headers as TRUST_PROXY says.
  app.set('trust proxy', trustProxySetting(env.TRUST_PROXY));
  app.disable('x-powered-by');
  app.use(clientIpMiddleware);
  // Webhooks are signed over their exact bytes (contracts/automations.md, "Webhook"): read them raw,
  // whatever their type, before the JSON parser could, and refuse more than 256 KB (413).
  app.use('/v1/hooks', hookBodyParser(LIMITS.hookBodyBytes));
  app.enableCors({
    origin: trustedOrigins(env),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'x-api-key', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'],
    exposedHeaders: ['mcp-session-id', 'x-has-more'],
    maxAge: 600,
  });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ErrorFilter());
  setupOpenApi(app, env);
  app.enableShutdownHooks();
}
