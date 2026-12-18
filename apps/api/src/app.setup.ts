import type { NestExpressApplication } from '@nestjs/platform-express';
import { DISCOVERY_PATHS, discoveryCors } from './agent-connections/lib/public-cors.js';
import { LIMITS } from './routines/lib/routine-types.js';
import { hookBodyParser } from './routines/lib/hook-body.js';
import { GITHUB_LIMITS } from './github/lib/github-types.js';
import { clientIpMiddleware } from './auth/lib/client-ip.js';
import { MCP_BODY_PATHS, mcpBodyParser } from './mcp/lib/mcp-body.js';
import { ErrorFilter } from './common/filters/error.filter.js';
import { ErrorReportsService } from './error-reports/services/error-reports.service.js';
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
  // Webhooks are signed over their exact bytes (contracts/routines.md, "Webhook"): read them raw,
  // whatever their type, before the JSON parser could, and refuse more than 256 KB (413).
  app.use('/v1/hooks', hookBodyParser(LIMITS.hookBodyBytes));
  // GitHub's webhooks are signed over their exact bytes too (contracts/github.md, "Webhooks"); GitHub sends at most 25 MB.
  app.use('/v1/github/webhooks', hookBodyParser(GITHUB_LIMITS.webhookBytes));
  // MCP calls carry whole files, a binary one as base64 (contracts/agent-runs.md, "Files as base64"):
  // a larger limit for them alone, read before the usual parser, which leaves the body as read.
  app.use(MCP_BODY_PATHS, mcpBodyParser());
  // The OAuth discovery documents, readable from any origin (contracts/agents-anywhere.md, "Discovery").
  app.use(DISCOVERY_PATHS, discoveryCors);
  app.enableCors({
    origin: trustedOrigins(env),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // x-turnstile-token: sign-up's Turnstile token (contracts/product-api.md, "Turnstile").
    allowedHeaders: ['authorization', 'content-type', 'x-api-key', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id', 'x-turnstile-token'],
    exposedHeaders: ['mcp-session-id', 'x-has-more'],
    maxAge: 600,
  });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ErrorFilter(errorReportsOf(app)));
  setupOpenApi(app, env);
  app.enableShutdownHooks();
}

/** Error tracking's service, when the app has it (contracts/product-api.md, "Error tracking"). */
function errorReportsOf(app: NestExpressApplication): ErrorReportsService | null {
  try {
    return app.get(ErrorReportsService, { strict: false });
  } catch {
    return null;
  }
}
