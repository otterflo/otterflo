import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { InFlightDto } from '../dto/in-flight.dto.js';
import { InFlightService } from '../services/in-flight.service.js';

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class InFlightController {
  constructor(private readonly inFlight: InFlightService) {}

  @Get('workspaces/:id/in-flight')
  @ApiOperation({
    summary: "Everything the caller's agents are carrying",
    description:
      'In flight (contracts/agent-swarms.md, "In flight"): the caller\'s open cards, their leads with the agents they started, the open pull requests of ' +
      'their conversations, and their runs at work, across chats, tasks and places. Each list in the shapes the screens use elsewhere; the same events keep them live.',
  })
  @ApiOkResponse({ type: InFlightDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Not a member of the workspace.' })
  get(@CurrentActor() actor: Actor, @Param('id') workspaceId: string): Promise<InFlightDto> {
    return this.inFlight.of(actor, workspaceId);
  }
}
