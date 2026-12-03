import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { ErrorResponse } from '../../../common/dto/common.dto.js';
import { RunDto } from '../../../runs/dto/runs.dto.js';
import { InboxRunPlaceDto, MoveRunDto } from '../../dto/run-locations.dto.js';
import { MAX_BATCH_MOVES, MovedRunsDto, MoveRunsDto } from '../dto/run-moves.dto.js';
import { RunMovesService } from '../services/run-moves.service.js';

/** Moving a run to another place, and its Inbox card (contracts/run-locations.md, "While it works: moving"). */
@ApiTags('Run locations')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller()
export class RunMovesController {
  constructor(private readonly moves: RunMovesService) {}

  @Post('v1/runs/:runId/move')
  @ApiOperation({
    summary: 'Move a run to another place',
    description:
      'Finish in Otterflo cloud for any place: the run stops, and a new run carries it on at `where` with a note of what it did. ' +
      "Only the run's own person, signed in. Moving to a place that costs is the person's own yes.",
  })
  @ApiCreatedResponse({ type: RunDto, description: 'The new run.' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "The place can't take it now, saying why." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "Someone other than the run's person, or an API key." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: "The run isn't waiting for a place." })
  move(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Body() body: MoveRunDto): Promise<RunDto> {
    return this.moves.move(actor, runId, body.where);
  }

  @Post('v1/workspaces/:id/runs/move')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move several runs to one place',
    description:
      `At most ${MAX_BATCH_MOVES} runs, each moved as POST /v1/runs/{runId}/move moves one, all at once: a place that can still answer ` +
      'commits and pushes each run\'s branches first. A run that can\'t move now is skipped with that move\'s own words.',
  })
  @ApiOkResponse({ type: MovedRunsDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key or an agent.' })
  moveMany(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: MoveRunsDto): Promise<MovedRunsDto> {
    return this.moves.moveMany(actor, id, body.runIds, body.where);
  }

  @Post('v1/runs/:runId/keep-waiting')
  @HttpCode(204)
  @ApiOperation({ summary: 'Keep waiting', description: "The run's card leaves Needs you; the run waits for its place as before. Its person only." })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponse, description: "The run isn't waiting for a place." })
  async keepWaiting(@CurrentActor() actor: Actor, @Param('runId') runId: string): Promise<void> {
    await this.moves.keepWaiting(actor, runId);
  }

  @Get('v1/workspaces/:id/inbox/run-places')
  @ApiOperation({ summary: 'Runs waiting for a place', description: "The caller's `run_place` cards: their runs waiting for an away place, with what could take them now." })
  @ApiQuery({ name: 'status', required: false, enum: ['open', 'all'] })
  @ApiOkResponse({ type: InboxRunPlaceDto, isArray: true })
  inbox(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('status') status?: string): Promise<InboxRunPlaceDto[]> {
    return this.moves.inbox(actor, id, status === 'all' ? 'all' : 'open');
  }
}
