import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { conflict, unavailable } from '../../common/lib/errors.js';
import { AutomationDto, FiringDto, ListFiringsQueryDto, UpdateAutomationDto, WebhookSecretDto } from '../dto/automations.dto.js';
import { AutomationFiringService } from '../services/automation-firing.service.js';
import { HookRateLimited, secondsToUtcMidnight } from '../services/automation-hooks.service.js';
import { AutomationsService } from '../services/automations.service.js';

/** One automation (contracts/automations.md, "Endpoints"). */
@ApiTags('Automations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/automations/:automationId')
export class AutomationsController {
  constructor(
    private readonly automations: AutomationsService,
    private readonly firing: AutomationFiringService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'An automation', description: 'For those who can read its folder.' })
  @ApiOkResponse({ type: AutomationDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<AutomationDto> {
    return this.automations.get(actor, automationId);
  }

  @Patch()
  @ApiOperation({
    summary: 'Change what an automation does',
    description: 'Its owner only: owners and admins pause, resume, delete or take it over instead. `triggers` replaces the list.',
  })
  @ApiOkResponse({ type: AutomationDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('automationId') automationId: string, @Body() body: UpdateAutomationDto): Promise<AutomationDto> {
    return this.automations.update(actor, automationId, body);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an automation', description: 'Its owner, owners and admins. Its runs and its chat stay.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<void> {
    await this.automations.remove(actor, automationId);
  }

  @Post('pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause it', description: 'Its owner, owners and admins.' })
  @ApiOkResponse({ type: AutomationDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  pause(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<AutomationDto> {
    return this.automations.pause(actor, automationId);
  }

  @Post('resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resume it', description: 'Its owner, owners and admins. 409 while its owner left or can’t read its folder.' })
  @ApiOkResponse({ type: AutomationDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  resume(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<AutomationDto> {
    return this.automations.resume(actor, automationId);
  }

  @Post('run')
  @HttpCode(202)
  @ApiOperation({ summary: 'Run it now', description: 'Its owner only. Counts toward its runs for the day.' })
  @ApiAcceptedResponse({ type: FiringDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Its last run is still going: `details.reason` is `still_running`.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: "Today's runs are used up (UTC), with `Retry-After`." })
  async runNow(@CurrentActor() actor: Actor, @Param('automationId') automationId: string, @Res({ passthrough: true }) res: Response): Promise<FiringDto> {
    const view = await this.automations.view(actor, automationId);
    await this.automations.requireOwner(view, 'run it now');
    const firing = await this.firing.fire({
      automation: view.automation,
      kind: 'manual',
      triggerId: null,
      receivedAt: new Date(),
      byUserId: actor.userId,
      byName: displayName(actor),
    });
    if (!firing) throw unavailable('The run could not be recorded. Try again.');
    const [dto] = await this.automations.firingDtos([firing], true);
    if (firing.status === 'skipped' && firing.reason === 'daily_limit') {
      const retryAfter = secondsToUtcMidnight();
      res.setHeader('Retry-After', String(retryAfter));
      throw new HookRateLimited(
        `This automation has started its ${view.automation.maxRunsPerDay} runs for today (UTC). It can run again from midnight, UTC.`,
        retryAfter,
        { details: { reason: 'daily_limit', firing: dto } },
      );
    }
    // No queue: a run that is still going skips this one, and says so.
    if (firing.status === 'skipped' && firing.reason === 'still_running') {
      throw conflict('This automation is still working on its last run. Wait for it to finish, or stop it.', { details: { reason: 'still_running', firing: dto } });
    }
    return dto!;
  }

  @Post('take-over')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take it over',
    description: 'Owners and admins: it acts for you from now on, paused until you resume it, with a chat of yours and a new webhook secret (`webhookSecret`).',
  })
  @ApiOkResponse({ type: AutomationDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  takeOver(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<AutomationDto> {
    return this.automations.takeOver(actor, automationId);
  }

  @Post('webhook-secret')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate its webhook secret', description: 'Its owner only. The new secret is shown once; the old one stops working.' })
  @ApiOkResponse({ type: WebhookSecretDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  rotateSecret(@CurrentActor() actor: Actor, @Param('automationId') automationId: string): Promise<WebhookSecretDto> {
    return this.automations.rotateSecret(actor, automationId);
  }

  @Get('firings')
  @ApiOperation({ summary: 'Its firings', description: 'Newest first. A webhook’s body is shown to its owner only.' })
  @ApiOkResponse({ type: FiringDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  firings(@CurrentActor() actor: Actor, @Param('automationId') automationId: string, @Query() query: ListFiringsQueryDto): Promise<FiringDto[]> {
    return this.automations.firingsOf(actor, automationId, query);
  }
}
