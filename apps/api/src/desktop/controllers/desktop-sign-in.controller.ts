import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreateDesktopGrantDto, DesktopGrantDto, DesktopTokenDto, DesktopTokenRequestDto } from '../dto/desktop.dto.js';
import { appVersion } from '../lib/desktop-sign-in.js';
import { DesktopRateLimited, DesktopRateLimitService, type DesktopRoute } from '../services/desktop-rate-limit.service.js';
import { DesktopSignInService } from '../services/desktop-sign-in.service.js';

/** Desktop sign-in (contracts/desktop.md, "Signing in"; contracts/product-api.md, "Desktop sign-in"). */
@ApiTags('Desktop sign-in')
@Controller('v1/desktop')
export class DesktopSignInController {
  constructor(
    private readonly signIn: DesktopSignInService,
    private readonly limits: DesktopRateLimitService,
  ) {}

  @Post('grants')
  @HttpCode(201)
  @ApiCookieAuth()
  @ApiOperation({
    summary: 'Say yes to signing in on a device',
    description:
      'Called by the web app’s /desktop/sign-in page when the person clicks Continue, with the browser’s session only ' +
      '(not an API key, not a desktop session). Answers a single-use code for 2 minutes. 3 requests every 10 seconds per address.',
  })
  @ApiCreatedResponse({ type: DesktopGrantDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`invalid`: a challenge or device that does not fit.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key, a run token or a desktop session.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'This link (its challenge) was already used.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async grant(
    @CurrentActor() actor: Actor,
    @Body() body: CreateDesktopGrantDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesktopGrantDto> {
    await this.limit('grants', req, res);
    return this.signIn.grant(actor, body);
  }

  @Public()
  @Post('token')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Trade a sign-in code for a desktop session',
    description:
      'Called by the desktop app, with no session: the code from otterflo://signed-in and the PKCE verifier. Makes a new ' +
      'Better Auth session for the device and answers its bearer token. A wrong, used or expired code, or a wrong verifier, ' +
      'answers 400 `invalid_grant`. 3 requests every 10 seconds per address.',
  })
  @ApiOkResponse({ type: DesktopTokenDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`invalid_grant`.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async token(
    @Body() body: DesktopTokenRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesktopTokenDto> {
    await this.limit('token', req, res);
    return this.signIn.token(body, { ip: req.ip ?? null, appVersion: appVersion(req.headers['user-agent']) });
  }

  /** Counts the request against the route's limit, by client address (as TRUST_PROXY resolves it). */
  private async limit(route: DesktopRoute, req: Request, res: Response): Promise<void> {
    try {
      await this.limits.hit(route, req.ip ?? 'unknown');
    } catch (error) {
      if (error instanceof DesktopRateLimited) res.setHeader('Retry-After', String(error.retryAfterSeconds));
      throw error;
    }
  }
}
