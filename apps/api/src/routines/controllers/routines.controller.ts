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
import { ListRoutineVersionsQueryDto, RoutineVersionsDto } from '../dto/routine-versions.dto.js';
import { RoutineDto, FiringDto, ListFiringsQueryDto, UpdateRoutineDto, WebhookSecretDto } from '../dto/routines.dto.js';
import { RoutineFiringService } from '../services/routine-firing.service.js';
import { HookRateLimited, secondsToUtcMidnight } from '../services/routine-hooks.service.js';
import { RoutineVersionsService } from '../services/routine-versions.service.js';
import { RoutinesService } from '../services/routines.service.js';

/** One routine (contracts/routines.md, "Endpoints"). */
@ApiTags('Routines')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/routines/:routineId')
export class RoutinesController {
  constructor(
    private readonly routines: RoutinesService,
    private readonly firing: RoutineFiringService,
    private readonly versions: RoutineVersionsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'A routine', description: 'For those who can read its folder.' })
  @ApiOkResponse({ type: RoutineDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<RoutineDto> {
    return this.routines.get(actor, routineId);
  }

  @Patch()
  @ApiOperation({
    summary: 'Change what a routine does',
    description: 'Its owner only: owners and admins pause, resume, delete or take it over instead. `triggers` replaces the list.',
  })
  @ApiOkResponse({ type: RoutineDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('routineId') routineId: string, @Body() body: UpdateRoutineDto): Promise<RoutineDto> {
    return this.routines.update(actor, routineId, body);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a routine', description: 'Its owner, owners and admins. Its runs and its chat stay.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse })
  async remove(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<void> {
    await this.routines.remove(actor, routineId);
  }

  @Post('pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause it', description: 'Its owner, owners and admins.' })
  @ApiOkResponse({ type: RoutineDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  pause(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<RoutineDto> {
    return this.routines.pause(actor, routineId);
  }

  @Post('resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resume it', description: 'Its owner, owners and admins. 409 while its owner left or can’t read its folder.' })
  @ApiOkResponse({ type: RoutineDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  resume(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<RoutineDto> {
    return this.routines.resume(actor, routineId);
  }

  @Post('run')
  @HttpCode(202)
  @ApiOperation({ summary: 'Run it now', description: 'Its owner only. Counts toward its runs for the day.' })
  @ApiAcceptedResponse({ type: FiringDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({
    type: ErrorResponse,
    description:
      '`details.reason` is `still_running`: its last run is still going. Or someone else’s run is going in its chat: then `details.firing.retryUntil` says ' +
      'until when it waits for the chat, and it starts by itself once that is free.',
  })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: "Today's runs are used up (UTC), with `Retry-After`." })
  async runNow(@CurrentActor() actor: Actor, @Param('routineId') routineId: string, @Res({ passthrough: true }) res: Response): Promise<FiringDto> {
    const view = await this.routines.view(actor, routineId);
    await this.routines.requireOwner(view, 'run it now');
    const firing = await this.firing.fire({
      routine: view.routine,
      kind: 'manual',
      triggerId: null,
      receivedAt: new Date(),
      byUserId: actor.userId,
      byName: displayName(actor),
    });
    if (!firing) throw unavailable('The run could not be recorded. Try again.');
    const [dto] = await this.routines.firingDtos([firing], actor, view);
    if (firing.status === 'skipped' && firing.reason === 'daily_limit') {
      const retryAfter = secondsToUtcMidnight();
      res.setHeader('Retry-After', String(retryAfter));
      throw new HookRateLimited(
        `This routine has started its ${view.routine.maxRunsPerDay} runs for today (UTC). It can run again from midnight, UTC.`,
        retryAfter,
        { details: { reason: 'daily_limit', firing: dto } },
      );
    }
    // No queue: a run that is still going skips this one, and says so. One that waits for the chat says that.
    if (firing.status === 'skipped' && firing.reason === 'still_running') {
      const message = dto!.retryUntil
        ? 'Its chat is busy. This run starts by itself when the chat is free, within the hour.'
        : 'This routine is still working on its last run. Wait for it to finish, or stop it.';
      throw conflict(message, { details: { reason: 'still_running', firing: dto } });
    }
    return dto!;
  }

  @Post('take-over')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take it over',
    description: 'Owners and admins: it acts for you from now on, paused until you resume it, with a chat of yours and a new webhook secret (`webhookSecret`).',
  })
  @ApiOkResponse({ type: RoutineDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  takeOver(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<RoutineDto> {
    return this.routines.takeOver(actor, routineId);
  }

  @Post('webhook-secret')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate its webhook secret', description: 'Its owner only. The new secret is shown once; the old one stops working.' })
  @ApiOkResponse({ type: WebhookSecretDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  rotateSecret(@CurrentActor() actor: Actor, @Param('routineId') routineId: string): Promise<WebhookSecretDto> {
    return this.routines.rotateSecret(actor, routineId);
  }

  @Get('versions')
  @ApiOperation({
    summary: 'Its changes',
    description:
      'Who made, changed, paused, resumed or took it over, newest first, with what each field said before and after. For those who can read its folder, only the changes made while it was in a folder they can open. ' +
      'Its owner undoes one by sending its `before` to `PATCH`. The newest 200 are kept.',
  })
  @ApiOkResponse({ type: RoutineVersionsDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  versionsOf(@CurrentActor() actor: Actor, @Param('routineId') routineId: string, @Query() query: ListRoutineVersionsQueryDto): Promise<RoutineVersionsDto> {
    return this.versions.of(actor, routineId, query);
  }

  @Get('firings/:firingId')
  @ApiOperation({ summary: 'One firing', description: 'As the list shows it: a run’s “Started by”. A plugin event’s sender and subject go to its owner only.' })
  @ApiOkResponse({ type: FiringDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  firingOf(@CurrentActor() actor: Actor, @Param('routineId') routineId: string, @Param('firingId') firingId: string): Promise<FiringDto> {
    return this.routines.firingOf(actor, routineId, firingId);
  }

  @Get('firings')
  @ApiOperation({ summary: 'Its firings', description: 'Newest first. A webhook’s body is shown to its owner only.' })
  @ApiOkResponse({ type: FiringDto, isArray: true })
  @ApiNotFoundResponse({ type: ErrorResponse })
  firings(@CurrentActor() actor: Actor, @Param('routineId') routineId: string, @Query() query: ListFiringsQueryDto): Promise<FiringDto[]> {
    return this.routines.firingsOf(actor, routineId, query);
  }
}
