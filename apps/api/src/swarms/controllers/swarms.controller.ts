import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { HelpersStoppingDto, ReviewAllDto, ReviewAllResultDto, SwarmDetailDto } from '../dto/swarms.dto.js';
import { SwarmsService } from '../services/swarms.service.js';

/** A swarm: a lead and the agents it started (contracts/agent-swarms.md, "Routes"). Screens never name the group. */
@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/swarms')
export class SwarmsController {
  constructor(private readonly swarms: SwarmsService) {}

  @Get(':swarmId')
  @ApiOperation({
    summary: 'A lead and the agents it started',
    description: "The swarm's person, and who can see its lead run. A local agent's swarm is its person's only.",
  })
  @ApiOkResponse({ type: SwarmDetailDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  detail(@CurrentActor() actor: Actor, @Param('swarmId') swarmId: string): Promise<SwarmDetailDto> {
    return this.swarms.detail(actor, swarmId);
  }

  @Post(':swarmId/stop')
  @AllowedWhileSuspended()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Stop every agent a lead started',
    description: "The swarm's person, owners and admins. Every helper still going stops (pending ones never start), without stopping the lead.",
  })
  @ApiAcceptedResponse({ type: HelpersStoppingDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  stop(@CurrentActor() actor: Actor, @Param('swarmId') swarmId: string): Promise<HelpersStoppingDto> {
    return this.swarms.stopSwarm(actor, swarmId);
  }

  @Post(':swarmId/review-all')
  @HttpCode(200)
  @ApiOperation({ summary: "Keep or rewind everything a local agent's helpers changed", description: 'As `POST /v1/runs/:runId/review-all`, for a swarm.' })
  @ApiOkResponse({ type: ReviewAllResultDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  reviewAll(@CurrentActor() actor: Actor, @Param('swarmId') swarmId: string, @Body() body: ReviewAllDto): Promise<ReviewAllResultDto> {
    return this.swarms.reviewAll(actor, { swarmId }, body.decision);
  }
}
