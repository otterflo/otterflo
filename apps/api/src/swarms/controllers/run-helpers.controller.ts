import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { HelpersListDto, ListHelpersQueryDto, ReviewAllDto, ReviewAllResultDto } from '../dto/swarms.dto.js';
import { SwarmsService } from '../services/swarms.service.js';

/** A lead run's helpers (contracts/agent-swarms.md, "Routes"). Screens call them the agents a run started. */
@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/runs')
export class RunHelpersController {
  constructor(private readonly swarms: SwarmsService) {}

  @Get(':runId/helpers')
  @ApiOperation({
    summary: 'The agents a run started',
    description:
      'Who can see the run sees its helpers, in the order they were started, with their states (contracts/agent-swarms.md, "Helper"). ' +
      "A reader who can't see a helper's task gets `{ hidden: true, team }` in its place. `state`: states separated by commas, or `going`.",
  })
  @ApiOkResponse({ type: HelpersListDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  helpers(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Query() query: ListHelpersQueryDto): Promise<HelpersListDto> {
    return this.swarms.helpersOfRun(actor, runId, query.state);
  }

  @Post(':runId/review-all')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Keep or rewind everything a run and the agents it started changed',
    description:
      "The run's person only. Keep all records every file the lead and its helpers changed as kept, and moves helper tasks in In review to Done; " +
      'Rewind all puts each back to its version from before the agents (deleting files they made) and moves those tasks to Canceled with a comment. ' +
      'Files someone changed since are left as they are (`conflict`). `409` while any of them is going.',
  })
  @ApiOkResponse({ type: ReviewAllResultDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  reviewAll(@CurrentActor() actor: Actor, @Param('runId') runId: string, @Body() body: ReviewAllDto): Promise<ReviewAllResultDto> {
    return this.swarms.reviewAll(actor, { runId }, body.decision);
  }
}
