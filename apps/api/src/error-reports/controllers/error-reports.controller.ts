import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import { type Env, trustedOrigins } from '../../config/lib/env.js';
import { BrowserErrorReportDto, ErrorReportSettingsDto } from '../dto/error-reports.dto.js';
import { ReportLimits } from '../lib/report-limits.js';
import { ErrorReportsService } from '../services/error-reports.service.js';

/**
 * The web app's errors, relayed (contracts/product-api.md, "Error tracking"): the browser never
 * talks to PostHog and never holds its token. Public, so the sign-in pages' errors count too; a
 * signed-in person's report carries their id.
 */
@ApiTags('Error reports')
@Controller('v1/error-reports')
export class ErrorReportsController {
  private readonly origins: Set<string>;
  private readonly limits = new ReportLimits();

  constructor(
    private readonly reports: ErrorReportsService,
    @Inject(AUTH) private readonly auth: Auth,
    @InjectEnv() env: Env,
  ) {
    this.origins = new Set([...trustedOrigins(env), new URL(env.API_PUBLIC_URL).origin]);
  }

  @Get('settings')
  @Public()
  @ApiOperation({ summary: 'Whether the web app reports its errors', description: 'Public. Off unless the server has a PostHog project token.' })
  @ApiOkResponse({ type: ErrorReportSettingsDto })
  settings(): ErrorReportSettingsDto {
    return { enabled: this.reports.enabled };
  }

  @Post()
  @Public()
  @HttpCode(204)
  @ApiOperation({
    summary: "Report one of the web app's errors",
    description:
      'Public. The message and stack are scrubbed again here; the route is a pattern; the person comes from the session, never the body. ' +
      'At most 20 a minute from one client address: more are dropped without an error.',
  })
  @ApiNoContentResponse({ description: 'Taken, or dropped past the limit.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Sent from an origin this server does not trust.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Error tracking is off on this server.' })
  async send(@Req() req: Request, @Body() body: BrowserErrorReportDto): Promise<void> {
    if (!this.reports.enabled) throw notFound('Error tracking is off on this server.');
    const origin = req.headers.origin;
    if (origin && !this.origins.has(origin)) throw forbidden(`Requests from ${origin} are not allowed.`);
    if (!this.limits.take(req.ip)) return;
    const userId = await this.signedIn(req);
    this.reports.browser(
      { source: body.source, name: body.name, message: body.message, stack: body.stack ?? null, route: body.route ?? null },
      { userId, workspaceId: userId ? (body.workspaceId ?? null) : null },
    );
  }

  /** The signed-in person's id, or null: a report never fails for want of a session. */
  private async signedIn(req: Request): Promise<string | null> {
    if (!req.headers.cookie && !req.headers.authorization) return null;
    try {
      const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      return session?.user.id ?? null;
    } catch {
      return null;
    }
  }
}
