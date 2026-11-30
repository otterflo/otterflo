import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MonthQueryDto, UsageDto } from '../dto/spend.dto.js';
import { UsageService } from '../services/usage.service.js';

@ApiTags('Spend')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get()
  @ApiOperation({
    summary: 'What a month’s runs cost',
    description: 'Totals by team, person, agent and model, and the 10 runs that cost most. Owners and admins see the workspace; members only their own runs.',
  })
  @ApiOkResponse({ type: UsageDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: MonthQueryDto): Promise<UsageDto> {
    return this.usage.usage(actor, id, query.month);
  }
}
