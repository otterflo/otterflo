import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { DesignChecksDto } from '../dto/design-checks.dto.js';
import { DesignChecksService } from '../services/design-checks.service.js';

@ApiTags('Designs')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/designs/:nodeId/checks')
export class DesignChecksController {
  constructor(private readonly checks: DesignChecksService) {}

  @Get()
  @ApiOperation({
    summary: "A design's checks before it is approved",
    description: "Brand kit warnings by artboard, preset sizes that changed, and the design's open and resolved comment threads. They warn and never block.",
  })
  @ApiOkResponse({ type: DesignChecksDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such design, or you cannot see it.' })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('nodeId') nodeId: string): Promise<DesignChecksDto> {
    return this.checks.checks(actor, id, nodeId);
  }
}
