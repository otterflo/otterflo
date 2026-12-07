import { Controller, Get, Query } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ScoreboardDto, ScoreboardQuery } from '../dto/scoreboard.dto.js';
import { ScoreboardService } from '../services/scoreboard.service.js';

/** The alpha's scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): server admins only, signed in. */
@ApiTags('Server')
@Controller('v1/server')
export class ServerScoreboardController {
  constructor(private readonly scoreboard: ScoreboardService) {}

  @Get('scoreboard')
  @ApiOperation({
    summary: 'What people do on this deployment',
    description:
      'Sign-ups by day, how far onboarding got, time to a first useful answer, weekly active people per workspace, failed runs by reason and the caps people reached. Counts and timings only, no customer content.',
  })
  @ApiOkResponse({ type: ScoreboardDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "Not one of the server's admins, or an API key." })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: '`unavailable`: a query took longer than 15 seconds.' })
  get(@CurrentActor() actor: Actor, @Query() query: ScoreboardQuery): Promise<ScoreboardDto> {
    return this.scoreboard.get(actor, query.days);
  }
}
