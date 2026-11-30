import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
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
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { includedModelsFrom } from '../../model-providers/lib/included-models.js';
import { ConfirmCompanyDto, StartLookupDto } from '../dto/onboarding.dto.js';
import { CapabilitiesDto, JoinableDto, LookupDto, OnboardingStateDto, ResumeDto } from '../dto/onboarding-views.dto.js';
import { CompanyLookupService } from '../services/company-lookup.service.js';
import { CompanySetupService } from '../services/company-setup.service.js';
import { DomainJoinService } from '../services/domain-join.service.js';
import { OnboardingViewerService } from '../services/onboarding-viewer.service.js';
import { OnboardingService } from '../services/onboarding.service.js';
import { sendImage } from '../lib/send-image.js';

@ApiTags('Onboarding')
@Controller('v1/onboarding')
export class OnboardingController {
  private readonly google: boolean;
  private readonly includedModels: boolean;

  constructor(
    private readonly lookups: CompanyLookupService,
    private readonly viewers: OnboardingViewerService,
    private readonly onboarding: OnboardingService,
    private readonly company: CompanySetupService,
    private readonly domainJoin: DomainJoinService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.google = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    this.includedModels = includedModelsFrom(env) !== null;
  }

  @Get('capabilities')
  @Public()
  @ApiOperation({ summary: 'What this server offers the onboarding', description: 'Google sign-in, email codes, whether an enrichment provider is configured, who may sign up, and Turnstile.' })
  @ApiOkResponse({ type: CapabilitiesDto })
  capabilities(): CapabilitiesDto {
    return {
      google: this.google,
      emailCodes: true,
      enrichment: this.lookups.enrichmentConfigured,
      includedModels: this.includedModels,
      signup: { mode: this.env.SIGNUP_MODE, waitlistUrl: this.env.SIGNUP_WAITLIST_URL ?? null },
      // Sign-up's Turnstile (contracts/product-api.md, "Turnstile"): its public site key, or null when off.
      turnstile: this.env.TURNSTILE_SITE_KEY && this.env.TURNSTILE_SECRET_KEY ? { siteKey: this.env.TURNSTILE_SITE_KEY } : null,
    };
  }

  @Post('lookups')
  @Public()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Start reading a company’s site',
    description:
      'Signed in or not. Reads the email’s domain, or `website`, in the background; poll the lookup. Its findings are shown only to the signed-in person whose verified address it was started for. ' +
      '10 lookups per 10 minutes per client address and 10 per hour per account or email address.',
  })
  @ApiAcceptedResponse({ type: LookupDto })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async start(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: StartLookupDto): Promise<LookupDto> {
    res.setHeader('Cache-Control', 'private, no-store');
    const viewer = await this.viewers.fromRequest(req);
    return this.lookups.start(body, viewer, req.ip, (seconds) => res.setHeader('Retry-After', String(seconds)));
  }

  @Get('lookups/:lookupId')
  @Public()
  @ApiOperation({ summary: 'A lookup’s progress, and its findings for its verified owner' })
  @ApiOkResponse({ type: LookupDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async lookup(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('lookupId') lookupId: string): Promise<LookupDto> {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.lookups.get(lookupId, await this.viewers.fromRequest(req));
  }

  @Get('lookups/:lookupId/logo')
  @Public()
  @ApiOperation({ summary: 'The logo a lookup found', description: 'For its verified owner. Served with a sandboxing Content-Security-Policy.' })
  @ApiOkResponse({ description: 'The image.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async logo(@Req() req: Request, @Res() res: Response, @Param('lookupId') lookupId: string): Promise<void> {
    const image = await this.lookups.logo(lookupId, await this.viewers.fromRequest(req));
    sendImage(res, image, 'private, no-store');
  }

  @Get()
  @ApiCookieAuth()
  @ApiOperation({ summary: 'What to resume', description: 'The newest lookup of the last day, the newest unfinished onboarding, and the workspaces the caller may join by domain.' })
  @ApiOkResponse({ type: ResumeDto })
  resume(@CurrentActor() actor: Actor): Promise<ResumeDto> {
    return this.onboarding.resume(actor);
  }

  @Post('company')
  @ApiCookieAuth()
  @ApiOperation({
    summary: 'Confirm the company and make the workspace',
    description:
      'With `lookupId`, what the caller confirmed of a lookup of theirs; without, start blank. Creates the workspace (made active), ' +
      'writes General/Company as the caller, sets the avatar, and starts the company knowledge run when the workspace has a model.',
  })
  @ApiCreatedResponse({ type: OnboardingStateDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`email_unverified`: the lookup’s address isn’t verified yet.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The lookup isn’t done, or made a workspace already.' })
  confirm(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CurrentActor() actor: Actor,
    @Body() body: ConfirmCompanyDto,
  ): Promise<OnboardingStateDto> {
    return this.company.confirm(req, res, actor, body);
  }

  @Get('joinable')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'Workspaces the caller may join by their verified email domain' })
  @ApiOkResponse({ type: JoinableDto })
  joinable(@CurrentActor() actor: Actor): Promise<JoinableDto> {
    return this.domainJoin.joinable(actor);
  }
}
