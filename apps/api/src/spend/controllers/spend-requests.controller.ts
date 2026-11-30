import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AskSpendRequestDto, DecideSpendRequestDto, RunSpendStateDto, SpendRequestDto } from '../dto/spend-requests.dto.js';
import { SpendRequestsService } from '../services/spend-requests.service.js';

/** Asking to go over a monthly budget, and answering (contracts/spend.md, "Asking to go over"). */
@ApiTags('Spend')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/spend')
export class SpendRequestsController {
  constructor(private readonly requests: SpendRequestsService) {}

  @Post('requests')
  @ApiOperation({
    summary: 'Ask to go over a budget',
    description:
      'For a run a monthly budget refused: `task` or `chat` as the start was sent, or `runId` for a run a budget stopped. The run is checked ' +
      'again as it would start now; only a monthly budget may stop it. 200 with the pending request when the same one is waiting already.',
  })
  @ApiCreatedResponse({ type: SpendRequestDto })
  @ApiOkResponse({ type: SpendRequestDto, description: 'The same request is waiting already.' })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'No budget stops the run now.' })
  async ask(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: AskSpendRequestDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SpendRequestDto> {
    const { request, created } = await this.requests.ask(actor, id, body);
    response.status(created ? 201 : 200);
    return request;
  }

  @Get('requests/:requestId')
  @ApiOperation({ summary: 'One request to go over a budget', description: 'For its asker, and for owners and admins.' })
  @ApiOkResponse({ type: SpendRequestDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string): Promise<SpendRequestDto> {
    return this.requests.get(actor, id, requestId);
  }

  @Post('requests/:requestId/decision')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Allow this run, Raise the budget, or Deny',
    description:
      "Owners and admins, signed in; never the asker. `allow` starts the run, which may go past the budget by up to its person's single-run " +
      'cap; `raise` adds amountCents to the budget for this month, then starts the run. 409 once answered or expired.',
  })
  @ApiOkResponse({ type: SpendRequestDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  decide(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() body: DecideSpendRequestDto,
  ): Promise<SpendRequestDto> {
    return this.requests.decide(actor, id, requestId, body);
  }

  @Get('runs/:runId')
  @ApiOperation({
    summary: 'Whether a budget stopped a run',
    description: "The run's person only: the budget that refused its slice, whether they can ask to carry it on, and their latest request.",
  })
  @ApiOkResponse({ type: RunSpendStateDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  runState(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('runId') runId: string): Promise<RunSpendStateDto> {
    return this.requests.runState(actor, id, runId);
  }
}
